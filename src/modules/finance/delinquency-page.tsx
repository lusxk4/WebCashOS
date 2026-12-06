import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, CalendarClock, ShieldAlert, Users } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { ChartCard, ChartTooltipBox, STATUS_COLORS, axisProps, gridProps } from '@/components/charts/chart-kit'
import { DataTable, FilterSelect, SearchInput, TableToolbar, type Column } from '@/components/shared/data-table'
import { PageHeader } from '@/components/shared/page-header'
import { ExportMenu } from '@/components/shared/export-menu'
import { StatCard } from '@/components/shared/stat-card'
import { EmptyState } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { DELINQUENCY_BUCKETS } from '@/lib/billing'
import { formatAxisCurrency, formatCurrency, formatDate, formatDays, formatNumber, formatPhone, toNumber } from '@/lib/format'
import { useDelinquency, type DelinquencyRow } from './api'

const PAGE = 20
const SHORT: Record<string, string> = { '1': '1–2', '3': '3–6', '7': '7–14', '15': '15–30', '30+': '> 30' }

export function DelinquencyPage() {
  const navigate = useNavigate()
  const { context } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const query = useDelinquency(companyId)
  const [search, setSearch] = useState('')
  const [bucket, setBucket] = useState('')
  const [page, setPage] = useState(0)
  const rows = useMemo(() => query.data ?? [], [query.data])
  const showCompany = !companyId && (context?.is_ceo || (context?.companies.length ?? 0) > 1)

  const buckets = useMemo(() => DELINQUENCY_BUCKETS.map((b) => {
    const items = rows.filter((r) => r.bucket === b.key)
    return { key: b.key, label: b.label, short: SHORT[b.key], customers: items.length, amount: items.reduce((s, r) => s + toNumber(r.overdue_amount), 0) }
  }), [rows])
  const total = buckets.reduce((s, b) => s + b.amount, 0)
  const oldest = rows.reduce((m, r) => Math.max(m, r.days_overdue ?? 0), 0)

  const filtered = useMemo(() => {
    const t = search.trim().toLowerCase()
    return rows.filter((r) => (!bucket || r.bucket === bucket)
      && (!t || [r.customer_name, r.email, r.phone, r.company_name].some((v) => v?.toLowerCase().includes(t))))
  }, [rows, bucket, search])
  const pageRows = filtered.slice(page * PAGE, page * PAGE + PAGE)

  const columns: Column<DelinquencyRow>[] = [
    {
      key: 'customer', header: 'Cliente',
      cell: (r) => (
        <div className="min-w-0 max-w-[9rem] sm:max-w-xs lg:max-w-md">
          <p className="truncate font-medium">{r.customer_name}</p>
          <p className="truncate text-xs text-muted-foreground">{[showCompany ? r.company_name : null, r.email, r.phone ? formatPhone(r.phone) : null].filter(Boolean).join(' · ') || '—'}</p>
        </div>
      ),
    },
    { key: 'invoices', header: 'Faturas', headClassName: 'text-right hidden sm:table-cell', className: 'text-right tabular hidden sm:table-cell', cell: (r) => formatNumber(r.overdue_invoices) },
    { key: 'amount', header: 'Em atraso', headClassName: 'text-right', className: 'text-right tabular font-medium', cell: (r) => formatCurrency(r.overdue_amount) },
    { key: 'since', header: 'Vencida desde', headClassName: 'hidden md:table-cell', className: 'tabular hidden md:table-cell', cell: (r) => formatDate(r.oldest_due_date) },
    {
      key: 'days', header: 'Atraso',
      cell: (r) => <Badge variant={(r.days_overdue ?? 0) > 30 ? 'destructive' : (r.days_overdue ?? 0) >= 7 ? 'warning' : 'secondary'}>{formatDays(r.days_overdue)}</Badge>,
    },
  ]

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Inadimplência"
        description={`${currentCompany ? currentCompany.name : 'Todas as empresas acessíveis'} · faixas pelo atraso da fatura vencida mais antiga de cada cliente.`}
        actions={<ExportMenu permission="delinquency.export" params={{ report: 'list_delinquency', companyId }} />}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Total em atraso" icon={<AlertTriangle />} tone="danger" loading={query.isLoading} value={formatCurrency(total)} />
        <StatCard label="Clientes inadimplentes" icon={<Users />} tone="warning" loading={query.isLoading} value={formatNumber(rows.length)} />
        <StatCard label="Maior atraso" icon={<CalendarClock />} loading={query.isLoading} value={rows.length ? formatDays(oldest) : '—'} className="col-span-2 lg:col-span-1" />
      </div>

      <ChartCard
        title="Valor em atraso por faixa"
        description="Soma dos saldos vencidos por faixa de dias em atraso"
        loading={query.isLoading}
        empty={total === 0}
        height={220}
        className="mb-6"
        table={{ columns: ['Faixa', 'Clientes', 'Valor'], rows: buckets.map((b) => [b.label, formatNumber(b.customers), formatCurrency(b.amount)]) }}
      >
        <ResponsiveContainer>
          <BarChart data={buckets} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="short" {...axisProps} interval={0} fontSize={10} />
            <YAxis {...axisProps} width={76} tickFormatter={(v: number) => formatAxisCurrency(v)} />
            <Tooltip
              cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
              content={({ active, payload }) => {
                const d = payload?.[0]?.payload as (typeof buckets)[number] | undefined
                if (!active || !d) return null
                return <ChartTooltipBox title={d.label} rows={[
                  { label: 'Em atraso', value: formatCurrency(d.amount), color: STATUS_COLORS.critical },
                  { label: 'Clientes', value: formatNumber(d.customers) },
                ]} />
              }}
            />
            <Bar dataKey="amount" fill={STATUS_COLORS.critical} radius={[4, 4, 0, 0]} maxBarSize={56}
              onClick={(d) => { const key = (d as unknown as { key?: string }).key; if (key) { setBucket(key === bucket ? '' : key); setPage(0) } }}
              className="cursor-pointer" />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <Card className="overflow-hidden">
        <TableToolbar>
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(0) }} placeholder="Buscar cliente, e-mail ou telefone" />
          <FilterSelect value={bucket} onChange={(v) => { setBucket(v); setPage(0) }} allLabel="Todas as faixas"
            options={DELINQUENCY_BUCKETS.map((b) => ({ value: b.key, label: b.label }))} placeholder="Faixa" />
        </TableToolbar>
        <DataTable
          columns={columns}
          rows={pageRows}
          isLoading={query.isLoading}
          error={query.error}
          onRetry={() => query.refetch()}
          rowKey={(r) => r.customer_id}
          onRowClick={(r) => navigate(`/clientes/${r.customer_id}`)}
          total={filtered.length}
          page={page}
          pageSize={PAGE}
          onPageChange={setPage}
          empty={rows.length
            ? <EmptyState title="Nenhum cliente nesta seleção" description="Ajuste a busca ou a faixa." />
            : <EmptyState icon={<ShieldAlert />} title="Nenhum cliente inadimplente" description="Clientes com faturas vencidas aparecem aqui automaticamente." />}
        />
      </Card>
    </div>
  )
}

