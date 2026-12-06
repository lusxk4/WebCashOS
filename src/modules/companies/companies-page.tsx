import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, Eye, MoreHorizontal, Pencil, Plus, Power, PowerOff, RotateCcw, Trash2, XOctagon } from 'lucide-react'
import { toast } from 'sonner'
import { useStepUp } from '@/app/step-up'
import { PageHeader } from '@/components/shared/page-header'
import { CompanyAvatar } from '@/components/shared/company-avatar'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { DataTable, FilterSelect, SearchInput, TableToolbar, useTableState, type Column } from '@/components/shared/data-table'
import { EmptyState } from '@/components/shared/states'
import { StatusBadge, COMPANY_STATUS } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { getErrorMessage } from '@/lib/errors'
import { formatDate, formatDocument } from '@/lib/format'
import { CompanyFormDialog } from './company-form-dialog'
import { DeleteCompanyDialog } from './delete-company-dialog'
import { useCompanies, useCompanyLifecycle, useSetCompanyStatus, type Company, type CompanyStatusFilter } from './api'

const STATUS_FILTERS = [
  { value: 'active', label: 'Ativas' },
  { value: 'inactive', label: 'Inativas' },
  { value: 'deleted', label: 'Em recuperação' },
  { value: 'purged', label: 'Excluídas definitivamente' },
]

