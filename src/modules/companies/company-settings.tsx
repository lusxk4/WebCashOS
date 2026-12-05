import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { FormField } from '@/components/shared/form-field'
import { ErrorState } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { formatPhone, onlyDigits } from '@/lib/format'
import { emptyToNull, optionalEmail, optionalPhone } from '@/lib/validators'
import { useDepartments } from '@/modules/employees/api'

const percent = (max: number, msg: string) =>
  z.string().trim().refine((v) => /^\d{1,2}([.,]\d{1,2})?$/.test(v), 'Use até duas casas decimais')
    .refine((v) => Number(v.replace(',', '.')) <= max, msg)

const days = z.string().trim().regex(/^\d{1,2}$/, 'Use um número inteiro de dias').refine((v) => Number(v) <= 30, 'Máximo de 30 dias')

const settingsSchema = z.object({
  invoice_lead_days: days,
  reminder_days_before: days,
  late_fee_percent: percent(2, 'A multa por atraso é limitada a 2% (CDC, art. 52)'),
  monthly_interest_percent: percent(20, 'Máximo de 20% ao mês'),
  contact_email: optionalEmail,
  contact_phone: optionalPhone,
  brand_color: z.string().trim().refine((v) => v === '' || /^#[0-9a-fA-F]{6}$/.test(v), 'Cor inválida (#RRGGBB)'),
})
type SettingsValues = z.infer<typeof settingsSchema>

export function CompanySettingsCard({ companyId }: { companyId: string }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const editable = can('settings.edit', companyId)
  const settings = useQuery({
    queryKey: ['company-settings', companyId],
    queryFn: async () => {
      const { data, error } = await supabase.from('company_settings').select('*').eq('company_id', companyId).single()
      if (error) throw error
      return data
    },
  })
  const form = useForm<SettingsValues>({ resolver: zodResolver(settingsSchema) })
  useEffect(() => {
    const s = settings.data
    if (s) form.reset({
      invoice_lead_days: String(s.invoice_lead_days), reminder_days_before: String(s.reminder_days_before),
      late_fee_percent: String(s.late_fee_percent).replace('.', ','), monthly_interest_percent: String(s.monthly_interest_percent).replace('.', ','),
      contact_email: s.contact_email ?? '', contact_phone: s.contact_phone ? formatPhone(s.contact_phone) : '', brand_color: s.brand_color ?? '',
    })
  }, [settings.data, form])

  const save = useMutation({
    mutationFn: async (v: SettingsValues) => {
      const { data: { user } } = await supabase.auth.getUser()
      const { error } = await supabase.from('company_settings').update({
        invoice_lead_days: Number(v.invoice_lead_days),
        reminder_days_before: Number(v.reminder_days_before),
        late_fee_percent: Number(v.late_fee_percent.replace(',', '.')),
        monthly_interest_percent: Number(v.monthly_interest_percent.replace(',', '.')),
        contact_email: emptyToNull(v.contact_email),
        contact_phone: emptyToNull(onlyDigits(v.contact_phone)),
        brand_color: emptyToNull(v.brand_color),
        updated_by: user?.id ?? null,
      }).eq('company_id', companyId)
      if (error) throw error
    },
    onSuccess: () => { toast.success('Configurações salvas'); void qc.invalidateQueries({ queryKey: ['company-settings', companyId] }) },
    onError: (e) => toast.error(getErrorMessage(e)),
  })

  if (settings.error) return <ErrorState error={settings.error} onRetry={() => settings.refetch()} />
  const errors = form.formState.errors
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cobrança e contato</CardTitle>
        <CardDescription>Parâmetros usados na geração de faturas, lembretes e encargos por atraso.</CardDescription>
      </CardHeader>
      {settings.isLoading ? <CardContent><Skeleton className="h-48" /></CardContent> : (
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} noValidate>
          <CardContent>
            <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
              <FormField label="Antecedência para emitir faturas (dias)" htmlFor="s-lead" error={errors.invoice_lead_days?.message} hint="0 = emitir no próprio vencimento">
                <Input id="s-lead" inputMode="numeric" {...form.register('invoice_lead_days')} />
              </FormField>
              <FormField label="Lembrete antes do vencimento (dias)" htmlFor="s-remind" error={errors.reminder_days_before?.message}>
                <Input id="s-remind" inputMode="numeric" {...form.register('reminder_days_before')} />
              </FormField>
              <FormField label="Multa por atraso (%)" htmlFor="s-fee" error={errors.late_fee_percent?.message} hint="Aplicada uma vez após o vencimento">
                <Input id="s-fee" inputMode="decimal" {...form.register('late_fee_percent')} />
              </FormField>
              <FormField label="Juros de mora (% ao mês)" htmlFor="s-int" error={errors.monthly_interest_percent?.message} hint="Calculados pro rata dia">
                <Input id="s-int" inputMode="decimal" {...form.register('monthly_interest_percent')} />
              </FormField>
              <FormField label="E-mail de contato" htmlFor="s-email" error={errors.contact_email?.message}>
                <Input id="s-email" type="email" {...form.register('contact_email')} />
              </FormField>
              <FormField label="Telefone de contato" htmlFor="s-phone" error={errors.contact_phone?.message}>
                <Input id="s-phone" inputMode="tel" {...form.register('contact_phone', { onChange: (e) => form.setValue('contact_phone', formatPhone(onlyDigits(e.target.value).slice(0, 13))) })} />
              </FormField>
              <FormField label="Cor da marca" htmlFor="s-color" error={errors.brand_color?.message}>
                <div className="flex gap-2">
                  <input type="color" aria-label="Selecionar cor" value={form.watch('brand_color') || '#4f46e5'} onChange={(e) => form.setValue('brand_color', e.target.value, { shouldDirty: true })}
                    className="h-9 w-12 cursor-pointer rounded-md border bg-transparent p-1" />
                  <Input id="s-color" {...form.register('brand_color')} placeholder="#4F46E5" className="font-mono" />
                </div>
              </FormField>
            </fieldset>
          </CardContent>
          {editable && (
            <CardFooter className="justify-end">
              <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>Salvar configurações</Button>
            </CardFooter>
          )}
        </form>
      )}
    </Card>
  )
}

