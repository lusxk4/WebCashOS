// Efí (Pix) — a Efí autentica webhooks por mTLS. Quando o mTLS não termina na Edge Function,
// a Efí recomenda cadastrar a URL com `?hmac=<segredo>&ignorar=`; o segredo é comparado aqui.
// O txid da cobrança Pix deve ser o id da fatura WebCash sem hífens (32 caracteres).
import { timingSafeEqual, toAmount, toInvoiceRef } from './crypto.ts'
import type { NormalizedEvent, PaymentGatewayAdapter } from './types.ts'

interface PixEntry {
  endToEndId?: string
  txid?: string
  valor?: string
  horario?: string
  devolucoes?: { id?: string; rtrId?: string; valor?: string; status?: string; horario?: { liquidacao?: string } }[]
}

export const efi: PaymentGatewayAdapter = {
  provider: 'efi',
  label: 'Efí',
  requiredSecrets: ['EFI_WEBHOOK_TOKEN'],
  isConfigured: (env) => !!env('EFI_WEBHOOK_TOKEN'),
  async verifySignature(req, env) {
    const expected = env('EFI_WEBHOOK_TOKEN')
    const received = req.url.searchParams.get('hmac')
    return !!expected && !!received && timingSafeEqual(received, expected)
  },
  async parseEvents(req) {
    const body = JSON.parse(req.rawBody) as { pix?: PixEntry[] }
    const events: NormalizedEvent[] = []
    for (const pix of body.pix ?? []) {
      if (!pix.endToEndId) continue
      const ref = toInvoiceRef(pix.txid)
      events.push({
        eventId: `pix:${pix.endToEndId}`,
        eventType: 'pix',
        kind: 'payment_confirmed',
        invoiceRef: ref,
        chargeId: pix.txid ?? null,
        transactionId: pix.endToEndId,
        amount: toAmount(pix.valor),
        paidAt: pix.horario ?? null,
        method: 'pix',
      })
      for (const d of pix.devolucoes ?? []) {
        if (d.status !== 'DEVOLVIDO') continue
        events.push({
          eventId: `devolucao:${d.rtrId ?? d.id ?? pix.endToEndId}`,
          eventType: 'pix.devolucao',
          kind: 'payment_refunded',
          invoiceRef: ref,
          chargeId: pix.txid ?? null,
          transactionId: pix.endToEndId,
          amount: toAmount(d.valor),
          paidAt: d.horario?.liquidacao ?? null,
          method: 'pix',
        })
      }
    }
    return events
  },
}
