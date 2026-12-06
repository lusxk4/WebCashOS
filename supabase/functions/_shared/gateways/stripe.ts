// Stripe — header `Stripe-Signature: t=<ts>,v1=<hmac>`; HMAC-SHA256 de `${t}.${corpo}` com o
// signing secret do endpoint; tolerância de 5 minutos contra replay.
import { hmacSha256Hex, parseKeyValueHeader, timingSafeEqual, toAmount, toInvoiceRef } from './crypto.ts'
import type { NormalizedEvent, PaymentGatewayAdapter } from './types.ts'

export const STRIPE_TOLERANCE_SECONDS = 300

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

function methodOf(o: Obj): NormalizedEvent['method'] {
  const types = Array.isArray(o.payment_method_types) ? (o.payment_method_types as string[]) : []
  if (types.includes('pix')) return 'pix'
  if (types.includes('boleto')) return 'boleto'
  if (types.includes('card')) return 'credit_card'
  return null
}

export const stripe: PaymentGatewayAdapter = {
  provider: 'stripe',
  label: 'Stripe',
  requiredSecrets: ['STRIPE_WEBHOOK_SECRET'],
  isConfigured: (env) => !!env('STRIPE_WEBHOOK_SECRET'),
  async verifySignature(req, env, now = Date.now()) {
    const secret = env('STRIPE_WEBHOOK_SECRET')
    if (!secret) return false
    const parts = parseKeyValueHeader(req.headers.get('stripe-signature'))
    const t = parts.get('t')?.[0]
    const signatures = parts.get('v1') ?? []
    if (!t || !/^\d+$/.test(t) || signatures.length === 0) return false
    if (Math.abs(Math.floor(now / 1000) - Number(t)) > STRIPE_TOLERANCE_SECONDS) return false
    const expected = await hmacSha256Hex(secret, `${t}.${req.rawBody}`)
    return signatures.some((s) => timingSafeEqual(s, expected))
  },
  async parseEvents(req) {
    const event = JSON.parse(req.rawBody) as { id?: string; type?: string; created?: number; data?: { object?: Obj } }
    const type = String(event.type ?? '')
    const o = obj(event.data?.object)
    if (!event.id || !type) return []
    const base = { eventId: String(event.id), eventType: type }
    const meta = obj(o.metadata)
    switch (type) {
      case 'payment_intent.succeeded':
        return [{
          ...base, kind: 'payment_confirmed', invoiceRef: toInvoiceRef(meta.invoice_id), chargeId: str(o.id),
          transactionId: str(o.id), amount: toAmount(o.amount_received, true),
          paidAt: event.created ? new Date(event.created * 1000).toISOString() : null, method: methodOf(o),
        }]
      case 'payment_intent.processing':
        return [{ ...base, kind: 'payment_processing', invoiceRef: toInvoiceRef(meta.invoice_id), chargeId: str(o.id), transactionId: str(o.id), amount: null, paidAt: null, method: methodOf(o) }]
      case 'charge.refunded': {
        const refunds = obj(o.refunds)
        const latest = Array.isArray(refunds.data) ? obj(refunds.data[0]) : {}
        return [{
          ...base, kind: 'payment_refunded', invoiceRef: toInvoiceRef(meta.invoice_id), chargeId: str(o.payment_intent),
          transactionId: str(o.payment_intent), amount: toAmount(latest.amount ?? o.amount_refunded, true), paidAt: null, method: null,
        }]
      }
      default:
        return [{ ...base, kind: 'ignored', invoiceRef: null, chargeId: null, transactionId: null, amount: null, paidAt: null, method: null }]
    }
  },
}
