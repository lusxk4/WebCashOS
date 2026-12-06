import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Ban, CircleDollarSign, ExternalLink, Pencil, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useStepUp } from '@/app/step-up'
import { FormField } from '@/components/shared/form-field'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { INVOICE_STATUS, StatusBadge } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/errors'
import { todaySP } from '@/lib/dates'
import { formatCurrency, formatDate, formatDateTime, formatDays } from '@/lib/format'
import {
  GATEWAY_LABELS, PAYMENT_METHOD_LABELS, useAdjustInvoice, useCancelInvoice, useCreateInvoice, useInvoice, useLateCharges, useRefundPayment,
  useRegisterPayment, type InvoiceRow, type Payment, type PaymentMethod,
} from './api'
import { CompanyField, CustomerField, MethodSelect, moneyInput, parseMoney } from './shared'

// ---------------------------------------------------------------------------
// Nova cobrança avulsa
// ---------------------------------------------------------------------------
export function NewInvoiceDialog({ open, onOpenChange, defaultCompanyId, defaultCustomerId, onCreated }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  defaultCompanyId: string | null
  defaultCustomerId?: string
  onCreated?: (id: string) => void
}) {
  const { companiesWith } = useAuth()
  const create = useCreateInvoice()
  const [companyId, setCompanyId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [discount, setDiscount] = useState('')
  const [dueDate, setDueDate] = useState(todaySP())
  const [method, setMethod] = useState<PaymentMethod>('pix')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    const companies = companiesWith('finance.create')
    setCompanyId(defaultCompanyId ?? (companies.length === 1 ? companies[0].company_id : ''))
    setCustomerId(defaultCustomerId ?? '')
    setDescription('')
    setAmount('')
    setDiscount('')
    setDueDate(todaySP())
    setMethod('pix')
    setNotes('')
    setErrors({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultCompanyId, defaultCustomerId])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = parseMoney(amount)
    const disc = discount.trim() ? parseMoney(discount) : 0
    const errs: Record<string, string> = {}
    if (!companyId) errs.company = 'Selecione a empresa'
    if (!customerId) errs.customer = 'Selecione o cliente'
    if (description.trim().length < 2) errs.description = 'Descreva a cobrança'
    if (!(value > 0)) errs.amount = 'Informe um valor maior que zero'
    if (!(disc >= 0) || disc >= value) errs.discount = 'O desconto deve ser menor que o valor'
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) errs.due = 'Informe o vencimento'
    setErrors(errs)
    if (Object.keys(errs).length) return
    try {
      const id = await create.mutateAsync({
        company_id: companyId, customer_id: customerId, description: description.trim(), amount: value, discount: disc,
        due_date: dueDate, payment_method: method, notes: notes.trim() || null,
      })
      toast.success('Cobrança emitida')
      onOpenChange(false)
      onCreated?.(id)
    } catch (err) { toast.error(getErrorMessage(err)) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Nova cobrança</DialogTitle>
          <DialogDescription>Fatura avulsa (fora de uma assinatura). Fica registrada no livro-razão.</DialogDescription>
        </DialogHeader>
        <form id="invoice-form" onSubmit={submit} className="grid max-h-[65vh] gap-4 overflow-y-auto px-0.5 sm:grid-cols-2" noValidate>
          {!defaultCompanyId && <CompanyField permission="finance.create" value={companyId} onChange={(v) => { setCompanyId(v); setCustomerId('') }} error={errors.company} />}
          <CustomerField companyId={companyId || null} value={customerId} onChange={setCustomerId} error={errors.customer} disabled={!!defaultCustomerId} />
          <FormField label="Descrição" htmlFor="inv-desc" required error={errors.description} className="sm:col-span-2">
            <Input id="inv-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="Ex.: Taxa de adesão" />
          </FormField>
          <FormField label="Valor (R$)" htmlFor="inv-amount" required error={errors.amount}>
            <Input id="inv-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
          </FormField>
          <FormField label="Desconto (R$)" htmlFor="inv-discount" error={errors.discount}>
            <Input id="inv-discount" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" />
          </FormField>
          <FormField label="Vencimento" htmlFor="inv-due" required error={errors.due}>
            <Input id="inv-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormField>
          <FormField label="Forma de pagamento" htmlFor="inv-method">
            <MethodSelect id="inv-method" value={method} onChange={setMethod} />
          </FormField>
          <FormField label="Observações" htmlFor="inv-notes" className="sm:col-span-2">
            <Textarea id="inv-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancelar</Button>
          <Button type="submit" form="invoice-form" loading={create.isPending}>Emitir cobrança</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Detalhe da fatura (painel lateral)
// ---------------------------------------------------------------------------
export function InvoiceSheet({ invoiceId, onOpenChange }: { invoiceId: string | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth()
  const q = useInvoice(invoiceId)
  const [paying, setPaying] = useState(false)
  const [refunding, setRefunding] = useState<Payment | null>(null)
  const [canceling, setCanceling] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const inv = q.data?.invoice
  const payments = q.data?.payments ?? []
  const refundedOf = (id: string) => payments.filter((p) => p.refunded_payment_id === id).reduce((s, p) => s + Number(p.amount), 0)
  const open = inv && ['pending', 'partially_paid', 'processing'].includes(inv.status ?? '')
  const unpaid = inv && Number(inv.amount_paid) === 0 && payments.length === 0 && ['pending', 'processing'].includes(inv.status ?? '')

  return (
    <>
      <Sheet open={!!invoiceId} onOpenChange={onOpenChange}>
        <SheetContent className="w-[min(100vw,34rem)]">
          {q.isLoading ? (
            <div className="space-y-3"><Skeleton className="h-7 w-40" /><Skeleton className="h-40" /><Skeleton className="h-24" /></div>
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : !inv ? (
            <EmptyState title="Fatura não encontrada" description="Ela pode ter sido removida ou você não tem acesso." />
          ) : (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle>Fatura #{inv.number}</SheetTitle>
                  <StatusBadge map={INVOICE_STATUS} status={inv.effective_status} />
                </div>
                <SheetDescription className="break-words">{inv.description}</SheetDescription>
              </SheetHeader>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <Item label="Cliente" value={inv.customer_name ? <Link className="font-medium hover:underline" to={`/clientes/${inv.customer_id}`}>{inv.customer_name}</Link> : '—'} />
                <Item label="Empresa" value={inv.company_name} />
                <Item label="Vencimento" value={<span className="tabular">{formatDate(inv.due_date)}{(inv.days_overdue ?? 0) > 0 && <span className="ml-1 text-destructive">({formatDays(inv.days_overdue)} em atraso)</span>}</span>} />
                <Item label="Período" value={inv.period_start ? `${formatDate(inv.period_start)} a ${formatDate(inv.period_end)}` : 'Avulsa'} />
                <Item label="Forma de pagamento" value={PAYMENT_METHOD_LABELS[(inv.payment_method ?? 'manual') as PaymentMethod]} />
                <Item label="Pago em" value={inv.paid_at ? formatDateTime(inv.paid_at) : '—'} />
                {inv.gateway_provider && <Item label="Gateway" value={GATEWAY_LABELS[inv.gateway_provider] ?? inv.gateway_provider} />}
                {inv.gateway_payment_url && <Item label="Link de pagamento" value={<a className="inline-flex items-center gap-1 hover:underline" href={inv.gateway_payment_url} target="_blank" rel="noopener noreferrer">Abrir <ExternalLink className="size-3" /></a>} />}
              </dl>

              <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                <Row label="Valor" value={formatCurrency(inv.amount)} />
                {Number(inv.discount) > 0 && <Row label="Desconto" value={`− ${formatCurrency(inv.discount)}`} />}
                {Number(inv.fine) > 0 && <Row label="Multa" value={formatCurrency(inv.fine)} />}
                {Number(inv.interest) > 0 && <Row label="Juros" value={formatCurrency(inv.interest)} />}
                <Separator className="my-2" />
                <Row label="Total" value={formatCurrency(inv.total)} strong />
                <Row label="Pago" value={formatCurrency(inv.amount_paid)} />
                <Row label="Saldo em aberto" value={formatCurrency(inv.balance)} strong />
              </div>

              <div className="flex flex-wrap gap-2">
                {open && can('finance.create', inv.company_id!) && <Button onClick={() => setPaying(true)}><CircleDollarSign /> Registrar pagamento</Button>}
                {unpaid && can('finance.edit', inv.company_id!) && <Button variant="outline" onClick={() => setAdjusting(true)}><Pencil /> Ajustar</Button>}
                {unpaid && can('finance.delete', inv.company_id!) && <Button variant="outline" onClick={() => setCanceling(true)}><Ban /> Cancelar fatura</Button>}
              </div>
              {inv.status === 'canceled' && <p className="text-sm text-muted-foreground">Cancelada em {formatDateTime(inv.canceled_at)} — {inv.cancel_reason}</p>}

              <div>
                <h3 className="mb-2 text-sm font-semibold">Pagamentos e estornos</h3>
                {payments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhum pagamento registrado.</p>
                ) : (
                  <ul className="divide-y rounded-lg border text-sm">
                    {payments.map((p) => {
                      const available = Number(p.amount) - refundedOf(p.id)
                      return (
                        <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">
                              {p.kind === 'refund' ? 'Estorno' : 'Pagamento'} · <span className="tabular">{formatCurrency(p.amount)}</span>
                              {p.source === 'gateway' && <Badge variant="outline" className="ml-2">{GATEWAY_LABELS[p.gateway_provider ?? ''] ?? p.gateway_provider}</Badge>}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {formatDateTime(p.paid_at)} · {PAYMENT_METHOD_LABELS[p.method as PaymentMethod]}{p.reason ? ` · ${p.reason}` : ''}{p.notes ? ` · ${p.notes}` : ''}
                            </p>
                          </div>
                          {p.kind === 'payment' && available > 0 && can('finance.approve', p.company_id) && (
                            <Button size="sm" variant="ghost" onClick={() => setRefunding(p)}><Undo2 /> Estornar</Button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      {inv && <RegisterPaymentDialog open={paying} onOpenChange={setPaying} invoice={inv} />}
      {inv && refunding && <RefundDialog payment={refunding} available={Number(refunding.amount) - refundedOf(refunding.id)} onClose={() => setRefunding(null)} />}
      {inv && <CancelInvoiceDialog open={canceling} onOpenChange={setCanceling} invoice={inv} />}
      {inv && <AdjustInvoiceDialog open={adjusting} onOpenChange={setAdjusting} invoice={inv} />}
    </>
  )
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{value ?? '—'}</dd>
    </div>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between py-0.5 ${strong ? 'font-semibold' : ''}`}>
      <span className={strong ? '' : 'text-muted-foreground'}>{label}</span>
      <span className="tabular">{value}</span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Registrar pagamento (parcial ou total). Encargos calculados no servidor.
// ---------------------------------------------------------------------------
function RegisterPaymentDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (o: boolean) => void; invoice: InvoiceRow }) {
  const register = useRegisterPayment()
  const [paidOn, setPaidOn] = useState(todaySP())
  const [applyCharges, setApplyCharges] = useState(true)
  const [method, setMethod] = useState<PaymentMethod>('pix')
  const [amount, setAmount] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const overdueOnDate = paidOn > (invoice.due_date ?? '')
  const charges = useLateCharges(invoice.id, paidOn, open && overdueOnDate)
  const extra = applyCharges && overdueOnDate && charges.data && !charges.data.already_applied ? Number(charges.data.fine) + Number(charges.data.interest) : 0
  const balance = Number(invoice.balance) + extra

  useEffect(() => {
    if (!open) return
    setPaidOn(todaySP())
    setApplyCharges(true)
    setMethod(((invoice.payment_method && invoice.payment_method !== 'manual') ? invoice.payment_method : 'pix') as PaymentMethod)
    setNotes('')
    setError(null)
  }, [open, invoice])
  useEffect(() => { if (open) setAmount(moneyInput(balance)) }, [open, balance])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = parseMoney(amount)
    if (!(value > 0)) return setError('Informe um valor maior que zero.')
    if (value > Math.round(balance * 100) / 100) return setError(`O valor não pode passar do saldo (${formatCurrency(balance)}).`)
    if (paidOn > todaySP()) return setError('A data do pagamento não pode ser futura.')
    try {
      await register.mutateAsync({ invoice_id: invoice.id!, amount: value, method, paid_on: paidOn, notes: notes.trim() || null, apply_charges: applyCharges })
      toast.success(value < balance ? 'Pagamento parcial registrado' : 'Pagamento registrado — fatura quitada')
      onOpenChange(false)
    } catch (err) { setError(getErrorMessage(err)) }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !register.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Registrar pagamento</DialogTitle>
          <DialogDescription>Fatura #{invoice.number} · saldo atual {formatCurrency(invoice.balance)}</DialogDescription>
        </DialogHeader>
        <form id="payment-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <FormField label="Data do pagamento" htmlFor="pay-date" required>
            <Input id="pay-date" type="date" max={todaySP()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </FormField>
          <FormField label="Forma" htmlFor="pay-method" required>
            <MethodSelect id="pay-method" value={method} onChange={setMethod} />
          </FormField>
          {overdueOnDate && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm sm:col-span-2">
              {charges.isLoading ? 'Calculando encargos…' : charges.data?.already_applied ? (
                'Encargos de atraso já aplicados nesta fatura.'
              ) : charges.data ? (
                <>
                  <p>Pago com {formatDays(charges.data.days_overdue)} de atraso: multa {formatCurrency(charges.data.fine)} + juros {formatCurrency(charges.data.interest)}.</p>
                  <label className="mt-2 flex items-center gap-2">
                    <Checkbox checked={applyCharges} onCheckedChange={(v) => setApplyCharges(v === true)} aria-label="Cobrar multa e juros" />
                    Cobrar multa e juros
                  </label>
                </>
              ) : null}
            </div>
          )}
          <FormField label="Valor recebido (R$)" htmlFor="pay-amount" required hint={`Saldo com encargos: ${formatCurrency(balance)}. Valores menores ficam como pagamento parcial.`} className="sm:col-span-2">
            <Input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Observações" htmlFor="pay-notes" className="sm:col-span-2">
            <Input id="pay-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="Ex.: comprovante 1234" />
          </FormField>
          {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={register.isPending}>Cancelar</Button>
          <Button type="submit" form="payment-form" loading={register.isPending}>Confirmar recebimento</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Estorno (finance.approve + reautenticação)
// ---------------------------------------------------------------------------
function RefundDialog({ payment, available, onClose }: { payment: Payment; available: number; onClose: () => void }) {
  const { runCritical } = useStepUp()
  const { refund, invalidate } = useRefundPayment()
  const [amount, setAmount] = useState(moneyInput(available))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = parseMoney(amount)
    if (!(value > 0) || value > available) return setError(`Informe um valor entre R$ 0,01 e ${formatCurrency(available)}.`)
    if (reason.trim().length < 5) return setError('Descreva o motivo do estorno (mínimo de 5 caracteres).')
    setBusy(true)
    try {
      const res = await runCritical(() => refund({ payment_id: payment.id, amount: value, reason: reason.trim() }))
      if (res.ok) {
        toast.success('Estorno registrado')
        if (typeof res.gateway_notice === 'string') toast.warning(res.gateway_notice)
        invalidate()
        onClose()
      } else setError(res.message ?? 'Não foi possível estornar.')
    } catch (err) { setError(getErrorMessage(err)) } finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Estornar pagamento</DialogTitle>
          <DialogDescription>
            Pagamento de {formatCurrency(payment.amount)} em {formatDate(payment.paid_at)}. O estorno é um novo lançamento: o pagamento original não é alterado.
            Será pedida a confirmação da sua identidade.
          </DialogDescription>
        </DialogHeader>
        <form id="refund-form" onSubmit={submit} className="grid gap-4" noValidate>
          <FormField label="Valor do estorno (R$)" htmlFor="ref-amount" required hint={`Disponível: ${formatCurrency(available)}`}>
            <Input id="ref-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FormField>
          <FormField label="Motivo" htmlFor="ref-reason" required>
            <Textarea id="ref-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
          </FormField>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button type="submit" form="refund-form" variant="destructive" loading={busy}>Confirmar estorno</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CancelInvoiceDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (o: boolean) => void; invoice: InvoiceRow }) {
  const cancel = useCancelInvoice()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) { setReason(''); setError(null) } }, [open])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (reason.trim().length < 3) return setError('Informe o motivo do cancelamento.')
    try {
      await cancel.mutateAsync({ id: invoice.id!, reason: reason.trim() })
      toast.success('Fatura cancelada')
      onOpenChange(false)
    } catch (err) { setError(getErrorMessage(err)) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !cancel.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Cancelar fatura #{invoice.number}?</DialogTitle>
          <DialogDescription>A fatura deixa de ser cobrada. O cancelamento fica registrado no livro-razão e na linha do tempo do cliente.</DialogDescription>
        </DialogHeader>
        <form id="cancel-invoice-form" onSubmit={submit} className="grid gap-3" noValidate>
          <FormField label="Motivo" htmlFor="ci-reason" required>
            <Textarea id="ci-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
          </FormField>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={cancel.isPending}>Voltar</Button>
          <Button type="submit" form="cancel-invoice-form" variant="destructive" loading={cancel.isPending}>Cancelar fatura</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AdjustInvoiceDialog({ open, onOpenChange, invoice }: { open: boolean; onOpenChange: (o: boolean) => void; invoice: InvoiceRow }) {
  const adjust = useAdjustInvoice()
  const [description, setDescription] = useState('')
  const [discount, setDiscount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setDescription(invoice.description ?? '')
    setDiscount(moneyInput(invoice.discount))
    setDueDate(invoice.due_date ?? '')
    setReason('')
    setError(null)
  }, [open, invoice])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const disc = discount.trim() ? parseMoney(discount) : 0
    if (!(disc >= 0) || disc >= Number(invoice.amount)) return setError('O desconto deve ser menor que o valor da fatura.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return setError('Informe o vencimento.')
    if (reason.trim().length < 3) return setError('Informe o motivo do ajuste.')
    try {
      await adjust.mutateAsync({ id: invoice.id!, reason: reason.trim(), discount: disc, due_date: dueDate, description: description.trim() })
      toast.success('Fatura ajustada')
      onOpenChange(false)
    } catch (err) { setError(getErrorMessage(err)) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !adjust.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Ajustar fatura #{invoice.number}</DialogTitle>
          <DialogDescription>Disponível apenas para faturas sem pagamento. O valor original ({formatCurrency(invoice.amount)}) é preservado.</DialogDescription>
        </DialogHeader>
        <form id="adjust-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <FormField label="Descrição" htmlFor="adj-desc" className="sm:col-span-2"><Input id="adj-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} /></FormField>
          <FormField label="Desconto (R$)" htmlFor="adj-discount"><Input id="adj-discount" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} /></FormField>
          <FormField label="Vencimento" htmlFor="adj-due"><Input id="adj-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></FormField>
          <FormField label="Motivo do ajuste" htmlFor="adj-reason" required className="sm:col-span-2"><Textarea id="adj-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></FormField>
          {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={adjust.isPending}>Cancelar</Button>
          <Button type="submit" form="adjust-form" loading={adjust.isPending}>Salvar ajuste</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function MethodLabel({ method }: { method: string | null | undefined }) {
  return <>{PAYMENT_METHOD_LABELS[(method ?? 'manual') as PaymentMethod] ?? method}</>
}

