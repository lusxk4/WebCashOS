import { useMemo } from 'react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { ChartCard, ChartTooltipBox, SERIES_COLORS, STATUS_COLORS, axisProps, gridProps } from '@/components/charts/chart-kit'
import { formatAxisCurrency, formatCurrency, formatMonthLabel, formatNumber, toNumber } from '@/lib/format'

export interface TimeseriesRow {
  month: string
  company_id: string
  company_name: string
  billed: number
  received: number
  overdue: number
  mrr: number
  customers_total: number
  customers_new: number
}

interface MonthAgg {
  month: string
  label: string
  billed: number
  received: number
  overdue: number
  mrr: number
  customers_new: number
  customers_total: number
}

/** Consolida as linhas (mês × empresa) em totais por mês. */
export function aggregateByMonth(rows: TimeseriesRow[]): MonthAgg[] {
  const map = new Map<string, MonthAgg>()
  for (const r of rows) {
    const cur = map.get(r.month) ?? {
      month: r.month, label: formatMonthLabel(r.month), billed: 0, received: 0, overdue: 0, mrr: 0, customers_new: 0, customers_total: 0,
    }
    cur.billed += toNumber(r.billed)
    cur.received += toNumber(r.received)
    cur.overdue += toNumber(r.overdue)
    cur.mrr += toNumber(r.mrr)
    cur.customers_new += toNumber(r.customers_new)
    cur.customers_total += toNumber(r.customers_total)
    map.set(r.month, cur)
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month))
}

const yMoney = { ...axisProps, width: 76, tickFormatter: (v: number) => formatAxisCurrency(v) }
const cursor = { stroke: 'var(--muted-foreground)', strokeWidth: 1, strokeDasharray: '3 3' }

interface TipProps {
  active?: boolean
  label?: string | number
  payload?: readonly { dataKey?: unknown; value?: unknown; color?: string; name?: unknown; payload?: Record<string, unknown> }[]
}

function moneyTooltip(names: Record<string, string>) {
  return function Tip({ active, payload, label }: TipProps) {
    if (!active || !payload?.length) return null
    return (
      <ChartTooltipBox
        title={String(label ?? '')}
        rows={payload.map((p) => ({ label: names[String(p.dataKey)] ?? String(p.name), value: formatCurrency(Number(p.value)), color: p.color }))}
      />
    )
  }
}

export function BilledReceivedChart({ data, loading }: { data: MonthAgg[]; loading: boolean }) {
  const names = { billed: 'Faturado', received: 'Recebido' }
  const empty = data.every((d) => d.billed === 0 && d.received === 0)
  return (
    <ChartCard
      title="Faturado × Recebido"
      description="Valores mensais por competência de vencimento e data de recebimento"
      loading={loading}
      empty={empty}
      legend={[{ label: 'Faturado', color: SERIES_COLORS[0] }, { label: 'Recebido', color: SERIES_COLORS[1] }]}
      table={{ columns: ['Mês', 'Faturado', 'Recebido'], rows: data.map((d) => [d.label, formatCurrency(d.billed), formatCurrency(d.received)]) }}
    >
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...axisProps} minTickGap={12} />
          <YAxis {...yMoney} />
          <Tooltip cursor={cursor} content={moneyTooltip(names)} />
          <Line type="monotone" dataKey="billed" stroke={SERIES_COLORS[0]} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} />
          <Line type="monotone" dataKey="received" stroke={SERIES_COLORS[1]} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

export function MrrChart({ data, loading }: { data: MonthAgg[]; loading: boolean }) {
  const empty = data.every((d) => d.mrr === 0)
  return (
    <ChartCard
      title="Evolução do MRR"
      description="Receita recorrente mensal normalizada no fim de cada mês"
      loading={loading}
      empty={empty}
      table={{ columns: ['Mês', 'MRR'], rows: data.map((d) => [d.label, formatCurrency(d.mrr)]) }}
    >
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="mrr-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={SERIES_COLORS[0]} stopOpacity={0.22} />
              <stop offset="100%" stopColor={SERIES_COLORS[0]} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...axisProps} minTickGap={12} />
          <YAxis {...yMoney} />
          <Tooltip cursor={cursor} content={moneyTooltip({ mrr: 'MRR' })} />
          <Area type="monotone" dataKey="mrr" stroke={SERIES_COLORS[0]} strokeWidth={2} fill="url(#mrr-fill)" activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} />
        </AreaChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

