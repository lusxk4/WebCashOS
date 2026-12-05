import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, ArrowRight, Building2, CircleDollarSign, FileText, Hourglass, Percent, Receipt, Repeat, TrendingUp, UserMinus, Users, Wallet,
} from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { PageHeader } from '@/components/shared/page-header'
import { PeriodFilter, defaultPeriod, type PeriodValue } from '@/components/shared/period-filter'
import { StatCard } from '@/components/shared/stat-card'
import { CompanyAvatar } from '@/components/shared/company-avatar'
import { ErrorState, EmptyState } from '@/components/shared/states'
import { StatusBadge, COMPANY_STATUS } from '@/components/shared/status-badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCurrency, formatDate, formatNumber, formatPercent, toNumber } from '@/lib/format'
import { todaySP } from '@/lib/dates'
import { useCompanyCards, useDashboardOverview, useDashboardTimeseries } from './api'
import {
  BilledReceivedChart, CompanyComparisonChart, MrrChart, NewCustomersChart, OverdueChart, PortfolioBar, RevenueByCompanyChart,
  aggregateByMonth, type TimeseriesRow,
} from './charts'

function relDelta(current: number | null | undefined, previous: number | null | undefined): number | null {
  const c = toNumber(current)
  const p = toNumber(previous)
  if (!p) return null
  return (c - p) / p
}

