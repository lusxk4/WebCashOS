import { useEffect, useMemo, useState } from 'react'
import { Lock, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { FormField } from '@/components/shared/form-field'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/errors'
import { usePermissionsCatalog, useDeleteRole, useRoles, useSaveRole, type Permission, type RoleWithPermissions } from './api'

export const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Visão Geral', customers: 'Clientes', products: 'Produtos e planos', subscriptions: 'Assinaturas', finance: 'Financeiro',
  delinquency: 'Inadimplência', employees: 'Funcionários', roles: 'Roles e permissões', reports: 'Relatórios', notifications: 'Notificações',
  audit: 'Auditoria', integrations: 'Integrações', settings: 'Configurações', lgpd: 'LGPD',
}
const ACTION_ORDER = ['view', 'create', 'edit', 'delete', 'export', 'approve']
const ACTION_LABELS: Record<string, string> = { view: 'Ver', create: 'Criar', edit: 'Editar', delete: 'Excluir', export: 'Exportar', approve: 'Aprovar' }

function groupByModule(perms: Permission[]) {
  const map = new Map<string, Permission[]>()
  for (const p of perms) map.set(p.module, [...(map.get(p.module) ?? []), p])
  return [...map.entries()]
}

/** Roles da empresa: modelos do sistema (somente leitura fora do CEO) + roles personalizadas. */
export function RolesPanel({ companyId }: { companyId: string | null }) {
  const { context, can } = useAuth()
  const roles = useRoles(companyId)
  const catalog = usePermissionsCatalog()
  const [editing, setEditing] = useState<RoleWithPermissions | 'new' | null>(null)
  const [deleting, setDeleting] = useState<RoleWithPermissions | null>(null)
  const del = useDeleteRole()
  const isCeo = !!context?.is_ceo

  if (!companyId && !isCeo) {
    return <EmptyState title="Selecione uma empresa" description="Escolha uma empresa no seletor do topo para gerenciar as roles." />
  }
  const canCreate = companyId ? can('roles.create', companyId) : isCeo
  const editable = (r: RoleWithPermissions) => (r.company_id ? can('roles.edit', r.company_id) : isCeo)
  const deletable = (r: RoleWithPermissions) => !r.is_system && (r.company_id ? can('roles.delete', r.company_id) : isCeo)

  return (
    <>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {companyId ? 'Modelos do sistema e roles personalizadas desta empresa.' : 'Modelos globais, disponíveis em todas as empresas. Selecione uma empresa para criar roles personalizadas.'}
        </p>
        {canCreate && <Button onClick={() => setEditing('new')}><Plus /> Nova role</Button>}
      </div>
      {roles.isLoading || catalog.isLoading ? <Card><TableSkeleton rows={4} cols={3} /></Card> : roles.error ? (
        <ErrorState error={roles.error} onRetry={() => roles.refetch()} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(roles.data ?? []).map((r) => (
            <Card key={r.id} className="flex flex-col">
              <CardHeader className="flex-row items-start justify-between gap-2 space-y-0">
                <div className="min-w-0 space-y-1">
                  <CardTitle className="flex items-center gap-2">{r.name}
                    {r.is_system ? <Badge variant="secondary"><Lock className="size-3" /> Modelo</Badge> : <Badge variant="info">Personalizada</Badge>}
                  </CardTitle>
                  <CardDescription className="line-clamp-2">{r.description ?? 'Sem descrição'}</CardDescription>
                </div>
                <div className="flex shrink-0 gap-1">
                  {editable(r) && <Button variant="ghost" size="icon-sm" aria-label={`Editar ${r.name}`} onClick={() => setEditing(r)}><Pencil /></Button>}
                  {deletable(r) && <Button variant="ghost" size="icon-sm" aria-label={`Excluir ${r.name}`} onClick={() => setDeleting(r)}><Trash2 /></Button>}
                </div>
              </CardHeader>
              <CardContent className="mt-auto">
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <ShieldCheck className="size-3.5" /> {r.permissions.length} de {catalog.data?.length ?? 0} permissões
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {[...new Set(r.permissions.map((p) => p.split('.')[0]))].slice(0, 8).map((m) => (
                    <Badge key={m} variant="outline" className="font-normal">{MODULE_LABELS[m] ?? m}</Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <RoleEditorDialog
        role={editing === 'new' ? null : editing}
        open={editing !== null}
        companyId={editing === 'new' ? companyId : (editing?.company_id ?? null)}
        catalog={catalog.data ?? []}
        onOpenChange={(o) => !o && setEditing(null)}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Excluir a role ${deleting?.name}?`}
        description="A exclusão só é permitida se nenhum funcionário estiver usando esta role."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          if (!deleting) return
          try { await del.mutateAsync(deleting.id); toast.success('Role excluída') } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
    </>
  )
}

function RoleEditorDialog({ role, open, companyId, catalog, onOpenChange }: {
  role: RoleWithPermissions | null
  open: boolean
  companyId: string | null
  catalog: Permission[]
  onOpenChange: (o: boolean) => void
}) {
  const { context } = useAuth()
  const save = useSaveRole()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName(role?.name ?? '')
    setDescription(role?.description ?? '')
    setSelected(new Set(role?.permissions ?? []))
    setError(null)
  }, [open, role])

  // Quem não é CEO só concede o que possui (o servidor também valida).
  const mine = useMemo(() => {
    if (context?.is_ceo) return null
    return new Set(context?.companies.find((c) => c.company_id === companyId)?.permissions ?? [])
  }, [context, companyId])

  const groups = useMemo(() => groupByModule(catalog), [catalog])
  const toggle = (key: string, on: boolean) => {
    setSelected((s) => {
      const next = new Set(s)
      if (on) {
        next.add(key)
        // Qualquer ação implica poder ver o módulo.
        const viewKey = key.split('.')[0] + '.view'
        if (catalog.some((p) => p.key === viewKey)) next.add(viewKey)
      } else {
        next.delete(key)
        if (key.endsWith('.view')) for (const p of catalog) if (p.module === key.split('.')[0]) next.delete(p.key)
      }
      return next
    })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (name.trim().length < 2) return setError('Informe o nome da role (mínimo de 2 caracteres).')
    if (selected.size === 0) return setError('Selecione ao menos uma permissão.')
    setError(null)
    try {
      await save.mutateAsync({ id: role?.id ?? null, company_id: companyId, name: name.trim(), description: description.trim(), permissions: [...selected] })
      toast.success(role ? 'Role atualizada' : 'Role criada')
      onOpenChange(false)
    } catch (err) {
      setError(getErrorMessage(err))
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{role ? `Editar role ${role.name}` : 'Nova role'}</DialogTitle>
          <DialogDescription>
            {role?.is_system ? 'Modelo do sistema: alterações valem para todas as empresas.' : 'Defina exatamente o que os funcionários com esta role podem fazer.'}
          </DialogDescription>
        </DialogHeader>
        <form id="role-form" onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Nome" htmlFor="role-name" required>
              <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </FormField>
            <FormField label="Descrição" htmlFor="role-desc">
              <Textarea id="role-desc" rows={1} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} className="min-h-9" />
            </FormField>
          </div>
          <div className="max-h-[50vh] overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Módulo</th>
                  {ACTION_ORDER.map((a) => <th key={a} className="px-2 py-2 text-center text-xs font-medium">{ACTION_LABELS[a]}</th>)}
                </tr>
              </thead>
              <tbody>
                {groups.map(([module, perms]) => (
                  <tr key={module} className="border-t">
                    <td className="px-3 py-2 font-medium">{MODULE_LABELS[module] ?? module}</td>
                    {ACTION_ORDER.map((action) => {
                      const p = perms.find((x) => x.action === action)
                      if (!p) return <td key={action} className="px-2 py-2 text-center text-muted-foreground/40">—</td>
                      const allowed = !mine || mine.has(p.key)
                      return (
                        <td key={action} className="px-2 py-2 text-center">
                          <Checkbox
                            checked={selected.has(p.key)}
                            disabled={!allowed}
                            onCheckedChange={(v) => toggle(p.key, v === true)}
                            aria-label={p.label}
                            title={allowed ? p.label : `${p.label} (você não possui esta permissão)`}
                          />
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{selected.size} permissão(ões) selecionada(s). Marcar qualquer ação inclui automaticamente “Ver” do módulo.</p>
          {error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancelar</Button>
          <Button type="submit" form="role-form" loading={save.isPending}>{role ? 'Salvar role' : 'Criar role'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
