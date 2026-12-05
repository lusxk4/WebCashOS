import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { TIMEZONE } from './format'

/** Data ISO (YYYY-MM-DD) de hoje em America/Sao_Paulo. */
export function todaySP(now: Date = new Date()): string {
  return format(new TZDate(now, TIMEZONE), 'yyyy-MM-dd')
}

export function parseISODate(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split('-').map(Number)
  return { y, m, d }
}

export function toISODate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Aritmética de datas puras em UTC (sem efeito de fuso/horário de verão). */
export function addDaysISO(iso: string, days: number): string {
  const { y, m, d } = parseISODate(iso)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return toISODate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
}

export function daysBetween(fromISO: string, toISO: string): number {
  const a = parseISODate(fromISO)
  const b = parseISODate(toISO)
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000)
}

export function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export type PeriodPreset = 'today' | '7d' | '30d' | 'month' | 'prev_month' | '12m' | 'custom'

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  today: 'Hoje',
  '7d': 'Últimos 7 dias',
  '30d': 'Últimos 30 dias',
  month: 'Mês atual',
  prev_month: 'Mês anterior',
  '12m': 'Últimos 12 meses',
  custom: 'Personalizado',
}

export interface DateRange {
  from: string
  to: string
}

export function presetRange(preset: Exclude<PeriodPreset, 'custom'>, today: string = todaySP()): DateRange {
  const { y, m } = parseISODate(today)
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case '7d':
      return { from: addDaysISO(today, -6), to: today }
    case '30d':
      return { from: addDaysISO(today, -29), to: today }
    case 'month':
      return { from: toISODate(y, m, 1), to: toISODate(y, m, lastDayOfMonth(y, m)) }
    case 'prev_month': {
      const py = m === 1 ? y - 1 : y
      const pm = m === 1 ? 12 : m - 1
      return { from: toISODate(py, pm, 1), to: toISODate(py, pm, lastDayOfMonth(py, pm)) }
    }
    case '12m': {
      const sy = m === 12 ? y : y - 1
      const sm = m === 12 ? 1 : m + 1
      return { from: toISODate(sy, sm, 1), to: today }
    }
  }
}