export function DashboardPage() {
  const { context } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const [period, setPeriod] = useState<PeriodValue>(() => defaultPeriod('month'))
  const isCeo = !!context?.is_ceo
  const consolidated = isCeo && !companyId

  const overview = useDashboardOverview(period.range, companyId)
  const series = useDashboardTimeseries(todaySP(), 12, companyId)
  const cards = useCompanyCards(consolidated)

  const rows = useMemo(() => (series.data ?? []) as TimeseriesRow[], [series.data])
  const monthly = useMemo(() => aggregateByMonth(rows), [rows])
  const o = overview.data
  // O CEO sempre vê a seção financeira (zerada quando ainda não há empresas).
  const fin = !!o?.has_financial_access || isCeo
  const loading = overview.isLoading

  const scopeLabel = consolidated ? 'Visão consolidada de todas as empresas' : currentCompany ? `Empresa: ${currentCompany.name}` : 'Empresas às quais você tem acesso'
  const periodLabel = `${formatDate(period.range.from)} a ${formatDate(period.range.to)}`

  if (overview.isError) {
    return (
      <div>
        <PageHeader title="Visão Geral" description={scopeLabel} />
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={consolidated ? 'Visão Geral do ecossistema' : 'Visão Geral'}
        description={<>{scopeLabel} · <span className="tabular">{periodLabel}</span></>}
        actions={<PeriodFilter value={period} onChange={setPeriod} />}
      />

      {fin ? (
        <section aria-label="Indicadores financeiros" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="MRR" icon={<Repeat />} loading={loading} value={formatCurrency(o?.mrr)}
            hint={<span>ARR {formatCurrency(o?.arr)}</span>} />
          <StatCard label="Recebido no período" icon={<Wallet />} tone="success" loading={loading} value={formatCurrency(o?.received_period)}
            delta={o?.growth_rate} hint="vs. período anterior" />
          <StatCard label="Faturado no período" icon={<Receipt />} loading={loading} value={formatCurrency(o?.billed_period)}
            hint={<span>No ano {formatCurrency(o?.billed_ytd)}</span>} />
          <StatCard label="Receita acumulada no ano" icon={<TrendingUp />} loading={loading} value={formatCurrency(o?.received_ytd)} hint="Recebido desde 1º de janeiro" />
          <StatCard label="A receber (a vencer)" icon={<Hourglass />} loading={loading} value={formatCurrency(o?.pending_amount)} hint="Faturas em aberto não vencidas" />
          <StatCard label="Valor vencido" icon={<AlertTriangle />} tone={toNumber(o?.overdue_amount) > 0 ? 'danger' : 'default'} loading={loading}
            value={formatCurrency(o?.overdue_amount)} hint={`${formatNumber(o?.overdue_customers)} cliente(s) em atraso`} />
          <StatCard label="Taxa de inadimplência" icon={<Percent />} tone={toNumber(o?.delinquency_rate) > 0.1 ? 'warning' : 'default'} loading={loading}
            value={formatPercent(o?.delinquency_rate)} hint="Em aberto ÷ vencido no período" />
          <StatCard label="Assinaturas ativas" icon={<CircleDollarSign />} loading={loading} value={formatNumber(o?.subscriptions_active)}
            hint={<span>{formatNumber(o?.cancellations)} cancelamento(s) no período</span>} />
        </section>
      ) : null}

      <section aria-label="Indicadores operacionais" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {isCeo && consolidated && (
          <StatCard label="Empresas ativas" icon={<Building2 />} loading={loading} value={formatNumber(o?.companies_active)}
            hint={<span>de {formatNumber(o?.companies_total)} cadastrada(s)</span>} />
        )}
        <StatCard label="Clientes ativos" icon={<Users />} loading={loading} value={formatNumber(o?.customers_active)}
          hint={<span>{formatNumber(o?.customers_total)} no total</span>} />
        <StatCard label="Novos clientes" icon={<FileText />} loading={loading} value={formatNumber(o?.customers_new)}
          delta={relDelta(o?.customers_new, o?.customers_new_previous)} hint="vs. período anterior" />
        <StatCard label="Cancelamentos" icon={<UserMinus />} loading={loading} value={formatNumber(o?.cancellations)} hint="Assinaturas canceladas no período" />
        {!fin && (
          <StatCard label="Assinaturas ativas" icon={<CircleDollarSign />} loading={loading} value={formatNumber(o?.subscriptions_active)} />
        )}
      </section>

      {fin && (
        <Card>
          <CardHeader>
            <CardTitle>Posição da carteira</CardTitle>
            <CardDescription>Recebido no período selecionado e saldo atualmente em aberto</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? <Skeleton className="h-16" /> : (
              <PortfolioBar received={toNumber(o?.received_period)} pending={toNumber(o?.pending_amount)} overdue={toNumber(o?.overdue_amount)} />
            )}
          </CardContent>
        </Card>
      )}

      {fin && (
        <div className="grid gap-4 lg:grid-cols-2">
          <BilledReceivedChart data={monthly} loading={series.isLoading} />
          <MrrChart data={monthly} loading={series.isLoading} />
        </div>
      )}

      {fin && consolidated && (
        <div className="grid gap-4 lg:grid-cols-2">
          <RevenueByCompanyChart rows={rows} loading={series.isLoading} />
          <CompanyComparisonChart rows={rows} loading={series.isLoading} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <NewCustomersChart data={monthly} loading={series.isLoading} />
        {fin && <OverdueChart data={monthly} loading={series.isLoading} />}
      </div>

      {isCeo && consolidated && <CompanyCards loading={cards.isLoading} data={cards.data ?? []} />}
    </div>
  )
}

type CardRow = NonNullable<ReturnType<typeof useCompanyCards>['data']>[number]

function CompanyCards({ loading, data }: { loading: boolean; data: CardRow[] }) {
  return (
    <section aria-labelledby="company-cards-title" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 id="company-cards-title" className="text-base font-semibold tracking-tight">Empresas do ecossistema</h2>
        <Link to="/empresas" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
          Gerenciar empresas <ArrowRight className="size-3.5" />
        </Link>
      </div>
      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-44" />)}</div>
      ) : data.length === 0 ? (
        <EmptyState icon={<Building2 />} title="Nenhuma empresa cadastrada" description="Cadastre a primeira empresa para começar a acompanhar os indicadores."
          action={<Link to="/empresas" className="text-sm text-primary hover:underline">Ir para Empresas</Link>} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((c) => {
            const delta = relDelta(c.received_month, c.received_previous_month)
            return (
              <Link key={c.company_id} to={`/empresas/${c.company_id}`} className="group rounded-xl focus-visible:outline-2">
                <Card className="h-full transition group-hover:border-primary/40 group-hover:shadow-md">
                  <CardHeader className="flex-row items-center gap-3 space-y-0">
                    <CompanyAvatar name={c.name} logoPath={c.logo_path} className="size-10" />
                    <div className="min-w-0 flex-1">
                      <CardTitle className="truncate">{c.name}</CardTitle>
                      <p className="text-xs text-muted-foreground">{formatNumber(c.customers)} clientes · {formatNumber(c.active_subscriptions)} assinaturas</p>
                    </div>
                    <StatusBadge map={COMPANY_STATUS} status={c.status} />
                  </CardHeader>
                  <CardContent>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                      <div>
                        <dt className="text-xs text-muted-foreground">MRR</dt>
                        <dd className="font-semibold tabular">{formatCurrency(c.mrr)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Recebido no mês</dt>
                        <dd className="font-semibold tabular">
                          {formatCurrency(c.received_month)}
                          {delta !== null && (
                            <span className={delta >= 0 ? 'ml-1.5 text-xs text-success' : 'ml-1.5 text-xs text-destructive'}>
                              {delta >= 0 ? '+' : '−'}{formatPercent(Math.abs(delta))}
                            </span>
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">A vencer</dt>
                        <dd className="tabular">{formatCurrency(c.pending)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Vencido</dt>
                        <dd className={toNumber(c.overdue) > 0 ? 'font-medium text-destructive tabular' : 'tabular'}>{formatCurrency(c.overdue)}</dd>
                      </div>
                    </dl>
                  </CardContent>
                </Card>
              </Link>
            )
          })}
        </div>
      )}
    </section>
  )
}
