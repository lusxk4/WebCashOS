import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartCard, ChartTooltipBox, SERIES_COLORS, STATUS_COLORS, axisProps, gridProps, type LegendItem } from '@/components/charts/chart-kit'
import { formatAxisCurrency, formatCurrency, formatMonthLabel, formatNumber, toNumber } from '@/lib/format'
import type { ReportPayload } from './api'

interface Series { key: string; label: string; color: string; money: boolean }
interface ChartSpec {
  title: string
  description: string
  category: string
  categoryLabel?: (v: string) => string
  series: Series[]
  type: 'bar' | 'line'
  data: Record<string, unknown>[]
}

const MAX_BARS = 12
const short = (s: string) => (s.length > 14 ? `${s.slice(0, 13)}…` : s)

function topBy(rows: Record<string, unknown>[], key: string) {
  return [...rows].sort((a, b) => toNumber(b[key] as number) - toNumber(a[key] as number)).slice(0, MAX_BARS)
}

function specFor(r: ReportPayload): ChartSpec | null {
  const rows = r.rows
  if (!rows.length) return null
  switch (r.key) {
    case 'revenue':
      return {
        title: 'Faturado × recebido por empresa', description: rows.length > MAX_BARS ? `${MAX_BARS} empresas de maior faturamento` : 'Valores do período',
        category: 'company_name', type: 'bar', data: topBy(rows, 'billed'),
        series: [
          { key: 'billed', label: 'Faturado', color: SERIES_COLORS[0], money: true },
          { key: 'received', label: 'Recebido no período', color: SERIES_COLORS[1], money: true },
        ],
      }
    case 'monthly':
      return {
        title: 'Evolução mensal', description: 'Faturado, recebido e MRR estimado por mês',
        category: 'month', categoryLabel: (v) => formatMonthLabel(`${v}-01`), type: 'line', data: rows,
        series: [
          { key: 'billed', label: 'Faturado', color: SERIES_COLORS[0], money: true },
          { key: 'received', label: 'Recebido', color: SERIES_COLORS[1], money: true },
          { key: 'mrr', label: 'MRR', color: SERIES_COLORS[2], money: true },
        ],
      }
    case 'recurring':
      return {
        title: 'MRR por empresa', description: 'Assinaturas ativas e em atraso',
        category: 'company_name', type: 'bar', data: topBy(rows, 'mrr'),
        series: [{ key: 'mrr', label: 'MRR', color: SERIES_COLORS[0], money: true }],
      }
    case 'customers':
      return {
        title: 'Novos × cancelados por empresa', description: 'Movimentação de clientes no período',
        category: 'company_name', type: 'bar', data: topBy(rows, 'active'),
        series: [
          { key: 'new', label: 'Novos', color: SERIES_COLORS[0], money: false },
          { key: 'canceled', label: 'Cancelados', color: SERIES_COLORS[1], money: false },
        ],
      }
    case 'sales':
      return {
        title: 'MRR vendido por responsável', description: 'Assinaturas iniciadas no período',
        category: 'seller', type: 'bar', data: topBy(rows, 'mrr_sold'),
        series: [{ key: 'mrr_sold', label: 'MRR vendido', color: SERIES_COLORS[0], money: true }],
      }
    case 'employees':
      return {
        title: 'Recebimentos lançados por funcionário', description: 'Pagamentos registrados manualmente no período',
        category: 'employee', type: 'bar', data: topBy(rows, 'payments_amount'),
        series: [{ key: 'payments_amount', label: 'Valor recebido', color: SERIES_COLORS[0], money: true }],
      }
    case 'delinquency': {
      const m = (k: string) => toNumber(r.summary.find((s) => s.key === k)?.value)
      return {
        title: 'Valor em atraso por faixa', description: 'Posição atual',
        category: 'bucket', type: 'bar',
        data: [{ bucket: '1 a 6 dias', amount: m('b1') }, { bucket: '7 a 30 dias', amount: m('b7') }, { bucket: 'Mais de 30 dias', amount: m('b30') }],
        series: [{ key: 'amount', label: 'Em atraso', color: STATUS_COLORS.critical, money: true }],
      }
    }
    default:
      return null
  }
}

export function ReportChart({ report }: { report: ReportPayload }) {
  const spec = specFor(report)
  if (!spec) return null
  const fmt = (s: Series, v: unknown) => (s.money ? formatCurrency(v as number) : formatNumber(v as number))
  const label = (v: unknown) => (spec.categoryLabel ? spec.categoryLabel(String(v)) : String(v ?? '—'))
  const legend: LegendItem[] = spec.series.map((s) => ({ label: s.label, color: s.color }))
  const allZero = spec.data.every((d) => spec.series.every((s) => toNumber(d[s.key] as number) === 0))
  const money = spec.series.every((s) => s.money)
  const yAxis = <YAxis {...axisProps} width={money ? 76 : 40} allowDecimals={!money ? false : undefined} tickFormatter={(v: number) => (money ? formatAxisCurrency(v) : formatNumber(v))} />
  const tooltip = (
    <Tooltip
      cursor={spec.type === 'bar' ? { fill: 'var(--muted)', opacity: 0.5 } : { stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }}
      content={({ active, payload }) => {
        const d = payload?.[0]?.payload as Record<string, unknown> | undefined
        if (!active || !d) return null
        return <ChartTooltipBox title={label(d[spec.category])} rows={spec.series.map((s) => ({ label: s.label, value: fmt(s, d[s.key]), color: s.color }))} />
      }}
    />
  )

  return (
    <ChartCard
      title={spec.title}
      description={spec.description}
      legend={legend}
      empty={allZero}
      height={240}
      table={{ columns: [report.columns.find((c) => c.key === spec.category)?.label ?? 'Item', ...spec.series.map((s) => s.label)],
               rows: spec.data.map((d) => [label(d[spec.category]), ...spec.series.map((s) => fmt(s, d[s.key]))]) }}
    >
      <ResponsiveContainer>
        {spec.type === 'line' ? (
          <LineChart data={spec.data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey={spec.category} {...axisProps} tickFormatter={label} minTickGap={16} />
            {yAxis}
            {tooltip}
            {spec.series.map((s) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={spec.data.length <= 2 ? { r: 4 } : false} activeDot={{ r: 4 }} />)}
          </LineChart>
        ) : (
          <BarChart data={spec.data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="24%" barGap={2}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey={spec.category} {...axisProps} interval={0} fontSize={10} tickFormatter={(v: string) => short(label(v))} />
            {yAxis}
            {tooltip}
            {spec.series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={40} />)}
          </BarChart>
        )}
      </ResponsiveContainer>
    </ChartCard>
  )
}
