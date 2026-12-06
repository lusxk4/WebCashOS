import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ban, Eye, MoreHorizontal, Pause, Pencil, Play, Plus, Repeat } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { DataTable, FilterSelect, SearchInput, TableToolbar, useTableState, type Column } from '@/components/shared/data-table'
import { ExportMenu } from '@/components/shared/export-menu'
import { PageHeader } from '@/components/shared/page-header'
import { EmptyState } from '@/components/shared/states'
import { StatusBadge, SUBSCRIPTION_STATUS, statusOptions } from '@/components/shared/status-badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { frequencyLabel, type BillingInterval } from '@/lib/billing'
import { formatCurrency, formatDate } from '@/lib/format'
import { useSubscriptions, type SubscriptionRow } from './api'
import { EditSubscriptionDialog, SubscriptionActionDialog, SubscriptionFormDialog } from './subscription-dialogs'

export function SubscriptionsPage() {
  const { currentCompany } = useCompanyScope()
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Assinaturas"
        description={currentCompany ? `Contratos recorrentes de ${currentCompany.name}.` : 'Contratos recorrentes das empresas às quais você tem acesso.'}
      />
      <SubscriptionsTable />
    </div>
  )
}

export function SubscriptionsTable({ customerId, defaultCompanyId, allowCreate = true }: { customerId?: string; defaultCompanyId?: string; allowCreate?: boolean }) {
  const navigate = useNavigate()
  const { context, can } = useAuth()
  const scope = useCompanyScope()
  const companyId = defaultCompanyId ?? scope.companyId
  const table = useTableState({ column: 'created_at', ascending: false }, customerId ? 10 : 20)
  const [status, setStatus] = useState('')
  const query = useSubscriptions({ companyId, customerId, search: table.debouncedSearch, status, sort: table.sort, range: table.range })
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<SubscriptionRow | null>(null)
  const [acting, setActing] = useState<{ sub: SubscriptionRow; action: 'pause' | 'resume' | 'cancel' } | null>(null)
  const canCreate = allowCreate && (companyId ? can('subscriptions.create', companyId) : can('subscriptions.create'))
  const showCompany = !companyId && !customerId && (context?.is_ceo || (context?.companies.length ?? 0) > 1)

  const columns: Column<SubscriptionRow>[] = [
    ...(customerId ? [] : [{
      key: 'customer', header: 'Cliente', sortKey: 'customer_name',
      cell: (s: SubscriptionRow) => (
        <div className="min-w-0 max-w-[9rem] sm:max-w-xs">
          <p className="truncate font-medium">{s.customer_name ?? '—'}</p>
          {showCompany && <p className="truncate text-xs text-muted-foreground">{s.company_name}</p>}
        </div>
      ),
    }]),
    {
      key: 'plan', header: 'Plano',
      cell: (s) => (
        <div className="min-w-0 max-w-[8rem] sm:max-w-xs">
          <p className="truncate">{s.description ?? ([s.product_name, s.plan_name].filter(Boolean).join(' — ') || 'Personalizada')}</p>
          <p className="truncate text-xs text-muted-foreground">{frequencyLabel(s.billing_interval as BillingInterval, s.interval_count ?? 1)}</p>
        </div>
      ),
    },
    {
      key: 'amount', header: 'Valor', sortKey: 'amount', headClassName: 'text-right', className: 'text-right',
      cell: (s) => (
        <div className="tabular">
          <p>{formatCurrency(s.amount)}</p>
          {s.billing_interval !== 'month' || s.interval_count !== 1 ? <p className="text-xs text-muted-foreground">≈ {formatCurrency(s.monthly_amount)}/mês</p> : null}
        </div>
      ),
    },
    { key: 'next', header: 'Próxima cobrança', sortKey: 'next_billing_date', headClassName: 'hidden sm:table-cell', className: 'hidden sm:table-cell tabular', cell: (s) => s.next_billing_date ? formatDate(s.next_billing_date) : '—' },
    { key: 'status', header: 'Status', sortKey: 'status', cell: (s) => <StatusBadge map={SUBSCRIPTION_STATUS} status={s.status} /> },
    { key: 'start', header: 'Início', sortKey: 'start_date', headClassName: 'hidden lg:table-cell', className: 'hidden lg:table-cell tabular', cell: (s) => formatDate(s.start_date) },
    {
      key: 'actions', header: <span className="sr-only">Ações</span>, className: 'w-10 text-right',
      cell: (s) => {
        const canEdit = can('subscriptions.edit', s.company_id!)
        const canCancel = can('subscriptions.delete', s.company_id!)
        const live = s.status !== 'canceled'
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Ações da assinatura de ${s.customer_name ?? 'cliente'}`} onClick={(e) => e.stopPropagation()}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
              {!customerId && <DropdownMenuItem onSelect={() => navigate(`/clientes/${s.customer_id}`)}><Eye /> Ver cliente</DropdownMenuItem>}
              {canEdit && live && <DropdownMenuItem onSelect={() => setEditing(s)}><Pencil /> Editar</DropdownMenuItem>}
              {canEdit && ['active', 'past_due', 'trialing'].includes(s.status ?? '') && <DropdownMenuItem onSelect={() => setActing({ sub: s, action: 'pause' })}><Pause /> Pausar</DropdownMenuItem>}
              {canEdit && s.status === 'paused' && <DropdownMenuItem onSelect={() => setActing({ sub: s, action: 'resume' })}><Play /> Retomar</DropdownMenuItem>}
              {canCancel && live && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive" onSelect={() => setActing({ sub: s, action: 'cancel' })}><Ban /> Cancelar</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  const filtered = !!(table.debouncedSearch || status)
  return (
    <>
      <Card className="overflow-hidden">
        <TableToolbar>
          {!customerId && <SearchInput value={table.search} onChange={table.setSearch} placeholder="Buscar por cliente ou plano" className="sm:w-72" />}
          <FilterSelect value={status} onChange={(v) => { setStatus(v); table.setPage(0) }} options={statusOptions(SUBSCRIPTION_STATUS)} placeholder="Status" />
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            {!customerId && <ExportMenu permission="subscriptions.export" params={{ report: 'list_subscriptions', companyId, filters: { status, search: table.debouncedSearch } }} />}
            {canCreate && <Button onClick={() => setCreating(true)}><Plus /> Nova assinatura</Button>}
          </div>
        </TableToolbar>
        <DataTable
          columns={columns}
          rows={query.data?.rows}
          isLoading={query.isLoading}
          error={query.error}
          onRetry={() => query.refetch()}
          sort={table.sort}
          onSort={table.toggleSort}
          rowKey={(s) => s.id!}
          onRowClick={customerId ? undefined : (s) => navigate(`/clientes/${s.customer_id}`)}
          total={query.data?.total}
          page={table.page}
          pageSize={table.pageSize}
          onPageChange={table.setPage}
          empty={filtered
            ? <EmptyState title="Nenhuma assinatura encontrada" description="Ajuste a busca ou os filtros." />
            : <EmptyState icon={<Repeat />} title="Nenhuma assinatura" description="Crie uma assinatura para cobrar o cliente automaticamente a cada ciclo."
                action={canCreate ? <Button onClick={() => setCreating(true)}><Plus /> Nova assinatura</Button> : undefined} />}
        />
      </Card>
      <SubscriptionFormDialog open={creating} onOpenChange={setCreating} defaultCompanyId={companyId} defaultCustomerId={customerId} />
      <EditSubscriptionDialog subscription={editing} onClose={() => setEditing(null)} />
      <SubscriptionActionDialog state={acting} onClose={() => setActing(null)} />
    </>
  )
}
