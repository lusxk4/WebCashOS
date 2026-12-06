/**
 * Regras de cobrança — ESPELHO EXATO das funções SQL `private.next_billing_date`,
 * `private.monthly_amount` e da derivação de status/inadimplência no banco.
 * O banco é a fonte da verdade; este módulo serve para pré-visualização na interface
 * e é coberto pelos mesmos casos de teste (Vitest × pgTAP).
 */
import { addDaysISO, daysBetween, lastDayOfMonth, parseISODate, toISODate } from './dates'

export type BillingInterval = 'day' | 'week' | 'month' | 'year'

export type FrequencyPreset = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'custom'

export const FREQUENCY_PRESETS: Record<Exclude<FrequencyPreset, 'custom'>, { interval: BillingInterval; count: number; label: string }> = {
  weekly: { interval: 'week', count: 1, label: 'Semanal' },
  biweekly: { interval: 'week', count: 2, label: 'Quinzenal' },
  monthly: { interval: 'month', count: 1, label: 'Mensal' },
  quarterly: { interval: 'month', count: 3, label: 'Trimestral' },
  semiannual: { interval: 'month', count: 6, label: 'Semestral' },
  annual: { interval: 'year', count: 1, label: 'Anual' },
}

export function presetFromInterval(interval: BillingInterval, count: number): FrequencyPreset {
  for (const [key, p] of Object.entries(FREQUENCY_PRESETS)) {
    if (p.interval === interval && p.count === count) return key as FrequencyPreset
  }
  if (interval === 'month' && count === 12) return 'annual'
  return 'custom'
}

export function frequencyLabel(interval: BillingInterval, count: number): string {
  const preset = presetFromInterval(interval, count)
  if (preset !== 'custom') return FREQUENCY_PRESETS[preset].label
  const unit = { day: ['dia', 'dias'], week: ['semana', 'semanas'], month: ['mês', 'meses'], year: ['ano', 'anos'] }[interval]
  return `A cada ${count} ${count === 1 ? unit[0] : unit[1]}`
}

/**
 * Próxima data de cobrança a partir da data atual do ciclo.
 * Mês/ano usam o dia âncora original (dia 31 → último dia do mês quando não existir).
 */
export function nextBillingDate(current: string, interval: BillingInterval, count: number, anchorDay: number): string {
  if (count < 1) throw new Error('interval_count deve ser >= 1')
  switch (interval) {
    case 'day':
      return addDaysISO(current, count)
    case 'week':
      return addDaysISO(current, 7 * count)
    case 'month':
    case 'year': {
      const { y, m } = parseISODate(current)
      const monthsToAdd = interval === 'month' ? count : count * 12
      const total = y * 12 + (m - 1) + monthsToAdd
      const ty = Math.floor(total / 12)
      const tm = (total % 12) + 1
      return toISODate(ty, tm, Math.min(anchorDay, lastDayOfMonth(ty, tm)))
    }
  }
}

/** Gera as N próximas datas a partir da data inicial (inclusive). */
export function billingSchedule(start: string, interval: BillingInterval, count: number, n: number): string[] {
  const anchor = parseISODate(start).d
  const dates = [start]
  while (dates.length < n) dates.push(nextBillingDate(dates[dates.length - 1], interval, count, anchor))
  return dates
}

/** Valor mensal normalizado (base do MRR). Arredondado a centavos. */
export function monthlyAmount(amount: number, interval: BillingInterval, count: number): number {
  const factor = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }[interval]
  return Math.round(((amount * factor) / count) * 100) / 100
}

export type InvoiceStatus = 'pending' | 'processing' | 'partially_paid' | 'paid' | 'refunded' | 'canceled'
export type EffectiveInvoiceStatus = InvoiceStatus | 'overdue'

/** "Vencido" é derivado: vencimento < hoje (America/Sao_Paulo) e não quitada. */
export function effectiveInvoiceStatus(status: InvoiceStatus, dueDate: string, today: string): EffectiveInvoiceStatus {
  if ((status === 'pending' || status === 'partially_paid') && dueDate < today) return 'overdue'
  return status
}

export function daysOverdue(dueDate: string, today: string): number {
  return Math.max(0, daysBetween(dueDate, today))
}

export type DelinquencyBucket = '1' | '3' | '7' | '15' | '30+'

export const DELINQUENCY_BUCKETS: { key: DelinquencyBucket; label: string; min: number; max: number | null }[] = [
  { key: '1', label: '1 a 2 dias', min: 1, max: 2 },
  { key: '3', label: '3 a 6 dias', min: 3, max: 6 },
  { key: '7', label: '7 a 14 dias', min: 7, max: 14 },
  { key: '15', label: '15 a 30 dias', min: 15, max: 30 },
  { key: '30+', label: 'Mais de 30 dias', min: 31, max: null },
]

export function delinquencyBucket(days: number): DelinquencyBucket | null {
  if (days < 1) return null
  if (days <= 2) return '1'
  if (days <= 6) return '3'
  if (days <= 14) return '7'
  if (days <= 30) return '15'
  return '30+'
}

/** Status da fatura a partir dos pagamentos (espelho de private.recalc_invoice). */
export function invoiceStatusFromPayments(
  total: number,
  payments: { kind: 'payment' | 'refund'; amount: number }[],
  current: InvoiceStatus,
): { status: InvoiceStatus; amountPaid: number } {
  if (current === 'canceled') return { status: 'canceled', amountPaid: 0 }
  const paid = payments.filter((p) => p.kind === 'payment').reduce((s, p) => s + p.amount, 0)
  const refunded = payments.filter((p) => p.kind === 'refund').reduce((s, p) => s + p.amount, 0)
  const net = Math.round((paid - refunded) * 100) / 100
  if (net >= total && total > 0) return { status: 'paid', amountPaid: net }
  if (net > 0) return { status: 'partially_paid', amountPaid: net }
  if (refunded > 0) return { status: 'refunded', amountPaid: 0 }
  return { status: current === 'processing' ? 'processing' : 'pending', amountPaid: 0 }
}

/** Primeira data do ciclo >= minDate (espelho de private.first_billing_on_or_after). */
export function firstBillingOnOrAfter(start: string, interval: BillingInterval, count: number, anchorDay: number, minDate: string): string {
  let d = start
  let guard = 0
  while (d < minDate) {
    d = nextBillingDate(d, interval, count, anchorDay)
    if (++guard > 20000) throw new Error('Ciclo de cobrança inválido')
  }
  return d
}

/**
 * Prévia das próximas cobranças de uma nova assinatura (espelho de create_subscription):
 * teste grátis adia a 1ª cobrança; sem cobranças retroativas (1º ciclo a partir de hoje).
 */
export function subscriptionPreview(start: string, interval: BillingInterval, count: number, trialDays: number, today: string, n = 4, endDate?: string | null): string[] {
  const base = trialDays > 0 ? addDaysISO(start, trialDays) : start
  const anchor = parseISODate(base).d
  const first = firstBillingOnOrAfter(base, interval, count, anchor, today)
  const dates = [first]
  while (dates.length < n) dates.push(nextBillingDate(dates[dates.length - 1], interval, count, anchor))
  return endDate ? dates.filter((d) => d <= endDate) : dates
}
