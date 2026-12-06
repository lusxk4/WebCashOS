import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, MoreHorizontal, Package, Pencil, Plus, Power, PowerOff } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { FormField } from '@/components/shared/form-field'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { FREQUENCY_PRESETS, frequencyLabel, monthlyAmount, presetFromInterval, type BillingInterval, type FrequencyPreset } from '@/lib/billing'
import { formatCurrency, parseCurrencyInput } from '@/lib/format'
import type { Database } from '@/types/database'

type Product = Database['public']['Tables']['products']['Row']
type Plan = Database['public']['Tables']['plans']['Row']
type ProductWithPlans = Product & { plans: Plan[]; company: { name: string } | null }

function useProducts(companyId: string | null) {
  return useQuery({
    queryKey: ['products', 'list', companyId],
    queryFn: async () => {
      let q = supabase.from('products').select('*, plans(*), company:companies(name)').is('deleted_at', null)
      if (companyId) q = q.eq('company_id', companyId)
      const { data, error } = await q.order('name')
      if (error) throw error
      return (data as unknown as ProductWithPlans[]).map((p) => ({ ...p, plans: p.plans.filter((pl) => !pl.deleted_at).sort((a, b) => Number(a.amount) - Number(b.amount)) }))
    },
  })
}

export function ProductsPanel({ companyId }: { companyId: string | null }) {
  const { context, can, companiesWith } = useAuth()
  const qc = useQueryClient()
  const products = useProducts(companyId)
  const [productDialog, setProductDialog] = useState<{ product: Product | null } | null>(null)
  const [planDialog, setPlanDialog] = useState<{ product: Product; plan: Plan | null } | null>(null)
  const [archiving, setArchiving] = useState<{ kind: 'product' | 'plan'; id: string; name: string } | null>(null)
  const canCreateAny = companyId ? can('products.create', companyId) : companiesWith('products.create').length > 0
  const showCompany = !companyId && (context?.is_ceo || (context?.companies.length ?? 0) > 1)
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['products'] })

  const toggleActive = useMutation({
    mutationFn: async (v: { kind: 'product' | 'plan'; id: string; active: boolean }) => {
      const { error } = await supabase.from(v.kind === 'product' ? 'products' : 'plans').update({ active: v.active }).eq('id', v.id)
      if (error) throw error
    },
    onSuccess: (_d, v) => { toast.success(v.active ? 'Ativado' : 'Desativado'); invalidate() },
    onError: (e) => toast.error(getErrorMessage(e)),
  })

  return (
    <>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">Produtos e planos usados nas assinaturas. Valores e frequências dos planos servem de base para novas assinaturas.</p>
        {canCreateAny && <Button onClick={() => setProductDialog({ product: null })}><Plus /> Novo produto</Button>}
      </div>
      {products.isLoading ? <Card><TableSkeleton rows={3} cols={3} /></Card> : products.error ? (
        <ErrorState error={products.error} onRetry={() => products.refetch()} />
      ) : !products.data?.length ? (
        <EmptyState icon={<Package />} title="Nenhum produto cadastrado" description="Cadastre produtos e seus planos de cobrança."
          action={canCreateAny ? <Button onClick={() => setProductDialog({ product: null })}><Plus /> Novo produto</Button> : undefined} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {products.data.map((p) => {
            const canEdit = can('products.edit', p.company_id)
            const canCreate = can('products.create', p.company_id)
            const canDelete = can('products.delete', p.company_id)
            return (
              <Card key={p.id}>
                <CardHeader className="flex-row items-start justify-between gap-2 space-y-0">
                  <div className="min-w-0 space-y-1">
                    <CardTitle className="flex flex-wrap items-center gap-2">{p.name}{!p.active && <Badge variant="secondary">Inativo</Badge>}</CardTitle>
                    <CardDescription>{[showCompany ? p.company?.name : null, p.description].filter(Boolean).join(' · ') || 'Sem descrição'}</CardDescription>
                  </div>
                  {(canEdit || canDelete || canCreate) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Ações para ${p.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        {canCreate && <DropdownMenuItem onSelect={() => setPlanDialog({ product: p, plan: null })}><Plus /> Novo plano</DropdownMenuItem>}
                        {canEdit && <DropdownMenuItem onSelect={() => setProductDialog({ product: p })}><Pencil /> Editar</DropdownMenuItem>}
                        {canEdit && <DropdownMenuItem onSelect={() => toggleActive.mutate({ kind: 'product', id: p.id, active: !p.active })}>{p.active ? <><PowerOff /> Desativar</> : <><Power /> Ativar</>}</DropdownMenuItem>}
                        {canDelete && <><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => setArchiving({ kind: 'product', id: p.id, name: p.name })}><Archive /> Arquivar</DropdownMenuItem></>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </CardHeader>
                <CardContent>
                  {p.plans.length === 0 ? (
                    <div className="flex items-center justify-between rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
                      Nenhum plano.
                      {canCreate && <Button size="sm" variant="outline" onClick={() => setPlanDialog({ product: p, plan: null })}><Plus /> Plano</Button>}
                    </div>
                  ) : (
                    <ul className="divide-y rounded-lg border">
                      {p.plans.map((pl) => (
                        <li key={pl.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <div className="min-w-0">
                            <p className="flex items-center gap-2 truncate text-sm font-medium">{pl.name}{!pl.active && <Badge variant="secondary">Inativo</Badge>}</p>
                            <p className="text-xs text-muted-foreground">
                              {frequencyLabel(pl.billing_interval as BillingInterval, pl.interval_count)}
                              {pl.trial_days > 0 ? ` · ${pl.trial_days} dias de teste` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <div className="text-right">
                              <p className="text-sm font-semibold tabular">{formatCurrency(pl.amount)}</p>
                              {!(pl.billing_interval === 'month' && pl.interval_count === 1) && (
                                <p className="text-[11px] text-muted-foreground tabular">≈ {formatCurrency(monthlyAmount(Number(pl.amount), pl.billing_interval as BillingInterval, pl.interval_count))}/mês</p>
                              )}
                            </div>
                            {(canEdit || canDelete) && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Ações para o plano ${pl.name}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-44">
                                  {canEdit && <DropdownMenuItem onSelect={() => setPlanDialog({ product: p, plan: pl })}><Pencil /> Editar</DropdownMenuItem>}
                                  {canEdit && <DropdownMenuItem onSelect={() => toggleActive.mutate({ kind: 'plan', id: pl.id, active: !pl.active })}>{pl.active ? <><PowerOff /> Desativar</> : <><Power /> Ativar</>}</DropdownMenuItem>}
                                  {canDelete && <><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => setArchiving({ kind: 'plan', id: pl.id, name: pl.name })}><Archive /> Arquivar</DropdownMenuItem></>}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <ProductDialog state={productDialog} companyId={companyId} onClose={() => setProductDialog(null)} onSaved={invalidate} />
      <PlanDialog state={planDialog} onClose={() => setPlanDialog(null)} onSaved={invalidate} />
      <ConfirmDialog
        open={!!archiving}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={`Arquivar ${archiving?.kind === 'product' ? 'o produto' : 'o plano'} ${archiving?.name}?`}
        description="Deixa de aparecer para novas assinaturas. Assinaturas e faturas existentes não são afetadas."
        confirmLabel="Arquivar"
        destructive
        onConfirm={async () => {
          if (!archiving) return
          const { error } = await supabase.from(archiving.kind === 'product' ? 'products' : 'plans').update({ deleted_at: new Date().toISOString(), active: false }).eq('id', archiving.id)
          if (error) toast.error(getErrorMessage(error))
          else { toast.success('Arquivado'); invalidate() }
        }}
      />
    </>
  )
}

function ProductDialog({ state, companyId, onClose, onSaved }: { state: { product: Product | null } | null; companyId: string | null; onClose: () => void; onSaved: () => void }) {
  const { companiesWith } = useAuth()
  const companies = companiesWith('products.create')
  const product = state?.product ?? null
  const [company, setCompany] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!state) return
    setCompany(product?.company_id ?? companyId ?? (companies.length === 1 ? companies[0].company_id : ''))
    setName(product?.name ?? '')
    setDescription(product?.description ?? '')
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!company) return setError('Selecione a empresa.')
    if (name.trim().length < 2) return setError('Informe o nome do produto.')
    setBusy(true)
    const payload = { name: name.trim(), description: description.trim() || null }
    const { error: err } = product
      ? await supabase.from('products').update(payload).eq('id', product.id)
      : await supabase.from('products').insert({ ...payload, company_id: company })
    setBusy(false)
    if (err) return setError(getErrorMessage(err))
    toast.success(product ? 'Produto atualizado' : 'Produto criado')
    onSaved()
    onClose()
  }

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{product ? 'Editar produto' : 'Novo produto'}</DialogTitle><DialogDescription>Depois de criar o produto, adicione os planos de cobrança.</DialogDescription></DialogHeader>
        <form id="product-form" onSubmit={submit} className="space-y-4">
          {!product && !companyId && (
            <FormField label="Empresa" htmlFor="pr-company" required>
              <Select value={company} onValueChange={setCompany}>
                <SelectTrigger id="pr-company"><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{companies.map((c) => <SelectItem key={c.company_id} value={c.company_id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="Nome" htmlFor="pr-name" required><Input id="pr-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></FormField>
          <FormField label="Descrição" htmlFor="pr-desc"><Textarea id="pr-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></FormField>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button type="submit" form="product-form" loading={busy}>{product ? 'Salvar' : 'Criar produto'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PlanDialog({ state, onClose, onSaved }: { state: { product: Product; plan: Plan | null } | null; onClose: () => void; onSaved: () => void }) {
  const plan = state?.plan ?? null
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [preset, setPreset] = useState<FrequencyPreset>('monthly')
  const [customInterval, setCustomInterval] = useState<BillingInterval>('day')
  const [customCount, setCustomCount] = useState('1')
  const [trialDays, setTrialDays] = useState('0')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!state) return
    setName(plan?.name ?? '')
    setAmount(plan ? Number(plan.amount).toFixed(2).replace('.', ',') : '')
    const p = plan ? presetFromInterval(plan.billing_interval as BillingInterval, plan.interval_count) : 'monthly'
    setPreset(p)
    setCustomInterval((plan?.billing_interval as BillingInterval) ?? 'day')
    setCustomCount(String(plan?.interval_count ?? 1))
    setTrialDays(String(plan?.trial_days ?? 0))
    setError(null)
  }, [state, plan])

  const freq = useMemo(() => preset === 'custom'
    ? { interval: customInterval, count: Number(customCount) }
    : { interval: FREQUENCY_PRESETS[preset].interval, count: FREQUENCY_PRESETS[preset].count }, [preset, customInterval, customCount])
  const value = parseCurrencyInput(amount)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (name.trim().length < 2) return setError('Informe o nome do plano.')
    if (!Number.isFinite(value) || value <= 0) return setError('Informe um valor maior que zero.')
    if (!Number.isInteger(freq.count) || freq.count < 1 || freq.count > 365) return setError('Intervalo inválido (1 a 365).')
    const trial = Number(trialDays)
    if (!Number.isInteger(trial) || trial < 0 || trial > 365) return setError('Dias de teste devem estar entre 0 e 365.')
    setBusy(true)
    const payload = { name: name.trim(), amount: Math.round(value * 100) / 100, billing_interval: freq.interval, interval_count: freq.count, trial_days: trial }
    const { error: err } = plan
      ? await supabase.from('plans').update(payload).eq('id', plan.id)
      : await supabase.from('plans').insert({ ...payload, company_id: state!.product.company_id, product_id: state!.product.id })
    setBusy(false)
    if (err) return setError(getErrorMessage(err))
    toast.success(plan ? 'Plano atualizado' : 'Plano criado')
    onSaved()
    onClose()
  }

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{plan ? 'Editar plano' : 'Novo plano'}</DialogTitle>
          <DialogDescription>{state?.product.name}{plan ? ' · Alterações valem para novas assinaturas; as existentes mantêm o valor contratado.' : ''}</DialogDescription>
        </DialogHeader>
        <form id="plan-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <FormField label="Nome do plano" htmlFor="pl-name" required className="sm:col-span-2"><Input id="pl-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Ex.: Mensal" /></FormField>
          <FormField label="Valor (R$)" htmlFor="pl-amount" required><Input id="pl-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" /></FormField>
          <FormField label="Frequência" htmlFor="pl-freq" required>
            <Select value={preset} onValueChange={(v) => setPreset(v as FrequencyPreset)}>
              <SelectTrigger id="pl-freq"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(FREQUENCY_PRESETS).map(([k, p]) => <SelectItem key={k} value={k}>{p.label}</SelectItem>)}
                <SelectItem value="custom">Personalizada</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          {preset === 'custom' && (
            <>
              <FormField label="A cada" htmlFor="pl-count"><Input id="pl-count" inputMode="numeric" value={customCount} onChange={(e) => setCustomCount(e.target.value.replace(/\D/g, '').slice(0, 3))} /></FormField>
              <FormField label="Unidade" htmlFor="pl-unit">
                <Select value={customInterval} onValueChange={(v) => setCustomInterval(v as BillingInterval)}>
                  <SelectTrigger id="pl-unit"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="day">Dias</SelectItem><SelectItem value="week">Semanas</SelectItem><SelectItem value="month">Meses</SelectItem><SelectItem value="year">Anos</SelectItem></SelectContent>
                </Select>
              </FormField>
            </>
          )}
          <FormField label="Dias de teste grátis" htmlFor="pl-trial"><Input id="pl-trial" inputMode="numeric" value={trialDays} onChange={(e) => setTrialDays(e.target.value.replace(/\D/g, '').slice(0, 3))} /></FormField>
          <div className="flex items-end text-xs text-muted-foreground">
            {Number.isFinite(value) && value > 0 && freq.count >= 1 && <span>Equivale a ≈ {formatCurrency(monthlyAmount(value, freq.interval, freq.count))}/mês no MRR.</span>}
          </div>
          {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button type="submit" form="plan-form" loading={busy}>{plan ? 'Salvar' : 'Criar plano'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
