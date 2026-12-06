import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FileBarChart, Info } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { ExportMenu } from '@/components/shared/export-menu'
import { PageHeader } from '@/components/shared/page-header'
import { defaultPeriod, PeriodFilter, type PeriodValue } from '@/components/shared/period-filter'
import { StatCard } from '@/components/shared/stat-card'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { presetRange } from '@/lib/dates'
import { formatDate, formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { formatReportCell, metricDelta, REPORTS, useReport, type ReportDef } from './api'
import { ReportChart } from './report-chart'
import { ReportTable } from './report-table'

const INVERTED = new Set(['overdue', 'churned_mrr', 'churn_rate', 'canceled', 'delinquent', 'total', 'b1', 'b7', 'b30'])

export function ReportsPage() {
  const { context, can } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const [params, setParams] = useSearchParams()
  const [period, setPeriod] = useState<PeriodValue>(defaultPeriod('month'))

  // Relatórios disponíveis: o usuário precisa de todas as permissões do relatório no escopo.
  const available = useMemo(() => REPORTS.filter((r) => {
    if (context?.is_ceo) return true
    if (companyId) return r.perms.every((p) => can(p, companyId))
    return (context?.companies ?? []).some((c) => r.perms.every((p) => c.permissions.includes(p)))
  }), [context, can, companyId])

  const selected: ReportDef | undefined = available.find((r) => r.key === params.get('r')) ?? available[0]
  const select = (key: string) => {
    const def = REPORTS.find((r) => r.key === key)
    if (def?.preferredPeriod === '12m' && ['today', '7d', '30d', 'month', 'prev_month'].includes(period.preset)) {
      setPeriod({ preset: '12m', range: presetRange('12m') })
    }
    setParams((p) => { p.set('r', key); return p }, { replace: true })
  }
  useEffect(() => {
    if (selected?.preferredPeriod === '12m' && period.preset === 'month') setPeriod({ preset: '12m', range: presetRange('12m') })
    // somente na primeira abertura do relatório
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const query = useReport({ report: selected?.key ?? '', from: period.range.from, to: period.range.to, companyId, enabled: !!selected })
  const data = query.data && query.data.key === selected?.key ? query.data : undefined
  const periodApplies = data?.period_applies !== false

  if (!available.length) {
    return (
      <div className="animate-fade-in">
        <PageHeader title="Relatórios" />
        <Card><EmptyState icon={<FileBarChart />} title="Nenhum relatório disponível" description="Seu perfil não tem acesso aos dados necessários para os relatórios neste escopo." /></Card>
      </div>
    )
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Relatórios"
        description={currentCompany ? `Dados de ${currentCompany.name}.` : 'Consolidado das empresas às quais você tem acesso.'}
        actions={selected && (
          <ExportMenu permission="reports.export"
            params={{ report: selected.key, from: period.range.from, to: period.range.to, companyId }} />
        )}
      />

      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Seletor: lista no desktop, select no celular */}
        <div className="hidden flex-wrap gap-1.5 lg:flex" role="tablist" aria-label="Relatório">
          {available.map((r) => {
            const Icon = r.icon
            const active = r.key === selected?.key
            return (
              <button key={r.key} type="button" role="tab" aria-selected={active} onClick={() => select(r.key)}
                className={cn('inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium transition-colors',
                  active ? 'border-primary/40 bg-primary/10 text-foreground' : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground')}>
                <Icon className="size-3.5" /> {r.label}
              </button>
            )
          })}
        </div>
        <Select value={selected?.key} onValueChange={select}>
          <SelectTrigger className="w-full lg:hidden" aria-label="Relatório"><SelectValue /></SelectTrigger>
          <SelectContent>{available.map((r) => <SelectItem key={r.key} value={r.key}>{r.label} — {r.description}</SelectItem>)}</SelectContent>
        </Select>
        <div className={cn(!periodApplies && 'pointer-events-none opacity-50')} aria-disabled={!periodApplies}>
          <PeriodFilter value={period} onChange={setPeriod} />
        </div>
      </div>

      {query.error ? (
        <Card><ErrorState error={query.error} onRetry={() => query.refetch()} /></Card>
      ) : !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <StatCard key={i} label="…" value="" loading />)}</div>
          <Card><TableSkeleton cols={5} /></Card>
        </div>
      ) : (
        <div className={cn('space-y-5 transition-opacity', query.isFetching && 'opacity-70')}>
          <div className={cn('grid grid-cols-2 gap-3', data.summary.length >= 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
            {data.summary.map((m, i) => (
              <StatCard key={m.key} label={m.label} value={formatReportCell(m.value, m.format)}
                delta={metricDelta(m)} deltaInverted={INVERTED.has(m.key)}
                hint={m.previous !== null && m.previous !== undefined ? `Anterior: ${formatReportCell(m.previous, m.format)}` : undefined}
                className={cn(data.summary.length % 2 === 1 && i === data.summary.length - 1 && 'col-span-2 lg:col-span-1')} />
            ))}
          </div>

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Info className="mt-px size-3.5 shrink-0" />
            <span>
              {data.description}{' '}
              {periodApplies && data.period && data.previous
                ? `Comparação com ${formatDate(data.previous.from)} a ${formatDate(data.previous.to)}.`
                : `Posição em ${formatDateTime(data.generated_at)}.`}
            </span>
          </p>

          <ReportChart report={data} />

          <Card className="overflow-hidden">
            <CardHeader className="border-b">
              <CardTitle>{data.title}</CardTitle>
              <CardDescription>
                {periodApplies && data.period ? `${formatDate(data.period.from)} a ${formatDate(data.period.to)} · ` : ''}
                {data.scope.companies.length === 1 ? data.scope.companies[0] : `${data.scope.companies.length} empresas`}
              </CardDescription>
            </CardHeader>
            <ReportTable key={`${data.key}-${data.generated_at}`} report={data} />
          </Card>
        </div>
      )}
    </div>
  )
}
