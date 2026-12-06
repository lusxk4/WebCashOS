import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Archive, ArchiveRestore, ArrowLeft, CalendarDays, CircleDollarSign, FileText, Mail, MessageSquare, Pencil, Phone, PhoneCall,
  RefreshCw, ShieldOff, Sparkles, UserCheck, UserPlus, type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { FormField } from '@/components/shared/form-field'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { CUSTOMER_STATUS, INVOICE_STATUS, StatusBadge, SUBSCRIPTION_STATUS } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/errors'
import { effectiveInvoiceStatus, frequencyLabel, type BillingInterval } from '@/lib/billing'
import { todaySP } from '@/lib/dates'
import { formatCurrency, formatDate, formatDateTime, formatDocument, formatPhone } from '@/lib/format'
import { CustomerFormDialog } from './customer-form-dialog'
import {
  useAddCustomerNote, useCustomer, useCustomerArchive, useCustomerEvents, useCustomerFull, useCustomerInvoices, useCustomerSubscriptions,
} from './api'

const EVENT_ICONS: Record<string, LucideIcon> = {
  created: UserPlus, status_changed: UserCheck, contract_started: CalendarDays, plan_changed: Sparkles, subscription_canceled: ShieldOff,
  subscription_renewed: RefreshCw, invoice_issued: FileText, payment_received: CircleDollarSign, payment_refunded: CircleDollarSign,
  invoice_overdue: FileText, invoice_canceled: FileText, note: MessageSquare, interaction: PhoneCall, updated: Pencil, anonymized: ShieldOff,
}

