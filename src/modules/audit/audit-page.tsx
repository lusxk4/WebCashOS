import { useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ScrollText } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { AUDIT_ACTION_LABELS, AUDIT_FIELD_LABELS, AUDIT_TABLE_LABELS, auditSummary } from '@/components/shared/audit-labels'
import { DataTable, FilterSelect, SearchInput, TableToolbar, useTableState, type Column, escapeLike } from '@/components/shared/data-table'
import { ExportMenu } from '@/components/shared/export-menu'
import { PageHeader } from '@/components/shared/page-header'
import { defaultPeriod, PeriodFilter, type PeriodValue } from '@/components/shared/period-filter'
import { EmptyState } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { addDaysISO } from '@/lib/dates'
import { formatDateTime } from '@/lib/format'
import { supabase } from '@/lib/supabase'

interface AuditRow {
  id: number
  occurred_at: string
  actor_id: string | null
  actor_email: string | null
  actor_role: string | null
  company_id: string | null
  table_name: string
  record_id: string | null
  action: string
  changed_fields: string[] | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  metadata: Record<string, unknown> | null
  ip: string | null
  user_agent: string | null
}

const PAGE = 25
const SECURITY_ACTIONS = new Set(['access_denied', 'step_up_failed', 'refund_step_up_failed', 'critical_setting_changed', 'lgpd_anonymized'])

/** Converte o início/fim do dia em São Paulo para instantes ISO (BRT = UTC−3, sem horário de verão). */
function spDayStart(iso: string) { return `${iso}T00:00:00-03:00` }
function spDayEnd(iso: string) { return `${addDaysISO(iso, 1)}T00:00:00-03:00` }

