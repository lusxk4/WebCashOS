// Mercado Pago — header `x-signature: ts=<ts>,v1=<hmac>` + `x-request-id`.
// Manifesto assinado: `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` (HMAC-SHA256 com a chave secreta).
// A notificação não traz o status: o pagamento é consultado na API com o access token.
import { hmacSha256Hex, parseKeyValueHeader, timingSafeEqual, toAmount, toInvoiceRef } from './crypto.ts'
import { GatewayError, type NormalizedEvent, type NormalizedKind, type PaymentGatewayAdapter } from './types.ts'

const KIND: Record<string, NormalizedKind> = {
  approved: 'payment_confirmed',
  refunded: 'payment_refunded',
  charged_back: 'payment_refunded',
  in_process: 'payment_processing',
}
const METHOD: Record<string, NormalizedEvent['method']> = { bank_transfer: 'pix', ticket: 'boleto', credit_card: 'credit_card' }

function dataId(req: { url: URL; rawBody: string }): string | null {
  const fromQuery = req.url.searchParams.get('data.id')
  if (fromQuery) return fromQuery
  try {
    const id = (JSON.parse(req.rawBody) as { data?: { id?: unknown } }).data?.id
    return id == null ? null : String(id)
  } catch {
    return null
  }
}

export const mercadopago: PaymentGatewayAdapter = {
  provider: 'mercadopago',
  label: 'Mercado Pago',
  requiredSecrets: ['MERCADOPAGO_WEBHOOK_SECRET', 'MERCADOPAGO_ACCESS_TOKEN'],
  isConfigured: (env) => !!env('MERCADOPAGO_WEBHOOK_SECRET') && !!env('MERCADOPAGO_ACCESS_TOKEN'),
  async verifySignature(req, env) {
    const secret = env('MERCADOPAGO_WEBHOOK_SECRET')
    const parts = parseKeyValueHeader(req.headers.get('x-signature'))
    const ts = parts.get('ts')?.[0]
    const v1 = parts.get('v1')?.[0]
    const requestId = req.headers.get('x-request-id')
    let id = dataId(req)
    if (!secret || !ts || !v1 || !id) return false
    if (/^[a-z0-9]+$/i.test(id)) id = id.toLowerCase()
    const manifest = `id:${id};${requestId ? `request-id:${requestId};` : ''}ts:${ts};`
    return timingSafeEqual(v1, await hmacSha256Hex(secret, manifest))
  },
  async parseEvents(req, env, fetcher = fetch) {
    const body = JSON.parse(req.rawBody) as { id?: unknown; type?: string; action?: string }
    const type = String(body.type ?? '')
    const id = dataId(req)
    if (!id) return []
    const eventId = `${body.id ?? `${type}:${id}`}`
    if (type !== 'payment') {
      return [{ eventId, eventType: type || 'unknown', kind: 'ignored', invoiceRef: null, chargeId: null, transactionId: null, amount: null, paidAt: null, method: null }]
    }
    const res = await fetcher(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${env('MERCADOPAGO_ACCESS_TOKEN')}` },
    })
    if (!res.ok) throw new GatewayError('provider_unavailable', `Mercado Pago respondeu ${res.status}`, res.status >= 500 || res.status === 429)
    const p = (await res.json()) as Record<string, unknown>
    const status = String(p.status ?? '')
    const refunds = Array.isArray(p.refunds) ? (p.refunds as Record<string, unknown>[]) : []
    const kind = KIND[status] ?? 'ignored'
    return [{
      eventId: `${eventId}:${status}`,
      eventType: `${body.action ?? type}:${status}`,
      kind,
      invoiceRef: toInvoiceRef(p.external_reference),
      chargeId: String(p.id ?? id),
      transactionId: String(p.id ?? id),
      amount: kind === 'payment_refunded'
        ? toAmount(refunds.length ? refunds[refunds.length - 1].amount : p.transaction_amount_refunded ?? p.transaction_amount)
        : toAmount(p.transaction_amount),
      paidAt: typeof p.date_approved === 'string' ? p.date_approved : null,
      method: METHOD[String(p.payment_type_id ?? '')] ?? null,
    }]
  },
}
