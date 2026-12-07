// Avisos dos sistemas conectados: POST /functions/v1/system-webhook/<system_id>
// Corpo: { events: [{ id, type, data }] } (ou um único evento). Assinado com HMAC (X-WebCash-Signature).
// Tipos: account.created | account.updated | account.synced (data.account = snapshot) | account.deleted | ping.
// Idempotente por (system_id, id); falhas retornam 500 para o sistema reenviar.
import { adminClient } from '../_shared/supabase.ts'
import { clientIp, json, UUID_RE } from '../_shared/http.ts'
import { SIGNATURE_HEADER, verifySignature } from '../_shared/hub/signature.ts'

const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_EVENTS = 200

interface InEvent { id?: unknown; type?: unknown; data?: unknown }

async function rateLimited(key: string): Promise<boolean> {
  const { data, error } = await adminClient().rpc('check_rate_limit', { p_key: key, p_max: 600, p_window_seconds: 60 })
  if (error) return false
  return data !== true
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(req, { ok: false, error: 'method_not_allowed' }, 405)
  const systemId = new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? ''
  if (!UUID_RE.test(systemId)) return json(req, { ok: false, error: 'unknown_system' }, 404)

  try {
    if (await rateLimited(`system-webhook:${systemId}:${clientIp(req)}`)) return json(req, { ok: false, error: 'rate_limited' }, 429)
    if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return json(req, { ok: false, error: 'payload_too_large' }, 413)
    const raw = await req.text()
    if (raw.length > MAX_BODY_BYTES) return json(req, { ok: false, error: 'payload_too_large' }, 413)

    const db = adminClient()
    const { data: sec, error: secErr } = await db.rpc('system_webhook_secret', { p_system_id: systemId })
    if (secErr) throw secErr
    const secret = (sec as { ok?: boolean; secret?: string | null })?.ok ? (sec as { secret?: string }).secret : null
    if (!secret) return json(req, { ok: false, error: 'unknown_system' }, 404)
    if (!(await verifySignature(secret, raw, req.headers.get(SIGNATURE_HEADER)))) {
      return json(req, { ok: false, error: 'invalid_signature' }, 401)
    }

    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return json(req, { ok: false, error: 'invalid_json' }, 400) }
    const list: InEvent[] = Array.isArray((parsed as { events?: unknown }).events)
      ? (parsed as { events: InEvent[] }).events
      : [parsed as InEvent]
    if (list.length > MAX_EVENTS) return json(req, { ok: false, error: 'too_many_events' }, 413)

    const results: Array<{ id: string; status: string; reason?: string | null }> = []
    let failed = false
    for (const ev of list) {
      const id = typeof ev?.id === 'string' ? ev.id.slice(0, 200) : ''
      const type = typeof ev?.type === 'string' ? ev.type.slice(0, 60) : ''
      if (!id || !type) { results.push({ id, status: 'failed', reason: 'invalid_event' }); continue }
      const { data, error } = await db.rpc('ingest_system_event', {
        p_system_id: systemId, p_event_id: id, p_event_type: type, p_payload: (ev.data ?? {}) as Record<string, unknown>,
      })
      if (error) { failed = true; results.push({ id, status: 'error' }); console.error('[system-webhook]', error.message); continue }
      const r = data as { status: string; reason?: string | null }
      results.push({ id, status: r.status, reason: r.reason ?? null })
    }
    return json(req, { ok: !failed, results }, failed ? 500 : 200)
  } catch (e) {
    console.error('[system-webhook] falha', e instanceof Error ? e.message : e)
    return json(req, { ok: false, error: 'processing_failed' }, 500)
  }
})
