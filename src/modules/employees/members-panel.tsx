import { useState } from 'react'
import { Mail, MoreHorizontal, Pencil, Plus, ShieldOff, ShieldCheck, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useStepUp } from '@/app/step-up'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { DataTable, FilterSelect, SearchInput, TableToolbar, useTableState, type Column } from '@/components/shared/data-table'
import { EmptyState } from '@/components/shared/states'
import { MEMBER_STATUS, StatusBadge, statusOptions } from '@/components/shared/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { getErrorMessage } from '@/lib/errors'
import { formatDate, formatRelative, initials } from '@/lib/format'
import { inviteEmployee, useMembers, useRemoveMember, useSetMemberStatus, type Member } from './api'
import { EditMemberDialog, InviteMemberDialog } from './member-dialogs'

/** Tabela de funcionários. Com `companyId` fixo, mostra apenas aquela empresa (página da empresa). */
export function MembersPanel({ companyId, fixedCompany }: { companyId: string | null; fixedCompany?: boolean }) {
  const { context, can } = useAuth()
  const { runCritical } = useStepUp()
  const table = useTableState({ column: 'full_name', ascending: true })
  const [status, setStatus] = useState('')
  const query = useMembers({ companyId, search: table.debouncedSearch, status, sort: table.sort, range: table.range })
  const [inviteOpen, setInviteOpen] = useState(false)
  const [editing, setEditing] = useState<Member | null>(null)
  const [suspending, setSuspending] = useState<Member | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const setMemberStatus = useSetMemberStatus()
  const removal = useRemoveMember()
  const canInvite = companyId ? can('employees.create', companyId) : can('employees.create')
  const showCompany = !companyId && (context?.is_ceo || (context?.companies.length ?? 0) > 1)

  const resend = async (m: Member) => {
    try {
      const res = await inviteEmployee({
        company_id: m.company_id!, email: m.email!, role_id: m.role_id!, job_title: m.job_title, department_id: m.department_id, hired_on: m.hired_on,
      })
      removal.invalidate()
      toast.success('Convite reenviado', { description: res.email_sent ? `Novo link enviado para ${m.email}.` : 'Prazo do convite renovado por 7 dias.' })
    } catch (e) {
      toast.error(getErrorMessage(e, e instanceof Error ? e.message : undefined))
    }
  }

  const columns: Column<Member>[] = [
    {
      key: 'name', header: 'Funcionário', sortKey: 'full_name',
      cell: (m) => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-8"><AvatarFallback className="text-[11px]">{initials(m.full_name)}</AvatarFallback></Avatar>
          <div className="min-w-0">
            <p className="truncate font-medium">{m.full_name || m.email}</p>
            <p className="truncate text-xs text-muted-foreground">{m.email}</p>
          </div>
        </div>
      ),
    },
    ...(showCompany ? [{ key: 'company', header: 'Empresa', sortKey: 'company_name', cell: (m: Member) => m.company_name, headClassName: 'hidden md:table-cell', className: 'hidden md:table-cell' }] : []),
    {
      key: 'role', header: 'Role e cargo', sortKey: 'role_name',
      cell: (m) => (
        <div className="min-w-0">
          <p className="truncate">{m.role_name}</p>
          <p className="truncate text-xs text-muted-foreground">{[m.job_title, m.department_name].filter(Boolean).join(' · ') || '—'}</p>
        </div>
      ),
    },
    {
      key: 'status', header: 'Status', sortKey: 'status',
      cell: (m) => m.status === 'invited' && m.invite_expired
        ? <Badge variant="warning" dot>Convite expirado</Badge>
        : <StatusBadge map={MEMBER_STATUS} status={m.status} />,
    },
    {
      key: 'access', header: 'Último acesso', sortKey: 'last_access_at', headClassName: 'hidden lg:table-cell', className: 'hidden lg:table-cell text-muted-foreground',
      cell: (m) => m.last_access_at ? <span title={formatDate(m.last_access_at)}>{formatRelative(m.last_access_at)}</span> : m.status === 'invited' ? `Convidado em ${formatDate(m.invited_at)}` : '—',
    },
    {
      key: 'actions', header: <span className="sr-only">Ações</span>, className: 'w-10 text-right',
      cell: (m) => {
        const self = m.user_id === context?.user_id
        const canEdit = !self && can('employees.edit', m.company_id)
        const canDelete = !self && can('employees.delete', m.company_id)
        const canReinvite = !self && can('employees.create', m.company_id) && m.status === 'invited'
        if (!canEdit && !canDelete && !canReinvite) return null
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Ações para ${m.full_name}`}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {canEdit && <DropdownMenuItem onSelect={() => setEditing(m)}><Pencil /> Editar</DropdownMenuItem>}
              {canReinvite && <DropdownMenuItem onSelect={() => resend(m)}><Mail /> Reenviar convite</DropdownMenuItem>}
              {canEdit && m.status === 'active' && <DropdownMenuItem onSelect={() => setSuspending(m)}><ShieldOff /> Suspender acesso</DropdownMenuItem>}
              {canEdit && m.status === 'suspended' && <DropdownMenuItem onSelect={() => setSuspending(m)}><ShieldCheck /> Reativar acesso</DropdownMenuItem>}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(m)}><Trash2 /> Remover da empresa</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  return (
    <>
      <Card className="overflow-hidden">
        <TableToolbar>
          <SearchInput value={table.search} onChange={table.setSearch} placeholder="Buscar por nome, e-mail ou cargo" />
          <FilterSelect value={status} onChange={(v) => { setStatus(v); table.setPage(0) }} options={statusOptions(MEMBER_STATUS)} placeholder="Status" allLabel="Todos (exceto removidos)" className="sm:w-52" />
          {canInvite && (
            <Button className="sm:ml-auto" onClick={() => setInviteOpen(true)}><Plus /> Convidar funcionário</Button>
          )}
        </TableToolbar>
        <DataTable
          columns={columns}
          rows={query.data?.rows}
          isLoading={query.isLoading}
          error={query.error}
          onRetry={() => query.refetch()}
          sort={table.sort}
          onSort={table.toggleSort}
          rowKey={(m) => m.id!}
          total={query.data?.total}
          page={table.page}
          pageSize={table.pageSize}
          onPageChange={table.setPage}
          empty={table.debouncedSearch || status
            ? <EmptyState title="Nenhum funcionário encontrado" description="Ajuste a busca ou o filtro de status." />
            : <EmptyState icon={<Users />} title="Nenhum funcionário" description="Convide a equipe para começar a trabalhar na plataforma."
                action={canInvite ? <Button onClick={() => setInviteOpen(true)}><Plus /> Convidar funcionário</Button> : undefined} />}
        />
      </Card>

      <InviteMemberDialog open={inviteOpen} onOpenChange={setInviteOpen} defaultCompanyId={companyId} lockCompany={fixedCompany || (!!companyId && !context?.is_ceo)} />
      <EditMemberDialog member={editing} onOpenChange={(o) => !o && setEditing(null)} />
      <ConfirmDialog
        open={!!suspending}
        onOpenChange={(o) => !o && setSuspending(null)}
        title={suspending?.status === 'active' ? `Suspender ${suspending?.full_name}?` : `Reativar ${suspending?.full_name}?`}
        description={suspending?.status === 'active'
          ? 'O acesso à empresa é bloqueado imediatamente. O histórico é preservado e o acesso pode ser reativado.'
          : 'O funcionário volta a acessar a empresa com a role atual.'}
        confirmLabel={suspending?.status === 'active' ? 'Suspender' : 'Reativar'}
        destructive={suspending?.status === 'active'}
        onConfirm={async () => {
          if (!suspending?.id) return
          try {
            await setMemberStatus.mutateAsync({ id: suspending.id, status: suspending.status === 'active' ? 'suspended' : 'active' })
            toast.success(suspending.status === 'active' ? 'Acesso suspenso' : 'Acesso reativado')
          } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remover ${removing?.full_name}?`}
        description={`O vínculo com ${removing?.company_name} é encerrado e o acesso revogado. O histórico de auditoria é mantido. Para voltar, será necessário um novo convite.`}
        confirmLabel="Remover"
        destructive
        onConfirm={async () => {
          if (!removing?.id) return
          try {
            const res = await runCritical(() => removal.remove(removing.id!))
            if (res.ok) { toast.success('Funcionário removido'); removal.invalidate() }
            else toast.error(res.message ?? 'Não foi possível remover.')
          } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
    </>
  )
}
