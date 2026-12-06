import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Archive, ArchiveRestore, Eye, Link2, MoreHorizontal, Pencil, Plus, UserSquare2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { PageHeader } from '@/components/shared/page-header'
import { ExportMenu } from '@/components/shared/export-menu'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { DataTable, FilterSelect, SearchInput, TableToolbar, useTableState, type Column } from '@/components/shared/data-table'
import { EmptyState } from '@/components/shared/states'
import { CUSTOMER_STATUS, StatusBadge, statusOptions } from '@/components/shared/status-badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { formatDate, formatDocument, formatPhone } from '@/lib/format'
import { ProductsPanel } from '@/modules/products/products-panel'
import { CreateSystemAccountDialog } from '@/modules/systems/account-dialogs'
import { ACCOUNT_STATUS, useConnectedSystems, useExternalAccountsFor } from '@/modules/systems/api'
import { Badge } from '@/components/ui/badge'
import { CustomerFormDialog, useCompanyProducts } from './customer-form-dialog'
import { useCustomerArchive, useCustomers, type Customer, type CustomerRow } from './api'

export function CustomersPage() {
  const { can } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const canProducts = companyId ? can('products.view', companyId) : can('products.view')
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Clientes"
        description={currentCompany ? `Carteira de clientes de ${currentCompany.name}.` : 'Carteira de clientes das empresas às quais você tem acesso.'}
      />
      <Tabs defaultValue="customers">
        {canProducts && (
          <TabsList className="mb-4">
            <TabsTrigger value="customers">Clientes</TabsTrigger>
            <TabsTrigger value="products">Produtos e planos</TabsTrigger>
          </TabsList>
        )}
        <TabsContent value="customers"><CustomersTable /></TabsContent>
        {canProducts && <TabsContent value="products"><ProductsPanel companyId={companyId} /></TabsContent>}
      </Tabs>
    </div>
  )
}

