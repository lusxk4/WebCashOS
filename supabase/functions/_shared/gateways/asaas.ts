// Asaas — o webhook envia o token configurado no painel no header `asaas-access-token`.
import { timingSafeEqual, toAmount, toInvoiceRef } from './crypto.ts'
import type { NormalizedEvent, NormalizedKind, PaymentGatewayAdapter } from './types.ts'

const KIND: Record<string, NormalizedKind> = {
  PAYMENT_CONFIRMED: 'payment_confirmed',
  PAYMENT_RECEIVED: 'payment_confirmed',
  PAYMENT_RECEIVED_IN_CASH: 'payment_confirmed',
  PAYMENT_REFUNDED: 'payment_refunded',
  PAYMENT_AWAITING_RISK_ANALYSIS: 'payment_processing',
}
const METHOD: Record<string, NormalizedEvent['method']> = { PIX: 'pix', BOLETO: 'boleto', CREDIT_CARD: 'credit_card' }

export const asaas: PaymentGatewayAdapter = {
  provider: 'asaas',
  label: 'Asaas',
  requiredSecrets: ['ASAAS_WEBHOOK_TOKEN'],
  isConfigured: (env) => !!env('ASAAS_WEBHOOK_TOKEN'),
  async verifySignature(req, env) {
    const expected = env('ASAAS_WEBHOOK_TOKEN')
    const received = req.headers.get('asaas-access-token')
    return !!expected && !!received && timingSafeEqual(received, expected)
  },
  async parseEvents(req) {
    const body = JSON.parse(req.rawBody) as { id?: string; event?: string; payment?: Record<string, unknown> }
    const event = String(body.event ?? '')
    const p = body.payment ?? {}
    const paymentId = typeof p.id === 'string' ? p.id : null
    if (!event || !paymentId) return []
    return [{
      eventId: body.id ? String(body.id) : `${event}:${paymentId}`,
      eventType: event,
      kind: KIND[event] ?? 'ignored',
      invoiceRef: toInvoiceRef(p.externalReference),
      chargeId: paymentId,
      transactionId: paymentId,
      amount: toAmount(p.value),
      paidAt: typeof p.clientPaymentDate === 'string' ? `${p.clientPaymentDate}T12:00:00-03:00`
        : typeof p.paymentDate === 'string' ? `${p.paymentDate}T12:00:00-03:00` : null,
      method: METHOD[String(p.billingType ?? '')] ?? null,
    }]
  },
}
