import { TZDate } from '@date-fns/tz'
import { format as fmt, parseISO, formatDistanceToNowStrict } from 'date-fns'
import { ptBR } from 'date-fns/locale'

export const TIMEZONE = 'America/Sao_Paulo'

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brlCompact = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 })
const num = new Intl.NumberFormat('pt-BR')
const pct = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 })

/** Converte numeric do Postgres (string ou number) em number. */
export function toNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}

export function formatCurrency(value: number | string | null | undefined): string {
  return brl.format(toNumber(value))
}
export function formatCurrencyCompact(value: number | string | null | undefined): string {
  const n = toNumber(value)
  return Math.abs(n) < 10000 ? brl.format(n) : brlCompact.format(n)
}
const brlInt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
/** Rótulo curto para eixos de gráficos (sem centavos; compacto a partir de 10 mil). */
export function formatAxisCurrency(value: number | string | null | undefined): string {
  const n = toNumber(value)
  return Math.abs(n) < 10000 ? brlInt.format(n) : brlCompact.format(n)
}
export function formatNumber(value: number | string | null | undefined): string {
  return num.format(toNumber(value))
}
export function formatPercent(ratio: number | null | undefined): string {
  return pct.format(ratio ?? 0)
}

/** Datas "puras" (vencimento etc.) chegam como 'YYYY-MM-DD' e não devem sofrer conversão de fuso. */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—'
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-')
    return `${d}/${m}/${y}`
  }
  const date = typeof value === 'string' ? parseISO(value) : value
  return fmt(new TZDate(date, TIMEZONE), 'dd/MM/yyyy')
}

/** Instantes (timestamptz) exibidos em America/Sao_Paulo. */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  const date = typeof value === 'string' ? parseISO(value) : value
  return fmt(new TZDate(date, TIMEZONE), 'dd/MM/yyyy HH:mm')
}

export function formatRelative(value: string | Date | null | undefined): string {
  if (!value) return '—'
  const date = typeof value === 'string' ? parseISO(value) : value
  return formatDistanceToNowStrict(date, { locale: ptBR, addSuffix: true })
}

export function formatMonthLabel(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number)
  const label = fmt(new Date(y, m - 1, 1), 'MMM/yy', { locale: ptBR })
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function onlyDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '')
}

export function formatPhone(value: string | null | undefined): string {
  const d = onlyDigits(value)
  if (!d) return '—'
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return d
}

export function formatDocument(value: string | null | undefined): string {
  const d = onlyDigits(value)
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  return d || '—'
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

/** "1.234,56" | "1234.56" | "R$ 10" → 1234.56 */
export function parseCurrencyInput(value: string): number {
  const cleaned = value.replace(/[^\d,.-]/g, '')
  if (cleaned.includes(',')) return Number(cleaned.replace(/\./g, '').replace(',', '.'))
  return Number(cleaned)
}

export function formatDays(n: number | null | undefined): string {
  const v = Number(n ?? 0)
  return `${formatNumber(v)} ${v === 1 ? 'dia' : 'dias'}`
}
