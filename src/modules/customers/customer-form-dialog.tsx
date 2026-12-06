import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { FormField } from '@/components/shared/form-field'
import { CUSTOMER_STATUS, statusOptions } from '@/components/shared/status-badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { formatDocument, formatPhone, onlyDigits } from '@/lib/format'
import { emptyToNull, optionalDocument, optionalEmail, optionalPhone } from '@/lib/validators'
import { useMemberOptions, useSaveCustomer, type Customer } from './api'

// Status operacionais definidos manualmente; "Inadimplente" é atribuído pelo financeiro.
const EDITABLE_STATUS = ['lead', 'trial', 'active', 'suspended', 'canceled']

const schema = z.object({
  company_id: z.string().min(1, 'Selecione a empresa'),
  full_name: z.string().trim().min(2, 'Informe o nome (mínimo de 2 caracteres)').max(160),
  email: optionalEmail,
  phone: optionalPhone,
  document: optionalDocument,
  status: z.string().min(1),
  product_id: z.string(),
  contract_start_on: z.string(),
  sales_owner_id: z.string(),
  source: z.string().trim().max(80),
  notes: z.string().trim().max(5000, 'Máximo de 5000 caracteres'),
})
type FormValues = z.infer<typeof schema>

export function useCompanyProducts(companyId: string | null) {
  return useQuery({
    queryKey: ['products', 'options', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from('products').select('id, name').eq('company_id', companyId!).eq('active', true).is('deleted_at', null).order('name')
      if (error) throw error
      return data
    },
  })
}

