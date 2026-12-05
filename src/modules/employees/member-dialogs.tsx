import { useEffect, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { FormField } from '@/components/shared/form-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/errors'
import { todaySP } from '@/lib/dates'
import { emailSchema, emptyToNull } from '@/lib/validators'
import { useDepartments, useInviteEmployee, useRoles, useUpdateMember, type Member, type RoleWithPermissions } from './api'

/** Roles que o usuário atual pode conceder (anti-escalonamento também validado no servidor). */
export function useGrantableRoles(companyId: string | null) {
  const { context } = useAuth()
  const roles = useRoles(companyId)
  const mine = useMemo(() => new Set(context?.companies.find((c) => c.company_id === companyId)?.permissions ?? []), [context, companyId])
  const list = useMemo(() => (roles.data ?? []).filter((r: RoleWithPermissions) => context?.is_ceo || r.permissions.every((p) => mine.has(p))), [roles.data, context, mine])
  return { ...roles, data: list }
}

const inviteSchema = z.object({
  company_id: z.string().min(1, 'Selecione a empresa'),
  email: emailSchema,
  full_name: z.string().trim().max(160),
  role_id: z.string().min(1, 'Selecione a role'),
  job_title: z.string().trim().max(80),
  department_id: z.string(),
  hired_on: z.string().refine((v) => v === '' || v <= todaySP(), 'A data de admissão não pode ser futura'),
})
type InviteValues = z.infer<typeof inviteSchema>

export function InviteMemberDialog({ open, onOpenChange, defaultCompanyId, lockCompany }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  defaultCompanyId: string | null
  lockCompany?: boolean
}) {
  const { companiesWith } = useAuth()
  const companies = companiesWith('employees.create')
  const invite = useInviteEmployee()
  const form = useForm<InviteValues>({ resolver: zodResolver(inviteSchema) })
  const companyId = form.watch('company_id') || null
  const roles = useGrantableRoles(companyId)
  const departments = useDepartments(companyId)

  useEffect(() => {
    if (!open) return
    const initial = defaultCompanyId ?? (companies.length === 1 ? companies[0].company_id : '')
    form.reset({ company_id: initial, email: '', full_name: '', role_id: '', job_title: '', department_id: '', hired_on: '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultCompanyId])

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      const res = await invite.mutateAsync({
        company_id: v.company_id, email: v.email.toLowerCase(), full_name: emptyToNull(v.full_name) ?? undefined, role_id: v.role_id,
        job_title: emptyToNull(v.job_title), department_id: emptyToNull(v.department_id), hired_on: emptyToNull(v.hired_on),
      })
      toast.success('Convite enviado', {
        description: res.email_sent ? `Enviamos um e-mail para ${v.email} com o link de acesso (válido por 7 dias).` : 'O usuário já possui conta e verá o novo acesso no próximo login.',
      })
      onOpenChange(false)
    } catch (e) {
      toast.error(getErrorMessage(e, e instanceof Error ? e.message : undefined))
    }
  })

  const errors = form.formState.errors
  return (
    <Dialog open={open} onOpenChange={(o) => !invite.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Convidar funcionário</DialogTitle>
          <DialogDescription>O convidado recebe um link seguro, válido por 7 dias, para definir a senha e acessar somente o que a role permitir.</DialogDescription>
        </DialogHeader>
        <form id="invite-form" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
          {!lockCompany && (
            <FormField label="Empresa" htmlFor="inv-company" required error={errors.company_id?.message} className="sm:col-span-2">
              <Select value={form.watch('company_id')} onValueChange={(v) => { form.setValue('company_id', v, { shouldValidate: true }); form.setValue('role_id', ''); form.setValue('department_id', '') }}>
                <SelectTrigger id="inv-company"><SelectValue placeholder="Selecione a empresa" /></SelectTrigger>
                <SelectContent>{companies.map((c) => <SelectItem key={c.company_id} value={c.company_id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="E-mail" htmlFor="inv-email" required error={errors.email?.message} className="sm:col-span-2">
            <Input id="inv-email" type="email" autoComplete="off" autoFocus {...form.register('email')} placeholder="nome@empresa.com.br" />
          </FormField>
          <FormField label="Nome completo" htmlFor="inv-name" error={errors.full_name?.message} hint="Usado se a pessoa ainda não tiver conta">
            <Input id="inv-name" {...form.register('full_name')} />
          </FormField>
          <FormField label="Role" htmlFor="inv-role" required error={errors.role_id?.message}>
            <Select value={form.watch('role_id')} onValueChange={(v) => form.setValue('role_id', v, { shouldValidate: true })} disabled={!companyId}>
              <SelectTrigger id="inv-role"><SelectValue placeholder={companyId ? 'Selecione' : 'Escolha a empresa'} /></SelectTrigger>
              <SelectContent>{roles.data.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Cargo" htmlFor="inv-job" error={errors.job_title?.message}>
            <Input id="inv-job" {...form.register('job_title')} placeholder="Ex.: Analista financeiro" />
          </FormField>
          <FormField label="Departamento" htmlFor="inv-dept">
            <Select value={form.watch('department_id') || 'none'} onValueChange={(v) => form.setValue('department_id', v === 'none' ? '' : v)} disabled={!companyId}>
              <SelectTrigger id="inv-dept"><SelectValue placeholder="Sem departamento" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sem departamento</SelectItem>
                {(departments.data ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Data de admissão" htmlFor="inv-hired" error={errors.hired_on?.message}>
            <Input id="inv-hired" type="date" max={todaySP()} {...form.register('hired_on')} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={invite.isPending}>Cancelar</Button>
          <Button type="submit" form="invite-form" loading={invite.isPending}>Enviar convite</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const editSchema = z.object({
  role_id: z.string().min(1, 'Selecione a role'),
  job_title: z.string().trim().max(80),
  department_id: z.string(),
  hired_on: z.string().refine((v) => v === '' || v <= todaySP(), 'A data de admissão não pode ser futura'),
})
type EditValues = z.infer<typeof editSchema>

export function EditMemberDialog({ member, onOpenChange }: { member: Member | null; onOpenChange: (o: boolean) => void }) {
  const update = useUpdateMember()
  const roles = useGrantableRoles(member?.company_id ?? null)
  const departments = useDepartments(member?.company_id ?? null)
  const form = useForm<EditValues>({ resolver: zodResolver(editSchema) })

  useEffect(() => {
    if (member) form.reset({ role_id: member.role_id ?? '', job_title: member.job_title ?? '', department_id: member.department_id ?? '', hired_on: member.hired_on ?? '' })
  }, [member, form])

  const onSubmit = form.handleSubmit(async (v) => {
    if (!member?.id) return
    try {
      await update.mutateAsync({ id: member.id, role_id: v.role_id, job_title: emptyToNull(v.job_title), department_id: emptyToNull(v.department_id), hired_on: emptyToNull(v.hired_on) })
      toast.success('Funcionário atualizado')
      onOpenChange(false)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  })

  const errors = form.formState.errors
  // A role atual sempre aparece, mesmo que o usuário não possa concedê-la (o servidor bloqueia a alteração).
  const roleOptions = roles.data.some((r) => r.id === member?.role_id) || !member
    ? roles.data
    : [...roles.data, { id: member.role_id!, name: member.role_name ?? 'Role atual' } as (typeof roles.data)[number]]

  return (
    <Dialog open={!!member} onOpenChange={(o) => !update.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Editar {member?.full_name}</DialogTitle>
          <DialogDescription>{member?.email} · {member?.company_name}</DialogDescription>
        </DialogHeader>
        <form id="edit-member" onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <FormField label="Role" htmlFor="em-role" required error={errors.role_id?.message}>
            <Select value={form.watch('role_id')} onValueChange={(v) => form.setValue('role_id', v, { shouldValidate: true })}>
              <SelectTrigger id="em-role"><SelectValue placeholder="Selecione" /></SelectTrigger>
              <SelectContent>{roleOptions.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Cargo" htmlFor="em-job" error={errors.job_title?.message}>
            <Input id="em-job" {...form.register('job_title')} />
          </FormField>
          <FormField label="Departamento" htmlFor="em-dept">
            <Select value={form.watch('department_id') || 'none'} onValueChange={(v) => form.setValue('department_id', v === 'none' ? '' : v)}>
              <SelectTrigger id="em-dept"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sem departamento</SelectItem>
                {(departments.data ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Data de admissão" htmlFor="em-hired" error={errors.hired_on?.message}>
            <Input id="em-hired" type="date" max={todaySP()} {...form.register('hired_on')} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={update.isPending}>Cancelar</Button>
          <Button type="submit" form="edit-member" loading={update.isPending}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