export function AuditPage() {
  const { context } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const table = useTableState({ column: 'occurred_at', ascending: false }, PAGE)
  const [period, setPeriod] = useState<PeriodValue>(defaultPeriod('30d'))
  const [tableName, setTableName] = useState('')
  const [action, setAction] = useState('')
  const [selected, setSelected] = useState<AuditRow | null>(null)

  const companies = useQuery({
    queryKey: ['companies', 'names'],
    queryFn: async () => {
      const { data, error } = await supabase.from('companies').select('id, name')
      if (error) throw error
      return new Map(data.map((c) => [c.id, c.name]))
    },
    staleTime: 5 * 60_000,
  })

  const query = useQuery({
    queryKey: ['audit', 'list', companyId, period.range, tableName, action, table.debouncedSearch, table.page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = supabase.from('audit_logs').select('*', { count: 'exact' })
        .gte('occurred_at', spDayStart(period.range.from)).lt('occurred_at', spDayEnd(period.range.to))
        .order('occurred_at', { ascending: false }).order('id', { ascending: false })
        .range(table.range[0], table.range[1])
      if (companyId) q = q.eq('company_id', companyId)
      if (tableName) q = q.eq('table_name', tableName)
      if (action) q = q.eq('action', action)
      if (table.debouncedSearch) q = q.ilike('actor_email', `%${escapeLike(table.debouncedSearch)}%`)
      const { data, error, count } = await q
      if (error) throw error
      return { rows: data as unknown as AuditRow[], total: count ?? 0 }
    },
  })

  const showCompany = !companyId && (context?.is_ceo || (context?.companies.length ?? 0) > 1)
  const companyName = (id: string | null) => (id ? companies.data?.get(id) ?? '—' : 'Global')

  const columns: Column<AuditRow>[] = [
    { key: 'when', header: 'Data/hora', className: 'tabular whitespace-nowrap text-muted-foreground', cell: (r) => formatDateTime(r.occurred_at) },
    {
      key: 'event', header: 'Evento',
      cell: (r) => (
        <div className="min-w-0 max-w-[13rem] sm:max-w-md">
          <p className="truncate font-medium">{auditSummary(r)}</p>
          <p className="truncate text-xs text-muted-foreground sm:hidden">{r.actor_email ?? 'Sistema'}</p>
        </div>
      ),
    },
    { key: 'actor', header: 'Usuário', headClassName: 'hidden sm:table-cell', className: 'hidden sm:table-cell max-w-[14rem] truncate', cell: (r) => r.actor_email ?? <span className="text-muted-foreground">Sistema</span> },
    ...(showCompany ? [{ key: 'company', header: 'Empresa', headClassName: 'hidden lg:table-cell', className: 'hidden lg:table-cell max-w-[10rem] truncate', cell: (r: AuditRow) => companyName(r.company_id) }] : []),
    {
      key: 'type', header: 'Tipo', headClassName: 'hidden md:table-cell', className: 'hidden md:table-cell',
      cell: (r) => SECURITY_ACTIONS.has(r.action)
        ? <Badge variant="warning">Segurança</Badge>
        : ['INSERT', 'UPDATE', 'DELETE'].includes(r.action) ? <Badge variant="secondary">Dados</Badge> : <Badge variant="outline">Operação</Badge>,
    },
  ]

  const actionOptions = useMemo(() => Object.entries(AUDIT_ACTION_LABELS).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')), [])
  const tableOptions = useMemo(() => Object.entries(AUDIT_TABLE_LABELS).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')), [])
  const filtered = !!(tableName || action || table.debouncedSearch)

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Auditoria"
        description={`${currentCompany ? currentCompany.name : context?.is_ceo ? 'Todas as empresas e eventos globais' : 'Empresas às quais você tem acesso'} · registros imutáveis gerados pelo banco de dados.`}
        actions={<ExportMenu permission="audit.export" params={{
          report: 'list_audit', from: period.range.from, to: period.range.to, companyId,
          filters: { table: tableName, action, actor: table.debouncedSearch },
        }} />}
      />
      <Card className="overflow-hidden">
        <TableToolbar>
          <SearchInput value={table.search} onChange={table.setSearch} placeholder="Buscar por e-mail do usuário" className="sm:w-64" />
          <FilterSelect value={tableName} onChange={(v) => { setTableName(v); table.setPage(0) }} options={tableOptions} placeholder="Registro" allLabel="Todos os registros" />
          <FilterSelect value={action} onChange={(v) => { setAction(v); table.setPage(0) }} options={actionOptions} placeholder="Ação" allLabel="Todas as ações" />
          <div className="sm:ml-auto"><PeriodFilter value={period} onChange={(v) => { setPeriod(v); table.setPage(0) }} /></div>
        </TableToolbar>
        <DataTable
          columns={columns}
          rows={query.data?.rows}
          isLoading={query.isLoading}
          error={query.error}
          onRetry={() => query.refetch()}
          rowKey={(r) => String(r.id)}
          onRowClick={setSelected}
          total={query.data?.total}
          page={table.page}
          pageSize={PAGE}
          onPageChange={table.setPage}
          empty={filtered
            ? <EmptyState title="Nenhum registro encontrado" description="Ajuste os filtros ou o período." />
            : <EmptyState icon={<ScrollText />} title="Nenhum evento no período" description="As ações realizadas no sistema aparecem aqui automaticamente." />}
        />
      </Card>
      <AuditDetail row={selected} companyName={companyName} onClose={() => setSelected(null)} />
    </div>
  )
}

function display(v: unknown): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function AuditDetail({ row, companyName, onClose }: { row: AuditRow | null; companyName: (id: string | null) => string; onClose: () => void }) {
  const diff = useMemo(() => {
    if (!row) return []
    const ignore = new Set(['updated_at', 'created_at'])
    if (row.action === 'UPDATE') {
      const fields = (row.changed_fields ?? []).filter((f) => !ignore.has(f))
      return fields.map((f) => ({ field: f, before: row.old_data?.[f], after: row.new_data?.[f] }))
    }
    const data = row.action === 'DELETE' ? row.old_data : row.new_data
    return Object.entries(data ?? {}).filter(([k]) => !ignore.has(k)).map(([k, v]) => ({
      field: k, before: row.action === 'DELETE' ? v : undefined, after: row.action === 'DELETE' ? undefined : v,
    }))
  }, [row])
  const metadata = row?.metadata && Object.keys(row.metadata).length ? row.metadata : null

  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-[min(100vw,36rem)]">
        {row && (
          <>
            <SheetHeader>
              <SheetTitle>{auditSummary(row)}</SheetTitle>
              <SheetDescription className="tabular">{formatDateTime(row.occurred_at)} · registro #{row.id}</SheetDescription>
            </SheetHeader>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div><dt className="text-xs text-muted-foreground">Usuário</dt><dd className="break-all">{row.actor_email ?? 'Sistema'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Papel</dt><dd>{row.actor_role ?? '—'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Empresa</dt><dd>{companyName(row.company_id)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Registro</dt><dd>{AUDIT_TABLE_LABELS[row.table_name] ?? row.table_name}</dd></div>
              <div><dt className="text-xs text-muted-foreground">IP</dt><dd className="tabular">{row.ip ?? 'Não disponível'}</dd></div>
              <div className="col-span-2"><dt className="text-xs text-muted-foreground">Identificador</dt><dd className="break-all font-mono text-xs">{row.record_id ?? '—'}</dd></div>
              {row.user_agent && <div className="col-span-2"><dt className="text-xs text-muted-foreground">Navegador</dt><dd className="break-all text-xs">{row.user_agent}</dd></div>}
            </dl>
            {diff.length > 0 && (
              <div className="overflow-hidden rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Campo</TableHead>
                      {row.action !== 'INSERT' && <TableHead>Antes</TableHead>}
                      {row.action !== 'DELETE' && <TableHead>Depois</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {diff.map((d) => (
                      <TableRow key={d.field}>
                        <TableCell className="align-top text-muted-foreground">{AUDIT_FIELD_LABELS[d.field] ?? d.field}</TableCell>
                        {row.action !== 'INSERT' && <TableCell className="max-w-[12rem] whitespace-normal break-words align-top">{display(d.before)}</TableCell>}
                        {row.action !== 'DELETE' && <TableCell className="max-w-[12rem] whitespace-normal break-words align-top">{display(d.after)}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {metadata && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground">Detalhes</p>
                <pre className="max-h-64 overflow-auto rounded-lg border bg-muted/40 p-3 text-xs whitespace-pre-wrap break-words">{JSON.stringify(metadata, null, 2)}</pre>
              </div>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