const METHOD_LABELS: Record<string, string> = { pix: 'PIX', boleto: 'Boleto', credit_card: 'Cartão de crédito', manual: 'Manual (dinheiro, transferência)' }

export function PaymentMethodsCard({ companyId }: { companyId: string }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const editable = can('settings.edit', companyId)
  const methods = useQuery({
    queryKey: ['payment-methods', companyId],
    queryFn: async () => {
      const { data, error } = await supabase.from('payment_methods').select('*').eq('company_id', companyId).order('method')
      if (error) throw error
      return data
    },
  })
  const toggle = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from('payment_methods').update({ enabled }).eq('id', id)
      if (error) throw error
    },
    onSuccess: (_d, v) => { toast.success(v.enabled ? 'Forma de pagamento habilitada' : 'Forma de pagamento desabilitada'); void qc.invalidateQueries({ queryKey: ['payment-methods', companyId] }) },
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Formas de pagamento</CardTitle>
        <CardDescription>Métodos aceitos nas assinaturas e faturas. Integração com gateway é configurada em Integrações.</CardDescription>
      </CardHeader>
      <CardContent>
        {methods.isLoading ? <Skeleton className="h-32" /> : methods.error ? <ErrorState error={methods.error} onRetry={() => methods.refetch()} /> : (
          <ul className="divide-y rounded-lg border">
            {(methods.data ?? []).map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="text-sm font-medium">{METHOD_LABELS[m.method] ?? m.method}</p>
                  <p className="text-xs text-muted-foreground">{m.provider ? `Gateway: ${m.provider}` : m.method === 'manual' ? 'Baixa manual pelo financeiro' : 'Sem gateway configurado'}</p>
                </div>
                <Switch checked={m.enabled} disabled={!editable || toggle.isPending} onCheckedChange={(v) => toggle.mutate({ id: m.id, enabled: v })} aria-label={`Habilitar ${METHOD_LABELS[m.method] ?? m.method}`} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

export function DepartmentsCard({ companyId }: { companyId: string }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const editable = can('employees.edit', companyId)
  const departments = useDepartments(companyId)
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  const invalidate = () => { void qc.invalidateQueries({ queryKey: ['departments', companyId] }); void qc.invalidateQueries({ queryKey: ['members'] }) }

  const add = useMutation({
    mutationFn: async (name: string) => {
      const { error } = await supabase.from('departments').insert({ company_id: companyId, name })
      if (error) throw error
    },
    onSuccess: () => { setNewName(''); toast.success('Departamento criado'); invalidate() },
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const rename = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { error } = await supabase.from('departments').update({ name }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => { setEditingId(null); toast.success('Departamento renomeado'); invalidate() },
    onError: (e) => toast.error(getErrorMessage(e)),
  })

  const validName = (n: string) => n.trim().length >= 2 && n.trim().length <= 60
  return (
    <Card>
      <CardHeader>
        <CardTitle>Departamentos</CardTitle>
        <CardDescription>Organize a equipe. Remover um departamento não remove os funcionários vinculados.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {departments.isLoading ? <Skeleton className="h-32" /> : departments.error ? <ErrorState error={departments.error} onRetry={() => departments.refetch()} /> : (
          <ul className="divide-y rounded-lg border">
            {(departments.data ?? []).length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">Nenhum departamento.</li>}
            {(departments.data ?? []).map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-4 py-2">
                {editingId === d.id ? (
                  <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (validName(editName)) rename.mutate({ id: d.id, name: editName.trim() }) }}>
                    <Input value={editName} onChange={(e) => setEditName(e.target.value)} autoFocus maxLength={60} className="h-8" aria-label="Novo nome" />
                    <Button type="submit" size="icon-sm" variant="ghost" aria-label="Salvar" disabled={!validName(editName)} loading={rename.isPending}><Check /></Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label="Cancelar" onClick={() => setEditingId(null)}><X /></Button>
                  </form>
                ) : (
                  <>
                    <span className="text-sm">{d.name}</span>
                    {editable && (
                      <div className="flex gap-1">
                        <Button size="icon-sm" variant="ghost" aria-label={`Renomear ${d.name}`} onClick={() => { setEditingId(d.id); setEditName(d.name) }}><Pencil /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`Remover ${d.name}`} onClick={() => setRemoving(d)}><Trash2 /></Button>
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (validName(newName)) add.mutate(newName.trim()) }}>
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Novo departamento" maxLength={60} aria-label="Nome do novo departamento" />
            <Button type="submit" variant="outline" disabled={!validName(newName)} loading={add.isPending}><Plus /> Adicionar</Button>
          </form>
        )}
        {!editable && <Badge variant="outline">Somente leitura</Badge>}
      </CardContent>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remover o departamento ${removing?.name}?`}
        description="Os funcionários vinculados ficam sem departamento."
        confirmLabel="Remover"
        destructive
        onConfirm={async () => {
          if (!removing) return
          const { error } = await supabase.from('departments').delete().eq('id', removing.id)
          if (error) toast.error(getErrorMessage(error))
          else { toast.success('Departamento removido'); invalidate() }
        }}
      />
    </Card>
  )
}
