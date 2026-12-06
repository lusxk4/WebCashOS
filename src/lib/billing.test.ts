import { describe, expect, it } from 'vitest'
import {
  billingSchedule, delinquencyBucket, effectiveInvoiceStatus, frequencyLabel, invoiceStatusFromPayments,
  firstBillingOnOrAfter, monthlyAmount, nextBillingDate, presetFromInterval, subscriptionPreview,
} from './billing'

// Os MESMOS casos estão em supabase/tests/06_billing_dashboard.test.sql (paridade TS × SQL).
export const NEXT_DATE_CASES: [string, 'day' | 'week' | 'month' | 'year', number, number, string][] = [
  ['2026-01-05', 'week', 1, 5, '2026-01-12'],
  ['2026-12-28', 'week', 1, 28, '2027-01-04'],
  ['2026-01-05', 'week', 2, 5, '2026-01-19'],
  ['2026-01-31', 'month', 1, 31, '2026-02-28'],
  ['2026-02-28', 'month', 1, 31, '2026-03-31'],
  ['2026-03-31', 'month', 1, 31, '2026-04-30'],
  ['2028-01-31', 'month', 1, 31, '2028-02-29'],
  ['2026-01-15', 'month', 1, 15, '2026-02-15'],
  ['2026-11-30', 'month', 3, 30, '2027-02-28'],
  ['2026-08-31', 'month', 6, 31, '2027-02-28'],
  ['2028-02-29', 'year', 1, 29, '2029-02-28'],
  ['2029-02-28', 'year', 3, 29, '2032-02-29'],
  ['2026-12-31', 'month', 1, 31, '2027-01-31'],
  ['2026-01-01', 'day', 10, 1, '2026-01-11'],
  ['2026-02-25', 'day', 5, 25, '2026-03-02'],
]

describe('nextBillingDate', () => {
  it.each(NEXT_DATE_CASES)('%s + %s×%i (âncora %i) = %s', (current, interval, count, anchor, expected) => {
    expect(nextBillingDate(current, interval, count, anchor)).toBe(expected)
  })

  it('mantém o dia âncora 31 ao longo do ano', () => {
    expect(billingSchedule('2026-01-31', 'month', 1, 6)).toEqual([
      '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30',
    ])
  })

  it('semanal mantém o dia da semana', () => {
    const days = billingSchedule('2026-01-07', 'week', 1, 10).map((d) => new Date(`${d}T12:00:00Z`).getUTCDay())
    expect(new Set(days).size).toBe(1)
  })

  it('rejeita intervalo inválido', () => {
    expect(() => nextBillingDate('2026-01-01', 'month', 0, 1)).toThrow()
  })
})

describe('monthlyAmount (MRR)', () => {
  it('normaliza frequências para valor mensal', () => {
    expect(monthlyAmount(100, 'month', 1)).toBe(100)
    expect(monthlyAmount(300, 'month', 3)).toBe(100)
    expect(monthlyAmount(1200, 'year', 1)).toBe(100)
    expect(monthlyAmount(50, 'week', 1)).toBe(216.67)
    expect(monthlyAmount(100, 'week', 2)).toBe(216.67)
    expect(monthlyAmount(10, 'day', 1)).toBe(304.17)
    expect(monthlyAmount(600, 'month', 6)).toBe(100)
  })
})

describe('status derivado', () => {
  it('vencido somente quando não quitada e vencimento < hoje', () => {
    expect(effectiveInvoiceStatus('pending', '2026-01-09', '2026-01-10')).toBe('overdue')
    expect(effectiveInvoiceStatus('partially_paid', '2026-01-09', '2026-01-10')).toBe('overdue')
    expect(effectiveInvoiceStatus('pending', '2026-01-10', '2026-01-10')).toBe('pending')
    expect(effectiveInvoiceStatus('paid', '2026-01-01', '2026-01-10')).toBe('paid')
    expect(effectiveInvoiceStatus('canceled', '2026-01-01', '2026-01-10')).toBe('canceled')
  })

  it('pagamento parcial, total e estorno', () => {
    expect(invoiceStatusFromPayments(100, [], 'pending')).toEqual({ status: 'pending', amountPaid: 0 })
    expect(invoiceStatusFromPayments(100, [{ kind: 'payment', amount: 40 }], 'pending')).toEqual({ status: 'partially_paid', amountPaid: 40 })
    expect(invoiceStatusFromPayments(100, [{ kind: 'payment', amount: 40 }, { kind: 'payment', amount: 60 }], 'pending')).toEqual({ status: 'paid', amountPaid: 100 })
    expect(invoiceStatusFromPayments(100, [{ kind: 'payment', amount: 100 }, { kind: 'refund', amount: 30 }], 'paid')).toEqual({ status: 'partially_paid', amountPaid: 70 })
    expect(invoiceStatusFromPayments(100, [{ kind: 'payment', amount: 100 }, { kind: 'refund', amount: 100 }], 'paid')).toEqual({ status: 'refunded', amountPaid: 0 })
  })
})

describe('inadimplência por faixas', () => {
  it.each([
    [0, null], [1, '1'], [2, '1'], [3, '3'], [6, '3'], [7, '7'], [14, '7'], [15, '15'], [30, '15'], [31, '30+'], [400, '30+'],
  ])('%i dias → %s', (days, bucket) => {
    expect(delinquencyBucket(days)).toBe(bucket)
  })
})

describe('frequências', () => {
  it('rótulos em PT-BR', () => {
    expect(frequencyLabel('week', 1)).toBe('Semanal')
    expect(frequencyLabel('week', 2)).toBe('Quinzenal')
    expect(frequencyLabel('month', 3)).toBe('Trimestral')
    expect(frequencyLabel('day', 10)).toBe('A cada 10 dias')
    expect(presetFromInterval('month', 12)).toBe('annual')
  })
})

describe('início de assinatura (espelho de create_subscription / pgTAP 08)', () => {
  it('não cobra retroativamente', () => {
    expect(firstBillingOnOrAfter('2026-10-31', 'month', 1, 31, '2026-12-05')).toBe('2026-12-31')
    expect(firstBillingOnOrAfter('2026-12-01', 'week', 1, 1, '2026-12-05')).toBe('2026-12-08')
    expect(firstBillingOnOrAfter('2026-12-05', 'week', 1, 5, '2026-12-05')).toBe('2026-12-05')
  })
  it('semanal começando hoje cobra hoje e a cada 7 dias', () => {
    expect(subscriptionPreview('2026-12-05', 'week', 1, 0, '2026-12-05')).toEqual(['2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26'])
  })
  it('teste grátis adia a primeira cobrança', () => {
    expect(subscriptionPreview('2026-12-05', 'month', 1, 7, '2026-12-05', 3)).toEqual(['2026-12-12', '2027-01-12', '2027-02-12'])
  })
  it('respeita a data de término', () => {
    expect(subscriptionPreview('2027-06-01', 'week', 2, 0, '2027-06-01', 4, '2027-06-20')).toEqual(['2027-06-01', '2027-06-15'])
  })
})
