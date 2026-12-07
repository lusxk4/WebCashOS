// Formatação PT-BR dos relatórios exportados (sem dependências: roda no Deno e no Vitest).

export type CellFormat = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'datetime' | 'month' | 'phone'

export interface ReportColumn {
  key: string
  label: string
  format: CellFormat
}

export interface ReportMetric {
  key: string
  label: string
  value: number | null
  previous: number | null
  format: CellFormat
}

export interface ReportPayload {
  key: string
  title: string
  description?: string
  period?: { from: string; to: string } | null
  previous?: { from: string; to: string } | null
  period_applies?: boolean
  generated_at: string
  scope: { company_id: string | null; companies: string[] }
  summary: ReportMetric[]
  columns: ReportColumn[]
  rows: Record<string, unknown>[]
  totals?: Record<string, unknown> | null
  total_rows?: number
  limit?: number
}

const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 })
const nfPct = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** "2026-03-07" → "07/03/2026". Aceita também timestamps ISO (usa só a data). */
export function formatDateBR(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v
}

/** Instante ISO → "DD/MM/AAAA HH:mm" em America/Sao_Paulo. */
export function formatDateTimeBR(v: string): string {
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`
}

export function formatPhoneBR(v: string): string {
  const d = v.replace(/\D/g, '')
  const local = d.length > 11 && d.startsWith('55') ? d.slice(2) : d
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`
  return v
}

/** Valor de uma célula como texto PT-BR (PDF, prévia e CSV de campos não numéricos). */
export function formatCell(value: unknown, format: CellFormat): string {
  if (value === null || value === undefined || value === '') return '—'
  switch (format) {
    case 'currency': {
      const n = toNumber(value)
      return n === null ? '—' : `R$ ${nf2.format(n)}`
    }
    case 'number': {
      const n = toNumber(value)
      return n === null ? '—' : nf0.format(n)
    }
    case 'percent': {
      const n = toNumber(value)
      return n === null ? '—' : `${nfPct.format(n * 100)}%`
    }
    case 'date':
      return formatDateBR(String(value))
    case 'datetime':
      return formatDateTimeBR(String(value))
    case 'month': {
      const m = /^(\d{4})-(\d{2})/.exec(String(value))
      return m ? `${m[2]}/${m[1]}` : String(value)
    }
    case 'phone':
      return formatPhoneBR(String(value))
    default:
      return String(value)
  }
}

export function periodLabel(r: ReportPayload): string {
  if (r.period_applies === false) return `Posição em ${formatDateTimeBR(r.generated_at)}`
  if (!r.period) return 'Todo o histórico'
  return `${formatDateBR(r.period.from)} a ${formatDateBR(r.period.to)}`
}

export function scopeLabel(r: ReportPayload): string {
  const list = r.scope.companies
  if (r.scope.company_id && list.length === 1) return list[0]
  if (list.length === 0) return 'Nenhuma empresa'
  if (list.length <= 4) return `Consolidado: ${list.join(', ')}`
  return `Consolidado de ${list.length} empresas`
}

/** Nome de arquivo seguro: webcash-faturamento-por-empresa-2026-03-07.csv */
export function exportFileName(r: ReportPayload, ext: string): string {
  const slug = r.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(r.generated_at))
  return `webcash-${slug || r.key}-${date}.${ext}`
}

export function metricChange(m: ReportMetric): string | null {
  if (m.previous === null || m.previous === undefined || m.value === null) return null
  const prev = toNumber(m.previous)
  const cur = toNumber(m.value)
  if (prev === null || cur === null) return null
  if (prev === 0) return cur === 0 ? 'sem variação' : null
  const pct = ((cur - prev) / Math.abs(prev)) * 100
  const sign = pct > 0 ? '+' : ''
  return `${sign}${nfPct.format(pct)}% vs. período anterior`
}