function CustomersTable() {
  const navigate = useNavigate()
  const { context, can } = useAuth()
  const { companyId } = useCompanyScope()
  const table = useTableState({ column: 'created_at', ascending: false })
  const [status, setStatus] = useState('')
  const [productId, setProductId] = useState('')
  const [archived, setArchived] = useState(false)
  const query = useCustomers({ companyId, search: table.debouncedSearch, status, productId, archived, sort: table.sort, range: table.range })
  const products = useCompanyProducts(companyId)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [archiving, setArchiving] = useState<CustomerRow | null>(null)
  const archive = useCustomerArchive()
  const [accountOpen, setAccountOpen] = useState(false)
  const systems = useConnectedSystems(companyId)
  const hasSystems = (systems.data ?? []).some((sys) => sys.status !== 'disabled' && can('customers.create', sys.company_id))
  const accounts = useExternalAccountsFor((query.data?.rows ?? []).map((r) => r.id!).filter(Boolean))
  const systemName = (id: string) => systems.data?.find((sys) => sys.id === id)?.name ?? 'Sistema'
  const canCreate = companyId ? can('customers.create', companyId) : can('customers.create')
  const showCompany = !companyId && (context?.is_ceo || (context?.companies.length ?? 0) > 1)

  const openEdit = async (row: CustomerRow) => {
    const { data, error } = await supabase.from('customers').select('*').eq('id', row.id!).single()
    if (error) return toast.error(getErrorMessage(error))
    setEditing(data)
    setFormOpen(true)
  }

  const columns: Column<CustomerRow>[] = [
    {
      key: 'name', header: 'Cliente', sortKey: 'full_name',
      cell: (c) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{c.full_name}</p>
          <p className="truncate text-xs text-muted-foreground">{[c.email, c.phone ? formatPhone(c.phone) : null].filter(Boolean).join(' · ') || '—'}</p>
        </div>
      ),
    },
    ...(showCompany ? [{ key: 'company', header: 'Empresa', sortKey: 'company_name', cell: (c: CustomerRow) => c.company_name, headClassName: 'hidden md:table-cell', className: 'hidden md:table-cell' }] : []),
    { key: 'document', header: 'CPF/CNPJ', cell: (c) => <span className="tabular">{c.document ? formatDocument(c.document) : '—'}</span>, headClassName: 'hidden lg:table-cell', className: 'hidden lg:table-cell' },
    { key: 'status', header: 'Status', sortKey: 'status', cell: (c) => <StatusBadge map={CUSTOMER_STATUS} status={c.status} /> },
    ...((systems.data?.length ?? 0) > 0 ? [{
      key: 'system', header: 'Conta no sistema', headClassName: 'hidden md:table-cell', className: 'hidden md:table-cell',
      cell: (c: CustomerRow) => {
        const a = accounts.data?.get(c.id!)
        if (!a) return <span className="text-muted-foreground">—</span>
        const st = ACCOUNT_STATUS[a.status] ?? { label: a.status, variant: 'outline' as const }
        return (
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs"><Link2 className="size-3 text-muted-foreground" />{systemName(a.system_id)} <Badge variant={st.variant}>{st.label}</Badge></p>
            <p className="truncate text-xs text-muted-foreground">{[a.plan_name ?? a.plan_code, a.courtesy ? 'cortesia' : null, a.next_due_date ? `vence ${formatDate(a.next_due_date)}` : null].filter(Boolean).join(' · ')}</p>
          </div>
        )
      },
    }] : []),
    { key: 'product', header: 'Produto', sortKey: 'product_name', cell: (c) => c.product_name ?? <span className="text-muted-foreground">—</span>, headClassName: 'hidden xl:table-cell', className: 'hidden xl:table-cell' },
    { key: 'owner', header: 'Responsável', sortKey: 'sales_owner_name', cell: (c) => c.sales_owner_name ?? <span className="text-muted-foreground">—</span>, headClassName: 'hidden xl:table-cell', className: 'hidden xl:table-cell' },
    { key: 'created', header: 'Cadastro', sortKey: 'created_at', cell: (c) => <span className="tabular">{formatDate(c.created_at)}</span>, headClassName: 'hidden sm:table-cell', className: 'hidden sm:table-cell' },
    {
      key: 'actions', header: <span className="sr-only">Ações</span>, className: 'w-10 text-right',
      cell: (c) => {
        const canEdit = can('customers.edit', c.company_id) && !c.anonymized_at
        const canArchive = can('customers.delete', c.company_id) && !c.anonymized_at
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Ações para ${c.full_name}`}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => navigate(`/clientes/${c.id}`)}><Eye /> Abrir</DropdownMenuItem>
              {canEdit && !c.deleted_at && <DropdownMenuItem onSelect={() => openEdit(c)}><Pencil /> Editar</DropdownMenuItem>}
              {canArchive && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setArchiving(c)}>{c.deleted_at ? <><ArchiveRestore /> Restaurar</> : <><Archive /> Arquivar</>}</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  const filtered = !!(table.debouncedSearch || status || productId)
  return (
    <>
      <Card className="overflow-hidden">
        <TableToolbar>
          <SearchInput value={table.search} onChange={table.setSearch} placeholder="Buscar por nome, e-mail, telefone ou documento" className="sm:w-80" />
          <FilterSelect value={status} onChange={(v) => { setStatus(v); table.setPage(0) }} options={statusOptions(CUSTOMER_STATUS)} placeholder="Status" />
          {companyId && (products.data?.length ?? 0) > 0 && (
            <FilterSelect value={productId} onChange={(v) => { setProductId(v); table.setPage(0) }} options={(products.data ?? []).map((p) => ({ value: p.id, label: p.name }))} placeholder="Produto" />
          )}
          <div className="flex items-center gap-2 sm:ml-2">
            <Switch id="archived" checked={archived} onCheckedChange={(v) => { setArchived(v); table.setPage(0) }} />
            <Label htmlFor="archived" className="text-sm font-normal text-muted-foreground">Arquivados</Label>
          </div>
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            {!archived && <ExportMenu permission="customers.export" params={{ report: 'list_customers', companyId, filters: { status, search: table.debouncedSearch } }} />}
            {hasSystems && <Button variant="outline" onClick={() => setAccountOpen(true)}><Link2 /> Nova conta em sistema</Button>}
            {canCreate && <Button onClick={() => { setEditing(null); setFormOpen(true) }}><Plus /> Novo cliente</Button>}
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
          rowKey={(c) => c.id!}
          onRowClick={(c) => navigate(`/clientes/${c.id}`)}
          total={query.data?.total}
          page={table.page}
          pageSize={table.pageSize}
          onPageChange={table.setPage}
          empty={filtered || archived
            ? <EmptyState title="Nenhum cliente encontrado" description={archived ? 'Não há clientes arquivados com esses filtros.' : 'Ajuste a busca ou os filtros.'} />
            : <EmptyState icon={<UserSquare2 />} title="Nenhum cliente cadastrado" description="Cadastre o primeiro cliente ou lead."
                action={canCreate ? <Button onClick={() => { setEditing(null); setFormOpen(true) }}><Plus /> Novo cliente</Button> : undefined} />}
        />
      </Card>

      <CreateSystemAccountDialog open={accountOpen} onOpenChange={setAccountOpen} companyId={companyId} />
      <CustomerFormDialog open={formOpen} onOpenChange={setFormOpen} customer={editing} defaultCompanyId={companyId}
        onSaved={(id) => { if (!editing) navigate(`/clientes/${id}`) }} />
      <ConfirmDialog
        open={!!archiving}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={archiving?.deleted_at ? `Restaurar ${archiving?.full_name}?` : `Arquivar ${archiving?.full_name}?`}
        description={archiving?.deleted_at
          ? 'O cliente volta para a carteira ativa.'
          : 'O cliente sai da carteira ativa. Faturas, pagamentos e histórico são preservados. Assinaturas ativas precisam ser canceladas antes.'}
        confirmLabel={archiving?.deleted_at ? 'Restaurar' : 'Arquivar'}
        onConfirm={async () => {
          if (!archiving?.id) return
          try {
            await archive.mutateAsync({ id: archiving.id, restore: !!archiving.deleted_at })
            toast.success(archiving.deleted_at ? 'Cliente restaurado' : 'Cliente arquivado')
          } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
    </>
  )
}
