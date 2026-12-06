// Webhook dos gateways de pagamento: POST /functions/v1/payment-webhook/<provedor>
//   asaas | stripe | mercadopago | efi
// 1. provedor sem secrets configurados → 503 "Não configurado"
// 2. assinatura inválida → 401 (tentativa registrada em webhook_events com signature_valid = false)
// 3. evento gravado em webhook_events com UNIQUE (provider, event_id) → reentregas são idempotentes
// 4. apply_gateway_event (somente service_role) grava pagamento/estorno; o banco recalcula tudo.
// Por minimização (LGPD), o payload armazenado é o evento normalizado, sem dados pessoais do pagador.
import { adminClient } from '../_shared/supabase.ts'
import { clientIp, json } from '../_shared/http.ts'
import { GatewayError, getGateway, type NormalizedEvent } from '../_shared/gateways/index.ts'

const MAX_BODY_BYTES = 256 * 1024
const env = (name: string) => Deno.env.get(name) || undefined

function respond(req: Request, body: unknown, status = 200) {
  return json(req, body, status)
}

async function rateLimited(key: string): Promise<boolean> {
  const { data, error } = await adminClient().rpc('check_rate_limit', { p_key: key, p_max: 300, p_window_seconds: 60 })
  if (error) {
    console.error('[payment-webhook] rate limit indisponível', error.message)
    return false
  }
  return data !== true
}

async function processEvent(provider: string, ev: NormalizedEvent): Promise<{ status: string; reason?: string }> {
  const db = adminClient()
  const payload = { ...ev }
  const { data: inserted, error: insErr } = await db
    .from('webhook_events')
    .upsert({ provider, event_id: ev.eventId.slice(0, 200), event_type: ev.eventType.slice(0, 120), signature_valid: true, payload },
      { onConflict: 'provider,event_id', ignoreDuplicates: true })
    .select('id')
  if (insErr) throw insErr

  let eventRowId = inserted?.[0]?.id as string | undefined
  if (!eventRowId) {
    // Reentrega: só reprocessa se a tentativa anterior falhou.
    const { data: existing, error } = await db.from('webhook_events').select('id, status, attempts')
      .eq('provider', provider).eq('event_id', ev.eventId.slice(0, 200)).single()
    if (error) throw error
    if (existing.status !== 'failed' && existing.status !== 'received') return { status: 'duplicate' }
    eventRowId = existing.id
  }

  if (ev.kind === 'ignored') {
    await db.from('webhook_events').update({ status: 'ignored', processed_at: new Date().toISOString(), error: 'unsupported_event' }).eq('id', eventRowId)
    return { status: 'ignored', reason: 'unsupported_event' }
  }

  const { data: result, error: rpcErr } = await db.rpc('apply_gateway_event', {
    p_provider: provider,
    p_event_type: ev.kind,
    p_invoice_ref: ev.invoiceRef,
    p_charge_id: ev.chargeId,
    p_transaction_id: ev.transactionId,
    p_amount: ev.amount,
    p_paid_at: ev.paidAt,
    p_method: ev.method,
  })
  const { data: current } = await db.from('webhook_events').select('attempts').eq('id', eventRowId).single()
  const attempts = (current?.attempts ?? 0) + 1
  if (rpcErr) {
    await db.from('webhook_events').update({ status: 'failed', attempts, error: rpcErr.message.slice(0, 500) }).eq('id', eventRowId)
    throw rpcErr
  }
  const r = (result ?? {}) as { status?: string; reason?: string; company_id?: string }
  const status = r.status === 'processed' ? 'processed' : r.status === 'failed' ? 'failed' : 'ignored'
  await db.from('webhook_events').update({
    status, attempts, company_id: r.company_id ?? null, error: r.reason ?? null, processed_at: new Date().toISOString(),
  }).eq('id', eventRowId)
  if (r.company_id) {
    await db.from('integrations').update({ last_event_at: new Date().toISOString(), last_error: status === 'failed' ? r.reason ?? null : null })
      .eq('provider', provider).or(`company_id.eq.${r.company_id},company_id.is.null`)
  }
  return { status, reason: r.reason }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return respond(req, { ok: false, error: 'method_not_allowed' }, 405)
  const url = new URL(req.url)
  const provider = url.pathname.split('/').filter(Boolean).pop() ?? ''
  const adapter = getGateway(provider)
  if (!adapter) return respond(req, { ok: false, error: 'unknown_provider', message: 'Provedor desconhecido.' }, 404)

  if (!adapter.isConfigured(env)) {
    return respond(req, {
      ok: false, error: 'not_configured',
      message: `${adapter.label}: Não configurado. Defina os secrets ${adapter.requiredSecrets.join(', ')} na Edge Function.`,
    }, 503)
  }

  try {
    if (await rateLimited(`webhook:${provider}:${clientIp(req)}`)) {
      return respond(req, { ok: false, error: 'rate_limited' }, 429)
    }
    const length = Number(req.headers.get('content-length') ?? '0')
    if (length > MAX_BODY_BYTES) return respond(req, { ok: false, error: 'payload_too_large' }, 413)
    const rawBody = await req.text()
    if (rawBody.length > MAX_BODY_BYTES) return respond(req, { ok: false, error: 'payload_too_large' }, 413)

    const wreq = { headers: req.headers, url, rawBody }
    if (!(await adapter.verifySignature(wreq, env))) {
      await adminClient().from('webhook_events').insert({
        provider, event_id: `invalid:${crypto.randomUUID()}`, event_type: 'invalid_signature', signature_valid: false,
        status: 'failed', error: 'invalid_signature', payload: { ip: clientIp(req), bytes: rawBody.length },
      })
      return respond(req, { ok: false, error: 'invalid_signature' }, 401)
    }

    let events: NormalizedEvent[]
    try {
      events = await adapter.parseEvents(wreq, env)
    } catch (e) {
      if (e instanceof GatewayError) return respond(req, { ok: false, error: e.code }, e.retryable ? 503 : 422)
      return respond(req, { ok: false, error: 'invalid_payload' }, 400)
    }

    const results = []
    for (const ev of events) results.push({ event_id: ev.eventId, ...(await processEvent(provider, ev)) })
    return respond(req, { ok: true, results })
  } catch (e) {
    // 5xx → o provedor reenvia; a idempotência garante que nada seja duplicado.
    console.error('[payment-webhook] falha ao processar', e instanceof Error ? e.message : e)
    return respond(req, { ok: false, error: 'processing_failed' }, 500)
  }
})