export function CompaniesPage() {
  const navigate = useNavigate()
  const table = useTableState({ column: 'name', ascending: true })
  const [status, setStatus] = useState<CompanyStatusFilter>('')
  const query = useCompanies({ search: table.debouncedSearch, status, sort: table.sort, range: table.range })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Company | null>(null)
  const [deleting, setDeleting] = useState<{ company: Company; mode: 'delete' | 'purge' } | null>(null)
  const [toggling, setToggling] = useState<Company | null>(null)
  const [restoring, setRestoring] = useState<Company | null>(null)
  const setCompanyStatus = useSetCompanyStatus()
  const lifecycle = useCompanyLifecycle()
  const { runCritical } = useStepUp()

  const columns: Column<Company>[] = [
    {
      key: 'name', header: 'Empresa', sortKey: 'name',
      cell: (c) => (
        <div className="flex min-w-0 items-center gap-3">
          <CompanyAvatar name={c.name} logoPath={c.logo_path} className="size-8" />
          <div className="min-w-0">
            <p className="truncate font-medium">{c.name}</p>
            <p className="truncate font-mono text-[11px] text-muted-foreground">{c.slug}</p>
          </div>
        </div>
      ),
    },
    { key: 'segment', header: 'Segmento', sortKey: 'segment', cell: (c) => c.segment ?? <span className="text-muted-foreground">—</span>, headClassName: 'hidden md:table-cell', className: 'hidden md:table-cell' },
    { key: 'cnpj', header: 'CNPJ', cell: (c) => <span className="tabular">{c.cnpj ? formatDocument(c.cnpj) : '—'}</span>, headClassName: 'hidden lg:table-cell', className: 'hidden lg:table-cell' },
    {
      key: 'status', header: 'Status', sortKey: 'status',
      cell: (c) => c.deleted_at && c.status !== 'purged'
        ? <Badge variant="destructive" dot>Excluída · recuperável até {formatDate(c.purge_after)}</Badge>
        : <StatusBadge map={COMPANY_STATUS} status={c.status} />,
    },
    { key: 'created_at', header: 'Cadastro', sortKey: 'created_at', cell: (c) => <span className="tabular">{formatDate(c.created_at)}</span>, headClassName: 'hidden sm:table-cell', className: 'hidden sm:table-cell' },
    {
      key: 'actions', header: <span className="sr-only">Ações</span>, className: 'w-10 text-right',
      cell: (c) => {
        const deleted = !!c.deleted_at
        const purged = c.status === 'purged'
        const canPurge = deleted && !purged && !!c.purge_after && new Date(c.purge_after) <= new Date()
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Ações para ${c.name}`}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={() => navigate(`/empresas/${c.id}`)}><Eye /> Abrir</DropdownMenuItem>
              {!deleted && !purged && (
                <>
                  <DropdownMenuItem onSelect={() => { setEditing(c); setFormOpen(true) }}><Pencil /> Editar</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setToggling(c)}>
                    {c.status === 'active' ? <><PowerOff /> Desativar</> : <><Power /> Ativar</>}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setDeleting({ company: c, mode: 'delete' })}><Trash2 /> Excluir</DropdownMenuItem>
                </>
              )}
              {deleted && !purged && (
                <>
                  <DropdownMenuItem onSelect={() => setRestoring(c)}><RotateCcw /> Restaurar</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={!canPurge} onSelect={() => setDeleting({ company: c, mode: 'purge' })}>
                    <XOctagon /> {canPurge ? 'Excluir definitivamente' : `Definitiva após ${formatDate(c.purge_after)}`}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  const isFiltered = !!table.debouncedSearch || !!status

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Empresas"
        description="Empresas do ecossistema WebCash. Cada empresa é um ambiente isolado de dados."
        actions={<Button onClick={() => { setEditing(null); setFormOpen(true) }}><Plus /> Nova empresa</Button>}
      />
      <Card className="overflow-hidden">
        <TableToolbar>
          <SearchInput value={table.search} onChange={table.setSearch} placeholder="Buscar por nome, slug, segmento ou CNPJ" className="sm:w-80" />
          <FilterSelect value={status} onChange={(v) => { setStatus(v as CompanyStatusFilter); table.setPage(0) }} options={STATUS_FILTERS} placeholder="Status" allLabel="Todas (exceto excluídas)" className="sm:w-56" />
        </TableToolbar>
        <DataTable
          columns={columns}
          rows={query.data?.rows}
          isLoading={query.isLoading}
          error={query.error}
          onRetry={() => query.refetch()}
          sort={table.sort}
          onSort={table.toggleSort}
          rowKey={(c) => c.id}
          onRowClick={(c) => navigate(`/empresas/${c.id}`)}
          total={query.data?.total}
          page={table.page}
          pageSize={table.pageSize}
          onPageChange={table.setPage}
          empty={isFiltered
            ? <EmptyState title="Nenhuma empresa encontrada" description="Ajuste a busca ou o filtro de status." />
            : <EmptyState icon={<Building2 />} title="Nenhuma empresa cadastrada" description="Cadastre a primeira empresa do ecossistema."
                action={<Button onClick={() => { setEditing(null); setFormOpen(true) }}><Plus /> Nova empresa</Button>} />}
        />
      </Card>

      <CompanyFormDialog open={formOpen} onOpenChange={setFormOpen} company={editing}
        onSaved={(id) => { if (!editing) navigate(`/empresas/${id}`) }} />
      <DeleteCompanyDialog company={deleting?.company ?? null} mode={deleting?.mode ?? 'delete'} onOpenChange={(o) => !o && setDeleting(null)} />
      <ConfirmDialog
        open={!!toggling}
        onOpenChange={(o) => !o && setToggling(null)}
        title={toggling?.status === 'active' ? `Desativar ${toggling?.name}?` : `Ativar ${toggling?.name}?`}
        description={toggling?.status === 'active'
          ? 'A empresa deixa de aparecer como ativa nos indicadores. Os dados e acessos são mantidos.'
          : 'A empresa volta a ser considerada ativa nos indicadores.'}
        confirmLabel={toggling?.status === 'active' ? 'Desativar' : 'Ativar'}
        onConfirm={async () => {
          if (!toggling) return
          try {
            await setCompanyStatus.mutateAsync({ id: toggling.id, status: toggling.status === 'active' ? 'inactive' : 'active' })
            toast.success(toggling.status === 'active' ? 'Empresa desativada' : 'Empresa ativada')
          } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
      <ConfirmDialog
        open={!!restoring}
        onOpenChange={(o) => !o && setRestoring(null)}
        title={`Restaurar ${restoring?.name}?`}
        description="A empresa volta como inativa, com todos os dados preservados. Ative-a quando quiser retomar a operação."
        confirmLabel="Restaurar"
        onConfirm={async () => {
          if (!restoring) return
          try {
            const res = await runCritical(() => lifecycle.restore(restoring.id))
            if (res.ok) { toast.success('Empresa restaurada'); lifecycle.invalidate() }
            else toast.error(res.message ?? 'Não foi possível restaurar.')
          } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
    </div>
  )
}
