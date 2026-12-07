import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Ban, CalendarClock, CalendarDays, CheckCircle2, CreditCard, FileSignature, Gift, KeyRound, Link2, MoreHorizontal,
  Pencil, Play, Plus, RefreshCw, RotateCcw, Sparkles, Trash2, UserRound, Users, type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useStepUp } from '@/app/step-up'
import { FormField } from '@/components/shared/form-field'
import { INVOICE_STATUS, StatusBadge } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { effectiveInvoiceStatus } from '@/lib/billing'
import { todaySP } from '@/lib/dates'
import { getErrorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, formatDateTime, formatPhone, formatRelative, onlyDigits } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import { PasswordRevealDialog } from './account-dialogs'
import {
  ACCOUNT_STATUS, ACTION_LABELS, planLabel, retryCommand, runSystemCommand, useConnectedSystems, useExternalAccount, useInvalidateSystems,
  useSystemCommands, TEAM_STATUS, type ConnectedSystem, type ExternalAccount, type SystemAction, type TeamMember,
} from './api'

type Dialogs = SystemAction | null
interface InvoiceTarget { id: string; number: number; total: number | null; due_date: string }

const BILLING_LABELS: Record<string, string> = {
  nome: 'Nome', razao_social: 'Razão social', cpf_cnpj: 'CPF/CNPJ', document: 'Documento', email: 'E-mail', telefone: 'Telefone',
  cep: 'CEP', logradouro: 'Endereço', endereco: 'Endereço', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro',
  cidade: 'Cidade', uf: 'UF', estado: 'UF',
}

function useAccountInvoices(customerId: string, systemId: string | undefined) {
  return useQuery({
    queryKey: ['systems', 'invoices', customerId, systemId],
    enabled: !!systemId,
    queryFn: async () => {
      const { data, error } = await supabase.from('invoices')
        .select('id, number, description, due_date, total, amount_paid, status, paid_at, payment_method, gateway_payment_url, cancel_reason')
        .eq('customer_id', customerId).eq('external_system_id', systemId!).order('due_date', { ascending: false }).limit(60)
      if (error) throw error
      return data
    },
  })
}

/** Conta do cliente no sistema conectado (ex.: BookWeb): dados espelhados + ações executadas no sistema. */
export function ExternalAccountCard({ customerId, companyId, customerName, readOnly }: {
  customerId: string
  companyId: string
  customerName: string
  readOnly?: boolean
}) {
  const { can } = useAuth()
  const account = useExternalAccount(customerId)
  const systems = useConnectedSystems(companyId)
  const system = systems.data?.find((s) => s.id === account.data?.system_id) ?? systems.data?.[0]

  if (account.isLoading || systems.isLoading) return <Skeleton className="h-40" />
  if (!system) return null
  if (!account.data) return null
  return <AccountDetails account={account.data} system={system} customerId={customerId} customerName={customerName}
    readOnly={readOnly || system.status === 'disabled'} can={(p) => can(p, companyId)} />
}

