// Testes dos adaptadores de webhook (executados pelo Vitest; o código roda no Deno em produção).
import { describe, expect, it } from 'vitest'
import { hmacSha256Hex, timingSafeEqual, toAmount, toInvoiceRef } from './crypto.ts'
import { asaas } from './asaas.ts'
import { efi } from './efi.ts'
import { mercadopago } from './mercadopago.ts'
import { stripe } from './stripe.ts'
import { getGateway } from './index.ts'
import type { EnvReader } from './types.ts'

const INVOICE = '3f2b8c1e-7a4d-4e5f-9b6a-1c2d3e4f5a6b'
const envOf = (vars: Record<string, string>): EnvReader => (name) => vars[name]
const req = (rawBody: string, headers: Record<string, string> = {}, url = 'https://x.supabase.co/functions/v1/payment-webhook/p') =>
  ({ rawBody, headers: new Headers(headers), url: new URL(url) })

describe('primitivas', () => {
  it('compara strings em tempo constante', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true)
    expect(timingSafeEqual('abc', 'abd')).toBe(false)
    expect(timingSafeEqual('abc', 'abcd')).toBe(false)
  })
  it('normaliza referência da fatura', () => {
    expect(toInvoiceRef(INVOICE.toUpperCase())).toBe(INVOICE)
    expect(toInvoiceRef(INVOICE.replaceAll('-', ''))).toBe(INVOICE)
    expect(toInvoiceRef('pedido-123')).toBeNull()
    expect(toInvoiceRef(42)).toBeNull()
  })
  it('converte valores', () => {
    expect(toAmount('10.5')).toBe(10.5)
    expect(toAmount(1999, true)).toBe(19.99)
    expect(toAmount('abc')).toBeNull()
    expect(toAmount(-1)).toBeNull()
  })
  it('só reconhece provedores suportados', () => {
    expect(getGateway('asaas')?.label).toBe('Asaas')
    expect(getGateway('toString')).toBeNull()
    expect(getGateway('paypal')).toBeNull()
  })
})

describe('Asaas', () => {
  const env = envOf({ ASAAS_WEBHOOK_TOKEN: 'tok-secreto' })
  const body = JSON.stringify({
    id: 'evt_1', event: 'PAYMENT_RECEIVED',
    payment: { id: 'pay_9', value: 99.9, externalReference: INVOICE, billingType: 'PIX', paymentDate: '2026-12-01' },
  })
  it('não configurado sem token', () => expect(asaas.isConfigured(envOf({}))).toBe(false))
  it('valida o token do header', async () => {
    expect(await asaas.verifySignature(req(body, { 'asaas-access-token': 'tok-secreto' }), env)).toBe(true)
    expect(await asaas.verifySignature(req(body, { 'asaas-access-token': 'errado' }), env)).toBe(false)
    expect(await asaas.verifySignature(req(body), env)).toBe(false)
  })
  it('normaliza pagamento recebido', async () => {
    const [ev] = await asaas.parseEvents(req(body), env)
    expect(ev).toMatchObject({ eventId: 'evt_1', kind: 'payment_confirmed', invoiceRef: INVOICE, transactionId: 'pay_9', amount: 99.9, method: 'pix' })
  })
  it('ignora eventos não suportados', async () => {
    const [ev] = await asaas.parseEvents(req(JSON.stringify({ event: 'PAYMENT_CREATED', payment: { id: 'pay_1' } })), env)
    expect(ev.kind).toBe('ignored')
    expect(ev.eventId).toBe('PAYMENT_CREATED:pay_1')
  })
})

describe('Stripe', () => {
  const secret = 'whsec_test'
  const env = envOf({ STRIPE_WEBHOOK_SECRET: secret })
  const body = JSON.stringify({
    id: 'evt_s1', type: 'payment_intent.succeeded', created: 1764547200,
    data: { object: { id: 'pi_1', amount_received: 3550, metadata: { invoice_id: INVOICE }, payment_method_types: ['card'] } },
  })
  it('valida HMAC com tolerância de tempo', async () => {
    const t = 1764547200
    const sig = await hmacSha256Hex(secret, `${t}.${body}`)
    const verify = stripe.verifySignature as (r: ReturnType<typeof req>, e: EnvReader, now?: number) => Promise<boolean>
    expect(await verify(req(body, { 'stripe-signature': `t=${t},v1=${sig}` }), env, t * 1000)).toBe(true)
    expect(await verify(req(body, { 'stripe-signature': `t=${t},v1=${sig}` }), env, (t + 301) * 1000)).toBe(false)
    expect(await verify(req(body + ' ', { 'stripe-signature': `t=${t},v1=${sig}` }), env, t * 1000)).toBe(false)
    expect(await verify(req(body, { 'stripe-signature': `t=${t},v1=deadbeef,v1=${sig}` }), env, t * 1000)).toBe(true)
  })
  it('normaliza pagamento e estorno', async () => {
    const [paid] = await stripe.parseEvents(req(body), env)
    expect(paid).toMatchObject({ kind: 'payment_confirmed', invoiceRef: INVOICE, transactionId: 'pi_1', amount: 35.5, method: 'credit_card' })
    const refund = JSON.stringify({ id: 'evt_s2', type: 'charge.refunded', data: { object: { payment_intent: 'pi_1', amount_refunded: 1000, refunds: { data: [{ amount: 1000 }] }, metadata: {} } } })
    const [ref] = await stripe.parseEvents(req(refund), env)
    expect(ref).toMatchObject({ kind: 'payment_refunded', transactionId: 'pi_1', amount: 10 })
  })
})

