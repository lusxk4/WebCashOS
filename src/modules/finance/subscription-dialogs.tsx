import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { FormField } from '@/components/shared/form-field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  FREQUENCY_PRESETS, frequencyLabel, monthlyAmount, subscriptionPreview, type BillingInterval, type FrequencyPreset,
} from '@/lib/billing'
import { todaySP } from '@/lib/dates'
import { getErrorMessage } from '@/lib/errors'
import { formatCurrency, formatDate } from '@/lib/format'
import {
  useCreateSubscription, usePlanOptions, useSubscriptionLifecycle, useUpdateSubscription, type PaymentMethod, type SubscriptionRow,
} from './api'
import { CompanyField, CustomerField, MethodSelect, moneyInput, parseMoney } from './shared'

const CUSTOM_PLAN = 'custom'

export function SubscriptionFormDialog({ open, onOpenChange, defaultCompanyId, defaultCustomerId, onCreated }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  defaultCompanyId: string | null
  defaultCustomerId?: string
  onCreated?: (id: string) => void
}) {
  const { companiesWith } = useAuth()
  const create = useCreateSubscription()
  const [companyId, setCompanyId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [planId, setPlanId] = useState(CUSTOM_PLAN)
  const [amount, setAmount] = useState('')
  const [preset, setPreset] = useState<FrequencyPreset>('monthly')
  const [customInterval, setCustomInterval] = useState<BillingInterval>('day')
  const [customCount, setCustomCount] = useState('30')
  const [startDate, setStartDate] = useState(todaySP())
  const [trialDays, setTrialDays] = useState('0')
  const [endDate, setEndDate] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('pix')
  const [description, setDescription] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const plans = usePlanOptions(companyId || null)

  useEffect(() => {
    if (!open) return
    const companies = companiesWith('subscriptions.create')
    setCompanyId(defaultCompanyId ?? (companies.length === 1 ? companies[0].company_id : ''))
    setCustomerId(defaultCustomerId ?? '')
    setPlanId(CUSTOM_PLAN)
    setAmount('')
    setPreset('monthly')
    setCustomInterval('day')
    setCustomCount('30')
    setStartDate(todaySP())
    setTrialDays('0')
    setEndDate('')
    setMethod('pix')
    setDescription('')
    setErrors({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultCompanyId, defaultCustomerId])

  const pickPlan = (id: string) => {
    setPlanId(id)
    const p = plans.data?.find((x) => x.id === id)
    if (!p) return
    setAmount(moneyInput(p.amount))
    const match = Object.entries(FREQUENCY_PRESETS).find(([, f]) => f.interval === p.billing_interval && f.count === p.interval_count)
    if (match) setPreset(match[0] as FrequencyPreset)
    else { setPreset('custom'); setCustomInterval(p.billing_interval as BillingInterval); setCustomCount(String(p.interval_count)) }
    setTrialDays(String(p.trial_days ?? 0))
  }

  const freq = preset === 'custom'
    ? { interval: customInterval, count: Number(customCount) }
    : { interval: FREQUENCY_PRESETS[preset].interval, count: FREQUENCY_PRESETS[preset].count }
  const value = parseMoney(amount)
  const trial = Number(trialDays)
  const validDates = /^\d{4}-\d{2}-\d{2}$/.test(startDate)
  const preview = useMemo(() => {
    if (!validDates || !Number.isInteger(freq.count) || freq.count < 1 || !Number.isInteger(trial) || trial < 0) return []
    try { return subscriptionPreview(startDate, freq.interval, freq.count, trial, todaySP(), 4, endDate || null) } catch { return [] }
  }, [validDates, startDate, freq.interval, freq.count, trial, endDate])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!companyId) errs.company = 'Selecione a empresa'
    if (!customerId) errs.customer = 'Selecione o cliente'
    if (!(value > 0)) errs.amount = 'Informe um valor maior que zero'
    if (!Number.isInteger(freq.count) || freq.count < 1 || freq.count > 365) errs.freq = 'Intervalo inválido (1 a 365)'
    if (!validDates) errs.start = 'Informe a data de início'
    if (!Number.isInteger(trial) || trial < 0 || trial > 365) errs.trial = 'Entre 0 e 365 dias'
    if (endDate && endDate < startDate) errs.end = 'O término deve ser após o início'
    setErrors(errs)
    if (Object.keys(errs).length) return
    try {
      const id = await create.mutateAsync({
        company_id: companyId, customer_id: customerId, plan_id: planId === CUSTOM_PLAN ? null : planId, amount: value,
        billing_interval: freq.interval, interval_count: freq.count, start_date: startDate, trial_days: trial,
        end_date: endDate || null, payment_method: method, description: description.trim() || null, notes: null,
      })
      toast.success(preview[0] === todaySP() ? 'Assinatura criada e primeira cobrança emitida' : 'Assinatura criada')
      onOpenChange(false)
      onCreated?.(id)
    } catch (err) { toast.error(getErrorMessage(err)) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nova assinatura</DialogTitle>
          <DialogDescription>As faturas são geradas automaticamente a cada ciclo. Não há cobrança retroativa.</DialogDescription>
        </DialogHeader>
        <form id="subscription-form" onSubmit={submit} className="grid max-h-[65vh] gap-4 overflow-y-auto px-0.5 sm:grid-cols-2" noValidate>
          {!defaultCompanyId && <CompanyField permission="subscriptions.create" value={companyId} onChange={(v) => { setCompanyId(v); setCustomerId(''); setPlanId(CUSTOM_PLAN) }} error={errors.company} />}
          <CustomerField companyId={companyId || null} value={customerId} onChange={setCustomerId} error={errors.customer} disabled={!!defaultCustomerId} />
          <FormField label="Plano" htmlFor="sub-plan" className="sm:col-span-2" hint={companyId && plans.data?.length === 0 ? 'Nenhum plano ativo: use valores personalizados.' : undefined}>
            <Select value={planId} onValueChange={pickPlan} disabled={!companyId}>
              <SelectTrigger id="sub-plan"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={CUSTOM_PLAN}>Personalizado (sem plano)</SelectItem>
                {(plans.data ?? []).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {(p.product as { name?: string } | null)?.name ? `${(p.product as { name: string }).name} — ` : ''}{p.name} · {formatCurrency(p.amount)} {frequencyLabel(p.billing_interval as BillingInterval, p.interval_count).toLowerCase()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Valor por ciclo (R$)" htmlFor="sub-amount" required error={errors.amount}
            hint={value > 0 && freq.count >= 1 ? `≈ ${formatCurrency(monthlyAmount(value, freq.interval, freq.count))}/mês` : undefined}>
            <Input id="sub-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
          </FormField>
          <FormField label="Frequência" htmlFor="sub-freq" required error={errors.freq}>
            <Select value={preset} onValueChange={(v) => setPreset(v as FrequencyPreset)}>
              <SelectTrigger id="sub-freq"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(FREQUENCY_PRESETS).map(([k, p]) => <SelectItem key={k} value={k}>{p.label}</SelectItem>)}
                <SelectItem value="custom">Personalizada</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          {preset === 'custom' && (
            <>
              <FormField label="A cada" htmlFor="sub-count"><Input id="sub-count" inputMode="numeric" value={customCount} onChange={(e) => setCustomCount(e.target.value.replace(/\D/g, '').slice(0, 3))} /></FormField>
              <FormField label="Unidade" htmlFor="sub-unit">
                <Select value={customInterval} onValueChange={(v) => setCustomInterval(v as BillingInterval)}>
                  <SelectTrigger id="sub-unit"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="day">Dias</SelectItem><SelectItem value="week">Semanas</SelectItem><SelectItem value="month">Meses</SelectItem><SelectItem value="year">Anos</SelectItem></SelectContent>
                </Select>
              </FormField>
            </>
          )}
          <FormField label="Início" htmlFor="sub-start" required error={errors.start}>
            <Input id="sub-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </FormField>
          <FormField label="Dias de teste grátis" htmlFor="sub-trial" error={errors.trial}>
            <Input id="sub-trial" inputMode="numeric" value={trialDays} onChange={(e) => setTrialDays(e.target.value.replace(/\D/g, '').slice(0, 3))} />
          </FormField>
          <FormField label="Término (opcional)" htmlFor="sub-end" error={errors.end}>
            <Input id="sub-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </FormField>
          <FormField label="Forma de pagamento" htmlFor="sub-method">
            <MethodSelect id="sub-method" value={method} onChange={setMethod} />
          </FormField>
          <FormField label="Descrição na fatura (opcional)" htmlFor="sub-desc" className="sm:col-span-2">
            <Input id="sub-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="Padrão: produto — plano" />
          </FormField>
          <div className="rounded-lg border bg-muted/30 p-3 text-sm sm:col-span-2" aria-live="polite">
            <p className="font-medium">Próximas cobranças</p>
            {preview.length ? (
              <p className="mt-1 text-muted-foreground tabular">{preview.map((d) => formatDate(d)).join(' · ')}</p>
            ) : (
              <p className="mt-1 text-muted-foreground">Preencha início e frequência para ver a prévia.</p>
            )}
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancelar</Button>
          <Button type="submit" form="subscription-form" loading={create.isPending}>Criar assinatura</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function EditSubscriptionDialog({ subscription, onClose }: { subscription: SubscriptionRow | null; onClose: () => void }) {
  const update = useUpdateSubscription()
  const plans = usePlanOptions(subscription?.company_id ?? null)
  const [planId, setPlanId] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('pix')
  const [endDate, setEndDate] = useState('')
  const [description, setDescription] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!subscription) return
    setPlanId(subscription.plan_id ?? CUSTOM_PLAN)
    setAmount(moneyInput(subscription.amount))
    setMethod((subscription.payment_method ?? 'manual') as PaymentMethod)
    setEndDate(subscription.end_date ?? '')
    setDescription(subscription.description ?? '')
    setNotes(subscription.notes ?? '')
    setError(null)
  }, [subscription])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = parseMoney(amount)
    if (!(value > 0)) return setError('Informe um valor maior que zero.')
    if (endDate && subscription?.start_date && endDate < subscription.start_date) return setError('O término deve ser após o início.')
    try {
      await update.mutateAsync({
        id: subscription!.id!, plan_id: planId === CUSTOM_PLAN || planId === subscription?.plan_id ? null : planId, amount: value,
        payment_method: method, end_date: endDate || null, description, notes,
      })
      toast.success('Assinatura atualizada')
      onClose()
    } catch (err) { setError(getErrorMessage(err)) }
  }

  return (
    <Dialog open={!!subscription} onOpenChange={(o) => !o && !update.isPending && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Editar assinatura</DialogTitle>
          <DialogDescription>{subscription?.customer_name} · as alterações valem para as próximas faturas.</DialogDescription>
        </DialogHeader>
        <form id="edit-subscription-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <FormField label="Plano" htmlFor="es-plan" className="sm:col-span-2" hint="Trocar o plano aplica o valor e a frequência dele a partir do próximo ciclo.">
            <Select value={planId} onValueChange={(v) => { setPlanId(v); const p = plans.data?.find((x) => x.id === v); if (p) setAmount(moneyInput(p.amount)) }}>
              <SelectTrigger id="es-plan"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={CUSTOM_PLAN} disabled={!!subscription?.plan_id}>Personalizado (sem plano)</SelectItem>
                {(plans.data ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name} · {formatCurrency(p.amount)} {frequencyLabel(p.billing_interval as BillingInterval, p.interval_count).toLowerCase()}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Valor por ciclo (R$)" htmlFor="es-amount" required><Input id="es-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
          <FormField label="Forma de pagamento" htmlFor="es-method"><MethodSelect id="es-method" value={method} onChange={setMethod} /></FormField>
          <FormField label="Término (opcional)" htmlFor="es-end"><Input id="es-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></FormField>
          <FormField label="Descrição na fatura" htmlFor="es-desc"><Input id="es-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} /></FormField>
          <FormField label="Observações internas" htmlFor="es-notes" className="sm:col-span-2"><Textarea id="es-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></FormField>
          {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={update.isPending}>Cancelar</Button>
          <Button type="submit" form="edit-subscription-form" loading={update.isPending}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SubscriptionActionDialog({ state, onClose }: { state: { sub: SubscriptionRow; action: 'pause' | 'resume' | 'cancel' } | null; onClose: () => void }) {
  const lifecycle = useSubscriptionLifecycle()
  const [reason, setReason] = useState('')
  const [cancelInvoices, setCancelInvoices] = useState(true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (state) { setReason(''); setCancelInvoices(true); setError(null) } }, [state])
  const action = state?.action
  const titles = { pause: 'Pausar assinatura', resume: 'Retomar assinatura', cancel: 'Cancelar assinatura' }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (action === 'cancel' && reason.trim().length < 3) return setError('Informe o motivo do cancelamento.')
    try {
      await lifecycle.mutateAsync({ id: state!.sub.id!, action: action!, reason: reason.trim() || undefined, cancelOpenInvoices: cancelInvoices })
      toast.success({ pause: 'Assinatura pausada', resume: 'Assinatura retomada', cancel: 'Assinatura cancelada' }[action!])
      onClose()
    } catch (err) { setError(getErrorMessage(err)) }
  }

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && !lifecycle.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{action ? titles[action] : ''}</DialogTitle>
          <DialogDescription>
            {action === 'pause' && 'Nenhuma fatura é gerada enquanto estiver pausada. O período pausado não é cobrado.'}
            {action === 'resume' && 'A próxima cobrança será o primeiro ciclo a partir de hoje.'}
            {action === 'cancel' && 'A assinatura deixa de gerar faturas. Faturas vencidas continuam em aberto como dívida.'}
            {state ? ` Cliente: ${state.sub.customer_name ?? '—'}.` : ''}
          </DialogDescription>
        </DialogHeader>
        <form id="sub-action-form" onSubmit={submit} className="grid gap-3" noValidate>
          {action !== 'resume' && (
            <FormField label={action === 'cancel' ? 'Motivo' : 'Motivo (opcional)'} htmlFor="sa-reason" required={action === 'cancel'}>
              <Textarea id="sa-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
            </FormField>
          )}
          {action === 'cancel' && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={cancelInvoices} onCheckedChange={(v) => setCancelInvoices(v === true)} aria-label="Cancelar faturas futuras sem pagamento" />
              Cancelar também as faturas com vencimento futuro ainda sem pagamento
            </label>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={lifecycle.isPending}>Voltar</Button>
          <Button type="submit" form="sub-action-form" variant={action === 'cancel' ? 'destructive' : 'default'} loading={lifecycle.isPending}>
            {action ? titles[action] : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