function AccountDetails({ account, system, customerId, customerName, readOnly, can }: {
  account: ExternalAccount
  system: ConnectedSystem
  customerId: string
  customerName: string
  readOnly?: boolean
  can: (perm: string) => boolean
}) {
  const invalidate = useInvalidateSystems()
  const { runCritical } = useStepUp()
  const [dialog, setDialog] = useState<Dialogs>(null)
  const [invoiceTarget, setInvoiceTarget] = useState<InvoiceTarget | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [password, setPassword] = useState<string | null>(null)
  const invoices = useAccountInvoices(customerId, system.id)
  const today = todaySP()
  const deleted = account.status === 'deleted'
  const st = ACCOUNT_STATUS[account.status] ?? { label: account.status, variant: 'outline' as const }
  const canSubs = can('subscriptions.edit') && !readOnly && !deleted
  const canEdit = can('customers.edit') && !readOnly && !deleted
  const canFinanceCreate = can('finance.create') && !readOnly && !deleted
  const canFinanceDelete = can('finance.delete') && !readOnly && !deleted
  const canDelete = can('customers.delete') && !readOnly && !deleted

  const run = async (action: SystemAction, payload: Record<string, unknown> = {}, confirm?: string, opts?: { success?: string }) => {
    setBusy(action)
    try {
      const r = await runCritical(() => runSystemCommand({ systemId: system.id, action, customerId, payload, confirm }))
      invalidate()
      if (!r.ok) { toast.error(r.message ?? 'Não foi possível concluir.'); return false }
      if (r.warning) toast.warning(r.warning)
      toast.success(opts?.success ?? `${ACTION_LABELS[action]}: feito no ${system.name}`)
      if (r.password) setPassword(r.password)
      return true
    } catch (e) {
      toast.error(getErrorMessage(e))
      return false
    } finally {
      setBusy(null)
    }
  }

  const autoDebit = account.auto_debit ?? {}
  const billingEntries = Object.entries(account.billing ?? {}).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object')

  return (
    <Card data-testid="external-account">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Link2 className="size-4 text-muted-foreground" /> Conta no {system.name}
            <Badge variant={st.variant} dot>{st.label}</Badge>
            {account.courtesy && <Badge variant="info">Cortesia</Badge>}
          </CardTitle>
          <CardDescription>
            Sincronizado {formatRelative(account.synced_at)}{account.external_status ? ` · status no sistema: ${account.external_status}` : ''}
          </CardDescription>
        </div>
        {!readOnly && !deleted && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" loading={!!busy}><MoreHorizontal /> Ações</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>Executar no {system.name}</DropdownMenuLabel>
              {canEdit && <DropdownMenuItem onSelect={() => setDialog('update_account')}><Pencil /> Editar dados de acesso</DropdownMenuItem>}
              {canEdit && <DropdownMenuItem onSelect={() => setDialog('reset_password')}><KeyRound /> Redefinir senha</DropdownMenuItem>}
              {canSubs && <DropdownMenuItem onSelect={() => setDialog('change_plan')}><Sparkles /> Trocar plano</DropdownMenuItem>}
              {canSubs && <DropdownMenuItem onSelect={() => setDialog('set_courtesy')}><Gift /> Cortesia</DropdownMenuItem>}
              {canSubs && <DropdownMenuItem onSelect={() => setDialog('set_free_months')}><CalendarDays /> Meses grátis</DropdownMenuItem>}
              {canSubs && <DropdownMenuItem onSelect={() => setDialog('set_dates')}><CalendarClock /> Teste e vencimento</DropdownMenuItem>}
              {canSubs && <DropdownMenuItem onSelect={() => setDialog('set_status')}>
                {account.status === 'suspended' || account.status === 'canceled' ? <><Play /> Reativar</> : <><Ban /> Suspender ou cancelar</>}
              </DropdownMenuItem>}
              {canFinanceCreate && <DropdownMenuItem onSelect={() => void run('generate_invoice', {}, undefined, { success: 'Cobrança solicitada' })}><Plus /> Gerar próxima cobrança</DropdownMenuItem>}
              {can('customers.edit') && <DropdownMenuItem onSelect={() => void run('sync_account', {}, undefined, { success: 'Conta sincronizada' })}><RefreshCw /> Sincronizar agora</DropdownMenuItem>}
              {canDelete && (<>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDialog('delete_account')}><Trash2 /> Excluir conta</DropdownMenuItem>
              </>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Field icon={Sparkles} label="Plano" value={account.plan_name || account.plan_code ? `${account.plan_name ?? account.plan_code}${account.plan_price ? ` · ${formatCurrency(account.plan_price)}/mês` : ''}` : null} />
          <Field icon={CalendarDays} label="Próximo vencimento" value={account.next_due_date ? formatDate(account.next_due_date) : null}
            extra={account.due_day ? `todo dia ${account.due_day}` : undefined} />
          <Field icon={CalendarClock} label="Teste até" value={account.trial_ends_on ? formatDate(account.trial_ends_on) : null} />
          <Field icon={Gift} label="Meses grátis" value={account.free_months ? String(account.free_months) : null} />
          <Field icon={UserRound} label="E-mail de acesso" value={account.email} />
          <Field icon={UserRound} label="Negócio" value={account.business_name} />
          <Field icon={CreditCard} label="Débito automático" value={autoDebit.status ? `${autoDebit.status}${autoDebit.brand ? ` · ${autoDebit.brand}` : ''}${autoDebit.last4 ? ` final ${autoDebit.last4}` : ''}` : null}
            extra={autoDebit.next_at ? `próximo em ${formatDate(autoDebit.next_at)}` : undefined} />
          <Field icon={FileSignature} label="Termo de adesão" value={account.signed_term_at ? `Assinado em ${formatDate(account.signed_term_at)}` : 'Não assinado'}
            extra={account.term_version ? `versão ${account.term_version}` : undefined} />
          <Field icon={CalendarDays} label="Conta criada em" value={account.account_created_at ? formatDate(account.account_created_at) : null} />
          <Field icon={CalendarDays} label="Último acesso" value={account.last_access_at ? formatDateTime(account.last_access_at) : null} />
          {account.suspended_at && <Field icon={Ban} label="Suspensa em" value={formatDate(account.suspended_at)} />}
          {account.cancel_requested_at && <Field icon={Ban} label="Cancelamento pedido em" value={formatDate(account.cancel_requested_at)} />}
          {account.team_members !== null && !account.team?.length && <Field icon={Users} label="Equipe" value={`${account.team_members} membro(s)`} />}
          {(account.referral?.code || account.referral?.referred_by) && (
            <Field icon={Gift} label="Indicação" value={account.referral.code ? `Código ${account.referral.code}` : null}
              extra={[account.referral.referred_by ? `indicado por ${account.referral.referred_by}` : '', account.referral.referrals_count ? `${account.referral.referrals_count} indicação(ões)` : ''].filter(Boolean).join(' · ') || undefined} />
          )}
        </dl>

        {billingEntries.length > 0 && (
          <div className="rounded-lg bg-muted/40 p-3 text-sm">
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Dados de cobrança</p>
            <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {billingEntries.map(([k, v]) => (
                <p key={k} className="min-w-0 truncate"><span className="text-muted-foreground">{BILLING_LABELS[k] ?? k}:</span> {k.includes('telefone') ? formatPhone(String(v)) : String(v)}</p>
              ))}
            </div>
          </div>
        )}

        <TeamSection team={account.team ?? []} count={account.team_members} systemName={system.name} />

        <div>
          <p className="mb-2 text-sm font-medium">Cobranças no {system.name}</p>
          {invoices.isLoading ? <Skeleton className="h-24" /> : !invoices.data?.length ? (
            <p className="text-sm text-muted-foreground">Nenhuma cobrança com valor.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader><TableRow><TableHead>Vencimento</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Status</TableHead><TableHead className="hidden md:table-cell">Detalhe</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
                <TableBody>
                  {invoices.data.map((i) => {
                    const open = ['pending', 'partially_paid', 'processing'].includes(i.status)
                    return (
                      <TableRow key={i.id}>
                        <TableCell className="tabular whitespace-nowrap">{formatDate(i.due_date)}</TableCell>
                        <TableCell className="text-right tabular">{formatCurrency(i.total)}</TableCell>
                        <TableCell><StatusBadge map={INVOICE_STATUS} status={effectiveInvoiceStatus(i.status as never, i.due_date, today)} /></TableCell>
                        <TableCell className="hidden max-w-56 truncate text-xs text-muted-foreground md:table-cell">
                          {i.status === 'paid' && i.paid_at ? `Pago em ${formatDate(i.paid_at)}` : i.cancel_reason ?? (i.gateway_payment_url ? <a className="text-primary underline" href={i.gateway_payment_url} target="_blank" rel="noreferrer noopener">Link de pagamento</a> : '')}
                        </TableCell>
                        <TableCell className="text-right">
                          {open && (canFinanceCreate || canFinanceDelete) && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Ações da cobrança ${i.number}`}><MoreHorizontal /></Button></DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {canFinanceCreate && <DropdownMenuItem onSelect={() => { setInvoiceTarget(i); setDialog('confirm_payment') }}><CheckCircle2 /> Confirmar pagamento</DropdownMenuItem>}
                                {canFinanceDelete && <DropdownMenuItem onSelect={() => { setInvoiceTarget(i); setDialog('waive_invoice') }}><Gift /> Isentar</DropdownMenuItem>}
                                {canFinanceDelete && <DropdownMenuItem onSelect={() => { setInvoiceTarget(i); setDialog('cancel_invoice') }}><Ban /> Cancelar</DropdownMenuItem>}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>

        <CommandHistory customerId={customerId} systemName={system.name} />
      </CardContent>

      <ActionDialog action={dialog} onClose={() => { setDialog(null); setInvoiceTarget(null) }} account={account} system={system}
        customerName={customerName} invoice={invoiceTarget} busy={!!busy}
        onRun={async (action, payload, confirm) => {
          const ok = await run(action, payload, confirm)
          if (ok) { setDialog(null); setInvoiceTarget(null) }
        }} />
      <PasswordRevealDialog password={password} email={account.email} systemName={system.name} onClose={() => setPassword(null)} />
    </Card>
  )
}

/** Funcionários com login próprio na conta (ex.: profissionais de uma conta MAX). */
function TeamSection({ team, count, systemName }: { team: TeamMember[]; count: number | null; systemName: string }) {
  const [showRemoved, setShowRemoved] = useState(false)
  const removed = team.filter((m) => m.status === 'removed').length
  const visible = showRemoved ? team : team.filter((m) => m.status !== 'removed')
  if (!team.length && !count) return null
  return (
    <div data-testid="external-team">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Users className="size-4 text-muted-foreground" /> Equipe no {systemName}
          <Badge variant="secondary">{team.length ? team.length - removed : count}</Badge>
        </p>
        {removed > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setShowRemoved((v) => !v)}>
            {showRemoved ? 'Ocultar removidos' : `Mostrar removidos (${removed})`}
          </Button>
        )}
      </div>
      {!team.length ? (
        <p className="text-sm text-muted-foreground">A lista de funcionários chega na próxima sincronização desta conta.</p>
      ) : !visible.length ? (
        <p className="text-sm text-muted-foreground">Nenhum funcionário ativo.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Funcionário</TableHead>
                <TableHead className="hidden md:table-cell">Telefone</TableHead>
                <TableHead className="hidden lg:table-cell">Filiais</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="hidden sm:table-cell">Último acesso</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((m, idx) => {
                const st = m.status ? TEAM_STATUS[m.status] : null
                const branches = m.branches?.length ? m.branches : m.branch ? [m.branch] : []
                return (
                  <TableRow key={m.external_id ?? `${m.email}-${idx}`} className={m.status === 'removed' ? 'opacity-60' : undefined}>
                    <TableCell className="min-w-44">
                      <p className="font-medium">{m.name || m.email}</p>
                      {m.name && m.email && <p className="text-xs text-muted-foreground">{m.email}</p>}
                      {m.role && <p className="text-xs text-muted-foreground">{m.role}</p>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">{m.phone ? formatPhone(m.phone) : '—'}</TableCell>
                    <TableCell className="hidden max-w-56 lg:table-cell">
                      {branches.length ? (
                        <span className="text-sm">{m.branch ?? branches[0]}
                          {branches.filter((b) => b !== (m.branch ?? branches[0])).length > 0 && (
                            <span className="text-xs text-muted-foreground"> + {branches.filter((b) => b !== (m.branch ?? branches[0])).join(', ')}</span>
                          )}
                        </span>
                      ) : '—'}
                    </TableCell>
                    <TableCell>{st ? <Badge variant={st.variant}>{st.label}</Badge> : '—'}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground sm:table-cell">
                      {m.last_access_at ? formatRelative(m.last_access_at) : m.status === 'invited' && m.invited_at ? `Convidado ${formatRelative(m.invited_at)}` : 'Nunca acessou'}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}

function Field({ icon: Icon, label, value, extra }: { icon: LucideIcon; label: string; value: string | null | undefined; extra?: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className={value ? 'break-words' : 'text-muted-foreground'}>{value || '—'}</dd>
        {extra && <dd className="text-xs text-muted-foreground">{extra}</dd>}
      </div>
    </div>
  )
}

function ActionDialog({ action, onClose, account, system, customerName, invoice, busy, onRun }: {
  action: Dialogs
  onClose: () => void
  account: ExternalAccount
  system: ConnectedSystem
  customerName: string
  invoice: InvoiceTarget | null
  busy: boolean
  onRun: (action: SystemAction, payload: Record<string, unknown>, confirm?: string) => Promise<void>
}) {
  const [v, setV] = useState<Record<string, string>>({})
  const [courtesy, setCourtesy] = useState(account.courtesy)
  const key = `${action}-${invoice?.id ?? ''}`
  const [lastKey, setLastKey] = useState('')
  if (action && key !== lastKey) {
    setLastKey(key)
    setCourtesy(account.courtesy)
    setV({
      plan_code: account.plan_code ?? '', months: String(account.free_months ?? 0), trial_ends_on: account.trial_ends_on ?? '',
      next_due_date: account.next_due_date ?? '', status: account.status === 'suspended' || account.status === 'canceled' ? 'active' : 'suspended',
      email: account.email ?? '', name: customerName, method: 'pix',
    })
  }
  const set = (k: string, val: string) => setV((s) => ({ ...s, [k]: val }))
  const plans = system.capabilities?.plans ?? []
  if (!action || ['generate_invoice', 'sync_account', 'sync_all', 'ping', 'create_account'].includes(action)) return null

  let title = ACTION_LABELS[action]
  let description: React.ReactNode = `A alteração é feita no ${system.name} e o WebCash é atualizado em seguida.`
  let body: React.ReactNode = null
  let submit: () => Promise<void> = async () => {}
  let destructive = false
  let disabled = false

  switch (action) {
    case 'update_account':
      body = (
        <div className="grid gap-3">
          <FormField label="Nome" htmlFor="ax-name"><Input id="ax-name" value={v.name ?? ''} onChange={(e) => set('name', e.target.value)} maxLength={160} /></FormField>
          <FormField label="E-mail de acesso" htmlFor="ax-email" hint="Muda o login do cliente"><Input id="ax-email" type="email" value={v.email ?? ''} onChange={(e) => set('email', e.target.value)} /></FormField>
          <FormField label="WhatsApp" htmlFor="ax-phone" hint="Deixe vazio para não alterar"><Input id="ax-phone" inputMode="tel" value={v.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></FormField>
          <FormField label="Nome do negócio" htmlFor="ax-business" hint="Deixe vazio para não alterar"><Input id="ax-business" value={v.business_name ?? ''} onChange={(e) => set('business_name', e.target.value)} maxLength={160} /></FormField>
        </div>
      )
      submit = () => {
        const p: Record<string, unknown> = {}
        if (v.name?.trim() && v.name.trim() !== customerName) p.name = v.name.trim()
        if (v.email?.trim() && v.email.trim().toLowerCase() !== (account.email ?? '')) p.email = v.email.trim().toLowerCase()
        if (v.phone?.trim()) p.phone = onlyDigits(v.phone)
        if (v.business_name?.trim()) p.business_name = v.business_name.trim()
        return onRun(action, p)
      }
      break
    case 'reset_password':
      description = `Gera uma nova senha provisória no ${system.name}. A senha atual deixa de funcionar e a nova aparece aqui uma única vez.`
      submit = () => onRun(action, {})
      break
    case 'change_plan':
      body = plans.length ? (
        <FormField label="Novo plano" htmlFor="ax-plan">
          <Select value={v.plan_code || undefined} onValueChange={(x) => set('plan_code', x)}>
            <SelectTrigger id="ax-plan"><SelectValue placeholder="Escolha" /></SelectTrigger>
            <SelectContent>{plans.map((p) => <SelectItem key={p.code} value={p.code}>{planLabel(p)}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
      ) : (
        <FormField label="Código do plano" htmlFor="ax-plan" hint="Teste a conexão em Integrações para listar os planos">
          <Input id="ax-plan" value={v.plan_code ?? ''} onChange={(e) => set('plan_code', e.target.value)} />
        </FormField>
      )
      disabled = !v.plan_code || v.plan_code === account.plan_code
      submit = () => onRun(action, { plan_code: v.plan_code })
      break
    case 'set_courtesy':
      body = (
        <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
          <span><span className="font-medium">Conta cortesia</span><br /><span className="text-muted-foreground">Cortesia não gera cobranças.</span></span>
          <Switch checked={courtesy} onCheckedChange={setCourtesy} aria-label="Conta cortesia" />
        </label>
      )
      disabled = courtesy === account.courtesy
      submit = () => onRun(action, { courtesy })
      break
    case 'set_free_months':
      body = (
        <FormField label="Meses grátis" htmlFor="ax-months" hint="Quantidade de mensalidades sem cobrança (0 a 36)">
          <Input id="ax-months" inputMode="numeric" value={v.months ?? ''} onChange={(e) => set('months', e.target.value.replace(/\D/g, '').slice(0, 2))} />
        </FormField>
      )
      disabled = v.months === '' || Number(v.months) > 36
      submit = () => onRun(action, { months: Number(v.months) })
      break
    case 'set_dates':
      body = (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Teste até" htmlFor="ax-trial"><Input id="ax-trial" type="date" value={v.trial_ends_on ?? ''} onChange={(e) => set('trial_ends_on', e.target.value)} /></FormField>
          <FormField label="Próximo vencimento" htmlFor="ax-next"><Input id="ax-next" type="date" value={v.next_due_date ?? ''} onChange={(e) => set('next_due_date', e.target.value)} /></FormField>
        </div>
      )
      submit = () => {
        const p: Record<string, unknown> = {}
        if (v.trial_ends_on && v.trial_ends_on !== account.trial_ends_on) p.trial_ends_on = v.trial_ends_on
        if (v.next_due_date && v.next_due_date !== account.next_due_date) p.next_due_date = v.next_due_date
        return onRun(action, p)
      }
      break
    case 'set_status':
      title = 'Status da conta'
      body = (
        <div className="grid gap-3">
          <FormField label="Novo status" htmlFor="ax-status">
            <Select value={v.status} onValueChange={(x) => set('status', x)}>
              <SelectTrigger id="ax-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Ativa (reativar acesso)</SelectItem>
                <SelectItem value="suspended">Suspensa (bloqueia o acesso)</SelectItem>
                <SelectItem value="canceled">Cancelada (encerra a assinatura)</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Motivo (opcional)" htmlFor="ax-reason"><Textarea id="ax-reason" rows={2} value={v.reason ?? ''} onChange={(e) => set('reason', e.target.value)} maxLength={500} /></FormField>
        </div>
      )
      destructive = v.status !== 'active'
      submit = () => onRun(action, { status: v.status, reason: v.reason?.trim() || undefined })
      break
    case 'delete_account':
      title = `Excluir a conta no ${system.name}?`
      destructive = true
      description = 'O login e os dados da conta são apagados no sistema. No WebCash o cliente, as faturas e os pagamentos continuam guardados como histórico. Não dá para desfazer.'
      body = (
        <FormField label={`Digite ${account.email ?? 'o e-mail da conta'} para confirmar`} htmlFor="ax-confirm">
          <Input id="ax-confirm" autoComplete="off" value={v.confirm ?? ''} onChange={(e) => set('confirm', e.target.value)} />
        </FormField>
      )
      disabled = (v.confirm ?? '').trim().toLowerCase() !== (account.email ?? '').toLowerCase()
      submit = () => onRun(action, {}, v.confirm?.trim())
      break
    case 'confirm_payment':
      title = 'Confirmar pagamento'
      description = invoice ? `Dar baixa na cobrança de ${formatCurrency(invoice.total)} com vencimento em ${formatDate(invoice.due_date)}. O ${system.name} reativa o acesso se estiver bloqueado.` : ''
      body = (
        <div className="grid gap-3">
          <FormField label="Forma de pagamento" htmlFor="ax-method">
            <Select value={v.method} onValueChange={(x) => set('method', x)}>
              <SelectTrigger id="ax-method"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pix">Pix</SelectItem><SelectItem value="boleto">Boleto</SelectItem>
                <SelectItem value="credit_card">Cartão</SelectItem><SelectItem value="manual">Dinheiro / outro</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Observação (opcional)" htmlFor="ax-note"><Input id="ax-note" value={v.note ?? ''} onChange={(e) => set('note', e.target.value)} maxLength={500} /></FormField>
        </div>
      )
      submit = () => onRun(action, { invoice_id: invoice?.id, method: v.method, note: v.note?.trim() || undefined })
      break
    case 'waive_invoice':
    case 'cancel_invoice':
      title = action === 'waive_invoice' ? 'Isentar cobrança' : 'Cancelar cobrança'
      destructive = action === 'cancel_invoice'
      description = invoice ? `Cobrança de ${formatCurrency(invoice.total)} com vencimento em ${formatDate(invoice.due_date)}.` : ''
      body = (
        <FormField label="Motivo" htmlFor="ax-reason2" required>
          <Textarea id="ax-reason2" rows={2} value={v.reason ?? ''} onChange={(e) => set('reason', e.target.value)} maxLength={500} />
        </FormField>
      )
      disabled = (v.reason ?? '').trim().length < 3
      submit = () => onRun(action, { invoice_id: invoice?.id, reason: v.reason?.trim() })
      break
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Voltar</Button>
          <Button variant={destructive ? 'destructive' : 'default'} loading={busy} disabled={disabled} onClick={() => void submit()}>Confirmar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const CMD_STATUS: Record<string, { label: string; variant: 'success' | 'destructive' | 'info' | 'secondary' }> = {
  succeeded: { label: 'Feito', variant: 'success' }, failed: { label: 'Falhou', variant: 'destructive' },
  sending: { label: 'Enviando', variant: 'info' }, pending: { label: 'Pendente', variant: 'secondary' },
}

export function CommandHistory({ customerId, systemId, systemName }: { customerId?: string; systemId?: string; systemName: string }) {
  const cmds = useSystemCommands({ customerId, systemId }, 10)
  const invalidate = useInvalidateSystems()
  const [retrying, setRetrying] = useState<string | null>(null)
  if (cmds.isLoading) return <Skeleton className="h-16" />
  if (!cmds.data?.length) return null
  return (
    <div>
      <p className="mb-2 text-sm font-medium">Ações enviadas ao {systemName}</p>
      <ul className="divide-y rounded-lg border text-sm">
        {cmds.data.map((c) => {
          const s = CMD_STATUS[c.status] ?? CMD_STATUS.pending
          return (
            <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{ACTION_LABELS[c.action] ?? c.action}</span><Badge variant={s.variant}>{s.label}</Badge></p>
                <p className="truncate text-xs text-muted-foreground">
                  {formatDateTime(c.created_at)}{c.requester?.full_name ? ` · ${c.requester.full_name}` : ''}{c.error ? ` · ${c.error}` : ''}
                </p>
              </div>
              {c.status === 'failed' && c.action !== 'create_account' && c.action !== 'reset_password' && (
                <Button variant="outline" size="sm" loading={retrying === c.id} onClick={async () => {
                  setRetrying(c.id)
                  try {
                    const r = await retryCommand(c.id)
                    if (r.ok) toast.success('Reenviado com sucesso'); else toast.error(r.message ?? 'Falhou de novo')
                  } catch (e) { toast.error(getErrorMessage(e)) } finally { setRetrying(null); invalidate() }
                }}><RotateCcw /> Reenviar</Button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