export function CustomerFormDialog({ open, onOpenChange, customer, defaultCompanyId, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  customer?: Customer | null
  defaultCompanyId: string | null
  onSaved?: (id: string) => void
}) {
  const { companiesWith } = useAuth()
  const editing = !!customer
  const companies = companiesWith(editing ? 'customers.edit' : 'customers.create')
  const save = useSaveCustomer()
  const form = useForm<FormValues>({ resolver: zodResolver(schema) })
  const companyId = form.watch('company_id') || null
  const products = useCompanyProducts(companyId)
  const owners = useMemberOptions(companyId)

  useEffect(() => {
    if (!open) return
    form.reset({
      company_id: customer?.company_id ?? defaultCompanyId ?? (companies.length === 1 ? companies[0].company_id : ''),
      full_name: customer?.full_name ?? '',
      email: customer?.email ?? '',
      phone: customer?.phone ? formatPhone(customer.phone) : '',
      document: customer?.document ? formatDocument(customer.document) : '',
      status: customer?.status ?? 'lead',
      product_id: customer?.product_id ?? '',
      contract_start_on: customer?.contract_start_on ?? '',
      sales_owner_id: customer?.sales_owner_id ?? '',
      source: customer?.source ?? '',
      notes: customer?.notes ?? '',
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer, defaultCompanyId])

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      const id = await save.mutateAsync({
        id: customer?.id,
        values: {
          company_id: v.company_id,
          full_name: v.full_name.trim(),
          email: emptyToNull(v.email)?.toLowerCase() ?? null,
          phone: emptyToNull(onlyDigits(v.phone)),
          document: emptyToNull(onlyDigits(v.document)),
          status: v.status,
          product_id: emptyToNull(v.product_id),
          contract_start_on: emptyToNull(v.contract_start_on),
          sales_owner_id: emptyToNull(v.sales_owner_id),
          source: emptyToNull(v.source),
          notes: emptyToNull(v.notes),
        },
      })
      toast.success(editing ? 'Cliente atualizado' : 'Cliente cadastrado')
      onOpenChange(false)
      onSaved?.(id)
    } catch (e) {
      const err = e as { code?: string; message?: string }
      if (err.code === '23505' && /email/.test(err.message ?? '')) form.setError('email', { message: 'Já existe um cliente com este e-mail nesta empresa' })
      else if (err.code === '23505' && /document/.test(err.message ?? '')) form.setError('document', { message: 'Já existe um cliente com este documento nesta empresa' })
      else toast.error(getErrorMessage(e))
    }
  })

  const errors = form.formState.errors
  const statusList = statusOptions(CUSTOMER_STATUS).filter((s) => EDITABLE_STATUS.includes(s.value) || s.value === customer?.status)

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? 'Editar cliente' : 'Novo cliente'}</DialogTitle>
          <DialogDescription>{editing ? 'As alterações ficam registradas na linha do tempo do cliente.' : 'Cadastre um lead ou cliente. CPF/CNPJ são validados.'}</DialogDescription>
        </DialogHeader>
        <form id="customer-form" onSubmit={onSubmit} className="grid max-h-[65vh] gap-4 overflow-y-auto px-0.5 sm:grid-cols-2" noValidate>
          {!editing && !defaultCompanyId && (
            <FormField label="Empresa" htmlFor="cu-company" required error={errors.company_id?.message} className="sm:col-span-2">
              <Select value={form.watch('company_id')} onValueChange={(v) => { form.setValue('company_id', v, { shouldValidate: true }); form.setValue('product_id', ''); form.setValue('sales_owner_id', '') }}>
                <SelectTrigger id="cu-company"><SelectValue placeholder="Selecione a empresa" /></SelectTrigger>
                <SelectContent>{companies.map((c) => <SelectItem key={c.company_id} value={c.company_id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="Nome completo ou razão social" htmlFor="cu-name" required error={errors.full_name?.message} className="sm:col-span-2">
            <Input id="cu-name" autoFocus {...form.register('full_name')} />
          </FormField>
          <FormField label="E-mail" htmlFor="cu-email" error={errors.email?.message}>
            <Input id="cu-email" type="email" {...form.register('email')} />
          </FormField>
          <FormField label="Telefone" htmlFor="cu-phone" error={errors.phone?.message}>
            <Input id="cu-phone" inputMode="tel" placeholder="(11) 98765-4321"
              {...form.register('phone', { onChange: (e) => form.setValue('phone', formatPhone(onlyDigits(e.target.value).slice(0, 13))) })} />
          </FormField>
          <FormField label="CPF ou CNPJ" htmlFor="cu-doc" error={errors.document?.message}>
            <Input id="cu-doc" inputMode="numeric"
              {...form.register('document', { onChange: (e) => form.setValue('document', formatDocument(onlyDigits(e.target.value).slice(0, 14))) })} />
          </FormField>
          <FormField label="Status" htmlFor="cu-status" hint={customer?.status === 'delinquent' ? 'Definido automaticamente pelo financeiro' : undefined}>
            <Select value={form.watch('status')} onValueChange={(v) => form.setValue('status', v)}>
              <SelectTrigger id="cu-status"><SelectValue /></SelectTrigger>
              <SelectContent>{statusList.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Produto de interesse" htmlFor="cu-product">
            <Select value={form.watch('product_id') || 'none'} onValueChange={(v) => form.setValue('product_id', v === 'none' ? '' : v)} disabled={!companyId}>
              <SelectTrigger id="cu-product"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nenhum</SelectItem>
                {(products.data ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Início do contrato" htmlFor="cu-contract">
            <Input id="cu-contract" type="date" {...form.register('contract_start_on')} />
          </FormField>
          <FormField label="Responsável" htmlFor="cu-owner">
            <Select value={form.watch('sales_owner_id') || 'none'} onValueChange={(v) => form.setValue('sales_owner_id', v === 'none' ? '' : v)} disabled={!companyId}>
              <SelectTrigger id="cu-owner"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sem responsável</SelectItem>
                {(owners.data ?? []).map((o) => <SelectItem key={o.user_id} value={o.user_id}>{o.full_name}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Origem" htmlFor="cu-source" error={errors.source?.message}>
            <Input id="cu-source" placeholder="Ex.: Indicação, Instagram" {...form.register('source')} />
          </FormField>
          <FormField label="Observações" htmlFor="cu-notes" className="sm:col-span-2" error={errors.notes?.message}>
            <Textarea id="cu-notes" rows={3} {...form.register('notes')} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancelar</Button>
          <Button type="submit" form="customer-form" loading={save.isPending}>{editing ? 'Salvar alterações' : 'Cadastrar cliente'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