export function NewCustomersChart({ data, loading }: { data: MonthAgg[]; loading: boolean }) {
  const empty = data.every((d) => d.customers_new === 0)
  return (
    <ChartCard
      title="Novos clientes"
      description="Clientes cadastrados por mês"
      loading={loading}
      empty={empty}
      height={220}
      table={{ columns: ['Mês', 'Novos clientes', 'Base total'], rows: data.map((d) => [d.label, formatNumber(d.customers_new), formatNumber(d.customers_total)]) }}
    >
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...axisProps} minTickGap={12} />
          <YAxis {...axisProps} width={36} allowDecimals={false} />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
            content={({ active, payload, label }: TipProps) =>
              active && payload?.length ? (
                <ChartTooltipBox title={String(label)} rows={[
                  { label: 'Novos clientes', value: formatNumber(Number(payload[0].value)), color: SERIES_COLORS[2] },
                  { label: 'Base total', value: formatNumber(Number(payload[0].payload?.customers_total)) },
                ]} />
              ) : null}
          />
          <Bar dataKey="customers_new" fill={SERIES_COLORS[2]} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

export function OverdueChart({ data, loading }: { data: MonthAgg[]; loading: boolean }) {
  const empty = data.every((d) => d.overdue === 0)
  return (
    <ChartCard
      title="Saldo vencido"
      description="Valor em atraso no fim de cada mês"
      loading={loading}
      empty={empty}
      height={220}
      table={{ columns: ['Mês', 'Vencido'], rows: data.map((d) => [d.label, formatCurrency(d.overdue)]) }}
    >
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...axisProps} minTickGap={12} />
          <YAxis {...yMoney} />
          <Tooltip cursor={cursor} content={moneyTooltip({ overdue: 'Vencido' })} />
          <Line type="monotone" dataKey="overdue" stroke={STATUS_COLORS.critical} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

/** Recebido nos meses exibidos, por empresa (barra horizontal, cor única: a identidade está no rótulo). */
export function RevenueByCompanyChart({ rows, loading }: { rows: TimeseriesRow[]; loading: boolean }) {
  const data = useMemo(() => {
    const map = new Map<string, { name: string; received: number }>()
    for (const r of rows) {
      const cur = map.get(r.company_id) ?? { name: r.company_name, received: 0 }
      cur.received += toNumber(r.received)
      map.set(r.company_id, cur)
    }
    return [...map.values()].sort((a, b) => b.received - a.received)
  }, [rows])
  const empty = data.every((d) => d.received === 0)
  const height = Math.max(160, data.length * 40 + 24)
  return (
    <ChartCard
      title="Receita por empresa"
      description="Total recebido nos últimos 12 meses"
      loading={loading}
      empty={empty}
      height={height}
      table={{ columns: ['Empresa', 'Recebido'], rows: data.map((d) => [d.name, formatCurrency(d.received)]) }}
    >
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }} barCategoryGap="30%">
          <CartesianGrid {...gridProps} vertical horizontal={false} />
          <XAxis type="number" {...axisProps} tickFormatter={(v: number) => formatAxisCurrency(v)} />
          <YAxis type="category" dataKey="name" {...axisProps} width={110} tick={{ fill: 'var(--foreground)', fontSize: 12 }} />
          <Tooltip
            cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
            content={({ active, payload }: TipProps) =>
              active && payload?.length ? (
                <ChartTooltipBox title={String(payload[0].payload?.name)} rows={[{ label: 'Recebido', value: formatCurrency(Number(payload[0].value)), color: SERIES_COLORS[0] }]} />
              ) : null}
          />
          <Bar dataKey="received" fill={SERIES_COLORS[0]} radius={[0, 4, 4, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

/**
 * Comparativo de recebimentos entre empresas ao longo dos meses. Cada empresa mantém sua cor
 * (ordem alfabética estável, independente do ranking); acima de 7 empresas, as demais viram "Outras".
 */
export function CompanyComparisonChart({ rows, loading }: { rows: TimeseriesRow[]; loading: boolean }) {
  const { data, series } = useMemo(() => {
    const companies = [...new Map(rows.map((r) => [r.company_id, r.company_name])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    const named = companies.length > 8 ? companies.slice(0, 7) : companies
    const namedIds = new Set(named.map(([id]) => id))
    const s = named.map(([id, name], i) => ({ key: id, name, color: SERIES_COLORS[i] }))
    if (companies.length > 8) s.push({ key: 'others', name: 'Outras', color: SERIES_COLORS[7] })
    const months = new Map<string, Record<string, number | string>>()
    for (const r of rows) {
      const row = months.get(r.month) ?? { month: r.month, label: formatMonthLabel(r.month) }
      const key = namedIds.has(r.company_id) ? r.company_id : 'others'
      row[key] = toNumber(row[key] as number) + toNumber(r.received)
      months.set(r.month, row)
    }
    return { data: [...months.values()].sort((a, b) => String(a.month).localeCompare(String(b.month))), series: s }
  }, [rows])
  const names = Object.fromEntries(series.map((s) => [s.key, s.name]))
  const empty = data.every((d) => series.every((s) => !toNumber(d[s.key] as number)))
  return (
    <ChartCard
      title="Comparativo entre empresas"
      description="Recebimentos mensais por empresa"
      loading={loading}
      empty={empty || series.length < 2}
      legend={series.map((s) => ({ label: s.name, color: s.color }))}
      table={{
        columns: ['Mês', ...series.map((s) => s.name)],
        rows: data.map((d) => [String(d.label), ...series.map((s) => formatCurrency(toNumber(d[s.key] as number)))]),
      }}
    >
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="label" {...axisProps} minTickGap={12} />
          <YAxis {...yMoney} />
          <Tooltip cursor={cursor} content={moneyTooltip(names)} />
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} stroke={s.color} strokeWidth={2} dot={false} connectNulls
              activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}

/** Composição da carteira no período: recebido × a vencer × vencido (barra segmentada com rótulos). */
export function PortfolioBar({ received, pending, overdue }: { received: number; pending: number; overdue: number }) {
  const parts = [
    { key: 'received', label: 'Recebido no período', value: received, color: STATUS_COLORS.good },
    { key: 'pending', label: 'A vencer', value: pending, color: SERIES_COLORS[0] },
    { key: 'overdue', label: 'Vencido', value: overdue, color: STATUS_COLORS.critical },
  ]
  const total = parts.reduce((s, p) => s + p.value, 0)
  if (total <= 0) {
    return <p className="text-sm text-muted-foreground">Sem valores recebidos ou em aberto no período.</p>
  }
  return (
    <div className="space-y-3">
      <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full" role="img"
        aria-label={parts.map((p) => `${p.label}: ${formatCurrency(p.value)}`).join('; ')}>
        {parts.filter((p) => p.value > 0).map((p) => (
          <div key={p.key} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.value / total) * 100}%`, backgroundColor: p.color, minWidth: 4 }} />
        ))}
      </div>
      <ul className="grid gap-2 sm:grid-cols-3">
        {parts.map((p) => (
          <li key={p.key} className="flex items-start gap-2">
            <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
            <div>
              <p className="text-xs text-muted-foreground">{p.label}</p>
              <p className="text-sm font-semibold tabular">{formatCurrency(p.value)}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">{Math.round((p.value / total) * 100)}%</span>
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