describe('Mercado Pago', () => {
  const env = envOf({ MERCADOPAGO_WEBHOOK_SECRET: 'mp-secret', MERCADOPAGO_ACCESS_TOKEN: 'APP_USR-x' })
  const url = 'https://x.supabase.co/functions/v1/payment-webhook/mercadopago?data.id=123456&type=payment'
  const body = JSON.stringify({ id: 999, type: 'payment', action: 'payment.updated', data: { id: '123456' } })
  it('exige secret e access token', () => expect(mercadopago.isConfigured(envOf({ MERCADOPAGO_WEBHOOK_SECRET: 'x' }))).toBe(false))
  it('valida o manifesto x-signature', async () => {
    const sig = await hmacSha256Hex('mp-secret', 'id:123456;request-id:req-1;ts:1700000000;')
    expect(await mercadopago.verifySignature(req(body, { 'x-signature': `ts=1700000000,v1=${sig}`, 'x-request-id': 'req-1' }, url), env)).toBe(true)
    expect(await mercadopago.verifySignature(req(body, { 'x-signature': `ts=1700000000,v1=${sig}`, 'x-request-id': 'req-2' }, url), env)).toBe(false)
  })
  it('consulta o pagamento na API e normaliza', async () => {
    let called = ''
    const fetcher = (async (input: string, init?: RequestInit) => {
      called = `${input} ${(init?.headers as Record<string, string>).Authorization}`
      return new Response(JSON.stringify({ id: 123456, status: 'approved', transaction_amount: 50, external_reference: INVOICE, payment_type_id: 'bank_transfer', date_approved: '2026-12-01T10:00:00Z' }))
    }) as unknown as typeof fetch
    const [ev] = await mercadopago.parseEvents(req(body, {}, url), env, fetcher)
    expect(called).toBe('https://api.mercadopago.com/v1/payments/123456 Bearer APP_USR-x')
    expect(ev).toMatchObject({ eventId: '999:approved', kind: 'payment_confirmed', invoiceRef: INVOICE, amount: 50, method: 'pix' })
  })
  it('falha de API é retentável', async () => {
    const fetcher = (async () => new Response('err', { status: 503 })) as unknown as typeof fetch
    await expect(mercadopago.parseEvents(req(body, {}, url), env, fetcher)).rejects.toMatchObject({ code: 'provider_unavailable', retryable: true })
  })
})

describe('Efí', () => {
  const env = envOf({ EFI_WEBHOOK_TOKEN: 'efi-hmac' })
  const body = JSON.stringify({ pix: [{
    endToEndId: 'E123', txid: INVOICE.replaceAll('-', ''), valor: '120.00', horario: '2026-12-01T10:00:00Z',
    devolucoes: [{ id: 'D1', rtrId: 'D123', valor: '20.00', status: 'DEVOLVIDO' }, { id: 'D2', valor: '5.00', status: 'EM_PROCESSAMENTO' }],
  }] })
  it('valida o parâmetro hmac da URL', async () => {
    expect(await efi.verifySignature(req(body, {}, 'https://x/payment-webhook/efi?hmac=efi-hmac&ignorar='), env)).toBe(true)
    expect(await efi.verifySignature(req(body, {}, 'https://x/payment-webhook/efi?hmac=outro'), env)).toBe(false)
  })
  it('gera pagamento e devoluções concluídas', async () => {
    const events = await efi.parseEvents(req(body), env)
    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ kind: 'payment_confirmed', invoiceRef: INVOICE, transactionId: 'E123', amount: 120 })
    expect(events[1]).toMatchObject({ eventId: 'devolucao:D123', kind: 'payment_refunded', amount: 20 })
  })
})
