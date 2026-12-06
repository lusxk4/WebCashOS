import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, Banknote, BriefcaseBusiness, CalendarClock, LineChart, Repeat, UserCheck, Users, type LucideIcon,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { formatCurrency, formatDate, formatDateTime, formatMonthLabel, formatNumber, formatPercent, formatPhone, toNumber } from '@/lib/format'

export type CellFormat = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'datetime' | 'month' | 'phone'

export interface ReportColumn { key: string; label: string; format: CellFormat }
export interface ReportMetric { key: string; label: string; value: number | null; previous: number | null; format: CellFormat }
export interface ReportPayload {
  key: string
  kind: 'report' | 'list'
  title: string
  description?: string
  period: { from: string; to: string } | null
  previous: { from: string; to: string } | null
  period_applies?: boolean
  generated_at: string
  scope: { company_id: string | null; companies: string[] }
  summary: ReportMetric[]
  columns: ReportColumn[]
  rows: Record<string, unknown>[]
  totals?: Record<string, unknown> | null
  total_rows?: number
  limit: number
}

export interface ReportDef {
  key: string
  label: string
  description: string
  icon: LucideIcon
  perms: string[]
  /** Período sugerido ao abrir o relatório. */
  preferredPeriod?: '12m'
}

export const REPORTS: ReportDef[] = [
  { key: 'revenue', label: 'Faturamento', description: 'Por empresa e consolidado', icon: Banknote, perms: ['reports.view', 'finance.view'] },
  { key: 'monthly', label: 'Crescimento mensal', description: 'Evolução mês a mês', icon: LineChart, perms: ['reports.view', 'finance.view'], preferredPeriod: '12m' },
  { key: 'recurring', label: 'Receita recorrente', description: 'MRR, ARR e churn', icon: Repeat, perms: ['reports.view', 'finance.view'] },
  { key: 'receivables', label: 'Recebidos e pendentes', description: 'Faturas do período', icon: CalendarClock, perms: ['reports.view', 'finance.view'] },
  { key: 'delinquency', label: 'Inadimplência', description: 'Posição atual por faixa', icon: AlertTriangle, perms: ['reports.view', 'delinquency.view'] },
  { key: 'customers', label: 'Clientes', description: 'Ativos, novos e cancelados', icon: Users, perms: ['reports.view', 'customers.view'] },
  { key: 'sales', label: 'Desempenho comercial', description: 'Por responsável de vendas', icon: BriefcaseBusiness, perms: ['reports.view', 'customers.view'] },
  { key: 'employees', label: 'Por funcionário', description: 'Ações registradas no sistema', icon: UserCheck, perms: ['reports.view', 'employees.view'] },
]

export function useReport(params: { report: string; from?: string | null; to?: string | null; companyId?: string | null; filters?: Record<string, string>; enabled?: boolean }) {
  return useQuery({
    queryKey: ['report', params.report, params.from, params.to, params.companyId ?? null, params.filters ?? {}],
    enabled: params.enabled ?? true,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('report_data', {
        p_report: params.report,
        p_from: params.from ?? undefined,
        p_to: params.to ?? undefined,
        p_company_id: params.companyId ?? undefined,
        p_filters: params.filters ?? {},
      })
      if (error) throw error
      return data as unknown as ReportPayload
    },
  })
}

export function formatReportCell(value: unknown, format: CellFormat): string {
  if (value === null || value === undefined || value === '') return '—'
  switch (format) {
    case 'currency': return formatCurrency(value as number)
    case 'number': return formatNumber(value as number)
    case 'percent': return formatPercent(toNumber(value as number))
    case 'date': return formatDate(String(value))
    case 'datetime': return formatDateTime(String(value))
    case 'month': return formatMonthLabel(`${String(value).slice(0, 7)}-01`)
    case 'phone': return formatPhone(String(value))
    default: return String(value)
  }
}

export const NUMERIC_FORMATS = new Set<CellFormat>(['number', 'currency', 'percent'])

/** Variação relativa entre o valor atual e o anterior (null quando não comparável). */
export function metricDelta(m: ReportMetric): number | null {
  if (m.previous === null || m.previous === undefined || m.value === null) return null
  const prev = toNumber(m.previous)
  if (prev === 0) return null
  return (toNumber(m.value) - prev) / Math.abs(prev)
}