export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { can } = useAuth()
  const overview = useCustomer(id)
  const full = useCustomerFull(id)
  const [editOpen, setEditOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const archive = useCustomerArchive()

  if (overview.isLoading) return <div className="space-y-4"><Skeleton className="h-16 w-80" /><Skeleton className="h-72" /></div>
  if (overview.error) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
  const c = overview.data
  if (!c) {
    return <EmptyState title="Cliente não encontrado" description="Ele pode ter sido removido ou você não tem acesso a esta empresa."
      action={<Button variant="outline" asChild><Link to="/clientes">Voltar para Clientes</Link></Button>} />
  }
  const companyId = c.company_id!
  const canEdit = can('customers.edit', companyId) && !c.anonymized_at && !c.deleted_at
  const canArchive = can('customers.delete', companyId) && !c.anonymized_at
  const canSubs = can('subscriptions.view', companyId)
  const canFinance = can('finance.view', companyId)

  return (
    <div className="animate-fade-in space-y-6">
      <div className="space-y-4">
        <Link to="/clientes" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" /> Clientes</Link>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h1 className="truncate text-[22px] font-semibold tracking-tight sm:text-2xl">{c.full_name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <StatusBadge map={CUSTOMER_STATUS} status={c.status} />
              {c.deleted_at && <Badge variant="secondary">Arquivado em {formatDate(c.deleted_at)}</Badge>}
              {c.anonymized_at && <Badge variant="outline">Anonimizado (LGPD)</Badge>}
              <span>{c.company_name}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && <Button variant="outline" onClick={() => setEditOpen(true)} disabled={!full.data}><Pencil /> Editar</Button>}
            {canArchive && (
              <Button variant="outline" onClick={() => setArchiveOpen(true)}>{c.deleted_at ? <><ArchiveRestore /> Restaurar</> : <><Archive /> Arquivar</>}</Button>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle>Dados do cliente</CardTitle></CardHeader>
          <CardContent>
            <dl className="space-y-3 text-sm">
              <Info icon={Mail} label="E-mail" value={c.email} />
              <Info icon={Phone} label="Telefone" value={c.phone ? formatPhone(c.phone) : null} />
              <Info icon={FileText} label={c.document_type === 'cnpj' ? 'CNPJ' : 'CPF'} value={c.document ? formatDocument(c.document) : null} />
              <Info icon={Sparkles} label="Produto de interesse" value={c.product_name} />
              <Info icon={CalendarDays} label="Início do contrato" value={c.contract_start_on ? formatDate(c.contract_start_on) : null} />
              <Info icon={UserCheck} label="Responsável" value={c.sales_owner_name} />
              <Info icon={UserPlus} label="Origem" value={c.source} />
              <Info icon={CalendarDays} label="Cadastrado em" value={formatDate(c.created_at)} />
            </dl>
            {full.data?.notes && (
              <div className="mt-4 rounded-lg bg-muted/50 p-3 text-sm whitespace-pre-wrap">{full.data.notes}</div>
            )}
          </CardContent>
        </Card>

        <div className="lg:col-span-2">
          <Tabs defaultValue="timeline">
            <TabsList>
              <TabsTrigger value="timeline">Linha do tempo</TabsTrigger>
              {canSubs && <TabsTrigger value="subscriptions">Assinaturas</TabsTrigger>}
              {canFinance && <TabsTrigger value="invoices">Faturas</TabsTrigger>}
            </TabsList>
            <TabsContent value="timeline" className="mt-4 space-y-4">
              {canEdit && <NoteForm customerId={c.id!} companyId={companyId} />}
              <Timeline customerId={c.id!} />
            </TabsContent>
            {canSubs && <TabsContent value="subscriptions" className="mt-4"><SubscriptionsList customerId={c.id!} /></TabsContent>}
            {canFinance && <TabsContent value="invoices" className="mt-4"><InvoicesList customerId={c.id!} /></TabsContent>}
          </Tabs>
        </div>
      </div>

      <CustomerFormDialog open={editOpen} onOpenChange={setEditOpen} customer={full.data} defaultCompanyId={companyId}
        onSaved={() => { void overview.refetch(); void full.refetch() }} />
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={c.deleted_at ? `Restaurar ${c.full_name}?` : `Arquivar ${c.full_name}?`}
        description={c.deleted_at ? 'O cliente volta para a carteira ativa.' : 'O cliente sai da carteira ativa; faturas, pagamentos e histórico são preservados.'}
        confirmLabel={c.deleted_at ? 'Restaurar' : 'Arquivar'}
        onConfirm={async () => {
          try {
            await archive.mutateAsync({ id: c.id!, restore: !!c.deleted_at })
            toast.success(c.deleted_at ? 'Cliente restaurado' : 'Cliente arquivado')
          } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
    </div>
  )
}

function Info({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string | null | undefined }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className={value ? 'break-words' : 'text-muted-foreground'}>{value || '—'}</dd>
      </div>
    </div>
  )
}

function NoteForm({ customerId, companyId }: { customerId: string; companyId: string }) {
  const add = useAddCustomerNote(customerId, companyId)
  const [type, setType] = useState<'note' | 'interaction'>('note')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const valid = title.trim().length >= 2
  return (
    <Card>
      <CardContent className="pt-5">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!valid) return
            try {
              await add.mutateAsync({ type, title: title.trim(), description: description.trim() || null })
              setTitle(''); setDescription('')
              toast.success(type === 'note' ? 'Nota registrada' : 'Interação registrada')
            } catch (err) { toast.error(getErrorMessage(err)) }
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
            <FormField label="Tipo" htmlFor="ev-type">
              <Select value={type} onValueChange={(v) => setType(v as 'note' | 'interaction')}>
                <SelectTrigger id="ev-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="note">Nota</SelectItem>
                  <SelectItem value="interaction">Interação</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Resumo" htmlFor="ev-title">
              <Input id="ev-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={type === 'note' ? 'Ex.: Pediu proposta do plano anual' : 'Ex.: Ligação de acompanhamento'} />
            </FormField>
          </div>
          <FormField label="Detalhes (opcional)" htmlFor="ev-desc">
            <Textarea id="ev-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} />
          </FormField>
          <div className="flex justify-end">
            <Button type="submit" size="sm" loading={add.isPending} disabled={!valid}>Registrar</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function Timeline({ customerId }: { customerId: string }) {
  const events = useCustomerEvents(customerId)
  if (events.isLoading) return <Skeleton className="h-48" />
  if (events.error) return <ErrorState error={events.error} onRetry={() => events.refetch()} />
  if (!events.data?.length) return <EmptyState title="Sem eventos" />
  return (
    <Card>
      <CardContent className="pt-5">
        <ol className="relative space-y-5 border-l pl-6">
          {events.data.map((e) => {
            const Icon = EVENT_ICONS[e.type] ?? FileText
            const actor = (e.actor as { full_name?: string } | null)?.full_name
            return (
              <li key={e.id} className="relative">
                <span className="absolute top-0 -left-[37px] flex size-6 items-center justify-center rounded-full border bg-card text-muted-foreground">
                  <Icon className="size-3.5" />
                </span>
                <p className="text-sm font-medium">{e.title}</p>
                {e.description && <p className="mt-0.5 text-sm whitespace-pre-wrap text-muted-foreground">{e.description}</p>}
                <p className="mt-0.5 text-xs text-muted-foreground"><span className="tabular">{formatDateTime(e.occurred_at)}</span>{actor ? ` · ${actor}` : ''}</p>
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}

function SubscriptionsList({ customerId }: { customerId: string }) {
  const subs = useCustomerSubscriptions(customerId, true)
  if (subs.isLoading) return <Skeleton className="h-32" />
  if (subs.error) return <ErrorState error={subs.error} onRetry={() => subs.refetch()} />
  if (!subs.data?.length) return <EmptyState icon={<RefreshCw />} title="Nenhuma assinatura" description="As assinaturas deste cliente aparecem aqui." />
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader><TableRow><TableHead>Plano</TableHead><TableHead>Frequência</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Próxima cobrança</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
        <TableBody>
          {subs.data.map((s) => (
            <TableRow key={s.id}>
              <TableCell>{(s.plan as { name?: string } | null)?.name ?? s.description ?? (s.product as { name?: string } | null)?.name ?? 'Assinatura'}</TableCell>
              <TableCell>{frequencyLabel(s.billing_interval as BillingInterval, s.interval_count)}</TableCell>
              <TableCell className="text-right tabular">{formatCurrency(s.amount)}</TableCell>
              <TableCell className="tabular">{s.status === 'canceled' ? '—' : formatDate(s.next_billing_date)}</TableCell>
              <TableCell><StatusBadge map={SUBSCRIPTION_STATUS} status={s.status} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  )
}

function InvoicesList({ customerId }: { customerId: string }) {
  const inv = useCustomerInvoices(customerId, true)
  const today = todaySP()
  if (inv.isLoading) return <Skeleton className="h-32" />
  if (inv.error) return <ErrorState error={inv.error} onRetry={() => inv.refetch()} />
  if (!inv.data?.length) return <EmptyState icon={<FileText />} title="Nenhuma fatura" description="As faturas deste cliente aparecem aqui." />
  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-2"><CardDescription>Últimas 100 faturas</CardDescription></CardHeader>
      <Table>
        <TableHeader><TableRow><TableHead>Nº</TableHead><TableHead>Descrição</TableHead><TableHead>Vencimento</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Pago</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
        <TableBody>
          {inv.data.map((i) => (
            <TableRow key={i.id}>
              <TableCell className="tabular">{i.number}</TableCell>
              <TableCell className="max-w-48 truncate">{i.description}</TableCell>
              <TableCell className="tabular">{formatDate(i.due_date)}</TableCell>
              <TableCell className="text-right tabular">{formatCurrency(i.total)}</TableCell>
              <TableCell className="text-right tabular">{formatCurrency(i.amount_paid)}</TableCell>
              <TableCell><StatusBadge map={INVOICE_STATUS} status={effectiveInvoiceStatus(i.status as never, i.due_date, today)} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  )
}
