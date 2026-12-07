import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Mail, MessageCircle, Plug, RefreshCw, ShieldCheck, Webhook } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { DataTable, FilterSelect, TableToolbar, type Column } from '@/components/shared/data-table'
import { PageHeader } from '@/components/shared/page-header'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { getErrorMessage } from '@/lib/errors'
import { formatDateTime, formatRelative } from '@/lib/format'
import { functionsUrl, supabase } from '@/lib/supabase'
import { ConnectedSystemsSection } from '@/modules/systems/connected-systems-section'

type Provider = 'asaas' | 'stripe' | 'mercadopago' | 'efi'
interface SecretStatus { label: string; configured: boolean; required_secrets: string[]; missing_secrets: string[]; implemented?: boolean }
interface StatusResponse { gateways: Record<Provider, SecretStatus>; channels: Record<'email' | 'whatsapp', SecretStatus> }
interface IntegrationRow { id: string; company_id: string | null; provider: string; enabled: boolean; config: { environment?: string; notes?: string }; last_event_at: string | null; last_error: string | null }
interface WebhookRow { id: string; provider: string; event_type: string | null; company_id: string | null; signature_valid: boolean; status: string; error: string | null; attempts: number; received_at: string; payload: { kind?: string } }

const PROVIDERS: { key: Provider; name: string; reference: string; extra?: string }[] = [
  { key: 'asaas', name: 'Asaas', reference: 'Envie o id da fatura em externalReference ao criar a cobrança.' },
  { key: 'stripe', name: 'Stripe', reference: 'Envie o id da fatura em metadata.invoice_id (PaymentIntent ou Checkout).' },
  { key: 'mercadopago', name: 'Mercado Pago', reference: 'Envie o id da fatura em external_reference. O pagamento é confirmado consultando a API.' },
  { key: 'efi', name: 'Efí (Gerencianet)', reference: 'Use como txid o id da fatura sem hífens.', extra: '?hmac=<EFI_WEBHOOK_TOKEN>&ignorar=' },
]
const STATUS_LABELS: Record<string, { label: string; variant: 'success' | 'secondary' | 'destructive' | 'info' }> = {
  processed: { label: 'Processado', variant: 'success' },
  ignored: { label: 'Ignorado', variant: 'secondary' },
  failed: { label: 'Falhou', variant: 'destructive' },
  received: { label: 'Recebido', variant: 'info' },
}
export const WEBHOOK_REASON_LABELS: Record<string, string> = {
  invoice_not_found: 'Fatura não encontrada', integration_disabled: 'Gateway desativado na empresa',
  duplicate_transaction: 'Transação já registrada', invoice_not_payable: 'Fatura não está em aberto',
  missing_transaction_id: 'Evento sem id de transação', invalid_amount: 'Valor inválido', payment_not_found: 'Pagamento original não encontrado',
  duplicate_refund: 'Estorno já registrado', nothing_to_refund: 'Nada a estornar', unsupported_event: 'Evento não utilizado',
  invalid_signature: 'Assinatura inválida',
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label}
      onClick={() => { void navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }}>
      {done ? <Check /> : <Copy />}
    </Button>
  )
}

export function IntegrationsPage() {
  const { context, can } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const qc = useQueryClient()
  // Alvo das alterações: a empresa selecionada ou, para o CEO sem empresa selecionada, a configuração global.
  const target: string | null | undefined = companyId ?? (context?.is_ceo ? null : undefined)
  const canEdit = target === null ? !!context?.is_ceo : target ? can('integrations.edit', target) : false

  const status = useQuery({
    queryKey: ['integrations', 'status'],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('integration-status', { body: {} })
      if (error) throw error
      return data as StatusResponse
    },
    staleTime: 60_000,
  })
  const rows = useQuery({
    queryKey: ['integrations', 'rows'],
    queryFn: async () => {
      const { data, error } = await supabase.from('integrations').select('id, company_id, provider, enabled, config, last_event_at, last_error')
      if (error) throw error
      return data as unknown as IntegrationRow[]
    },
  })
  const save = useMutation({
    mutationFn: async (v: { provider: string; enabled: boolean; config: Record<string, string | undefined> }) => {
      const { error } = await supabase.rpc('save_integration', { p_company_id: (target ?? null) as string, p_provider: v.provider, p_enabled: v.enabled, p_config: v.config })
      if (error) throw error
    },
    onSuccess: () => { toast.success('Integração atualizada'); void qc.invalidateQueries({ queryKey: ['integrations'] }) },
    onError: (e) => toast.error(getErrorMessage(e)),
  })

  const rowFor = (provider: string) => rows.data?.find((r) => r.provider === provider && (target === null ? r.company_id === null : r.company_id === target))
  const globalRow = (provider: string) => rows.data?.find((r) => r.provider === provider && r.company_id === null)

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Integrações"
        description={target === null ? 'Configuração global (vale para todas as empresas).' : currentCompany ? `Configuração de ${currentCompany.name}.` : 'Selecione uma empresa no topo para alterar a configuração.'}
      />

      <div className="mb-6 rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
        <p className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>Chaves e tokens dos provedores ficam somente nos <strong className="text-foreground">secrets das Edge Functions</strong> (nunca no banco ou no navegador).
          Esta tela mostra apenas se cada secret existe. Sem secrets, a integração aparece como <strong className="text-foreground">Não configurada</strong> e o registro manual de pagamentos continua disponível.</span>
        </p>
      </div>

      <ConnectedSystemsSection companyId={companyId} companyName={currentCompany?.name} />

      <h2 className="mb-3 text-sm font-semibold">Gateways de pagamento</h2>
      <div className="mb-8 grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        {PROVIDERS.map((p) => {
          const st = status.data?.gateways[p.key]
          const row = rowFor(p.key)
          const global = globalRow(p.key)
          const enabled = row ? row.enabled : true
          const blockedGlobally = target !== null && global && !global.enabled
          const url = `${functionsUrl}/payment-webhook/${p.key}${p.extra ?? ''}`
          return (
            <Card key={p.key} data-testid={`gateway-${p.key}`}>
              <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2"><Plug className="size-4 text-muted-foreground" /> {p.name}</CardTitle>
                  <CardDescription>{p.reference}</CardDescription>
                </div>
                {status.isLoading ? <Skeleton className="h-5 w-24" /> : status.error ? <Badge variant="outline">Indisponível</Badge>
                  : st?.configured ? <Badge variant="success" dot>Configurada</Badge> : <Badge variant="secondary" dot>Não configurada</Badge>}
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                {st && !st.configured && (
                  <div className="rounded-md border border-dashed p-3">
                    <p className="text-xs text-muted-foreground">Secrets necessários na Edge Function <code>payment-webhook</code>:</p>
                    <ul className="mt-1.5 space-y-1">
                      {st.missing_secrets.map((s) => (
                        <li key={s} className="flex items-center justify-between gap-2 font-mono text-xs">
                          <span>{s}</span>
                          <CopyButton value={`supabase secrets set ${s}=`} label={`Copiar comando para ${s}`} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div>
                  <Label className="text-xs text-muted-foreground">URL do webhook (cadastre no painel do provedor)</Label>
                  <div className="mt-1 flex items-center gap-1 rounded-md border bg-muted/40 py-1 pr-1 pl-2.5">
                    <code className="min-w-0 flex-1 truncate text-xs">{url}</code>
                    <CopyButton value={url} label="Copiar URL do webhook" />
                  </div>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <label className="flex items-center gap-2.5">
                    <Switch checked={enabled} disabled={!canEdit || save.isPending || rows.isLoading}
                      onCheckedChange={(v) => save.mutate({ provider: p.key, enabled: v, config: { environment: row?.config.environment, notes: row?.config.notes } })}
                      aria-label={`Aceitar confirmações de ${p.name}`} />
                    <span>Aceitar confirmações de pagamento</span>
                  </label>
                  <Select value={row?.config.environment ?? 'none'} disabled={!canEdit || save.isPending}
                    onValueChange={(v) => save.mutate({ provider: p.key, enabled, config: { environment: v === 'none' ? undefined : v, notes: row?.config.notes } })}>
                    <SelectTrigger className="w-full sm:w-44" aria-label={`Ambiente de ${p.name}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Ambiente não informado</SelectItem>
                      <SelectItem value="sandbox">Sandbox (testes)</SelectItem>
                      <SelectItem value="production">Produção</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {!enabled && <p className="text-xs text-warning-foreground dark:text-warning">Confirmações recebidas ficam retidas e podem ser reprocessadas depois de reativar.</p>}
                {blockedGlobally && <p className="text-xs text-destructive">Desativado globalmente pelo CEO: confirmações de todas as empresas ficam retidas.</p>}
                <p className="text-xs text-muted-foreground">
                  Último evento: {(row ?? global)?.last_event_at ? `${formatRelative((row ?? global)!.last_event_at)} (${formatDateTime((row ?? global)!.last_event_at)})` : 'nenhum'}
                  {(row ?? global)?.last_error && <span className="text-destructive"> · último erro: {WEBHOOK_REASON_LABELS[(row ?? global)!.last_error!] ?? (row ?? global)!.last_error}</span>}
                </p>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <h2 className="mb-3 text-sm font-semibold">Canais de notificação</h2>
      <div className="mb-8 grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        {(['email', 'whatsapp'] as const).map((key) => {
          const st = status.data?.channels[key]
          const Icon = key === 'email' ? Mail : MessageCircle
          return (
            <Card key={key}>
              <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2"><Icon className="size-4 text-muted-foreground" /> {key === 'email' ? 'E-mail' : 'WhatsApp'}</CardTitle>
                  <CardDescription>As notificações continuam disponíveis na central interna, em tempo real.</CardDescription>
                </div>
                <Badge variant="secondary" dot>Não configurado</Badge>
              </CardHeader>
              <CardContent className="space-y-2 text-sm text-muted-foreground">
                <p>O envio por {key === 'email' ? 'e-mail' : 'WhatsApp'} ainda não está disponível nesta versão. A estrutura (tipos de notificação e destinatários por permissão) já existe; falta o provedor de envio.</p>
                {st && <p className="text-xs">Secrets previstos: <span className="font-mono">{st.required_secrets.join(', ')}</span></p>}
              </CardContent>
            </Card>
          )
        })}
      </div>

      <WebhookEvents companyId={companyId} />
    </div>
  )
}

function WebhookEvents({ companyId }: { companyId: string | null }) {
  const { can, context } = useAuth()
  const qc = useQueryClient()
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const PAGE = 15
  const events = useQuery({
    queryKey: ['integrations', 'events', companyId, status, page],
    queryFn: async () => {
      let q = supabase.from('webhook_events').select('id, provider, event_type, company_id, signature_valid, status, error, attempts, received_at, payload', { count: 'exact' })
        .order('received_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
      if (companyId) q = q.eq('company_id', companyId)
      if (status) q = q.eq('status', status)
      const { data, error, count } = await q
      if (error) throw error
      return { rows: data as unknown as WebhookRow[], total: count ?? 0 }
    },
  })
  const reprocess = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('reprocess_webhook_event', { p_event_id: id })
      if (error) throw error
      return data as { status: string; reason?: string }
    },
    onSuccess: (r) => {
      if (r.status === 'processed') toast.success('Evento processado')
      else toast.warning(`Evento ${r.status === 'failed' ? 'falhou' : 'ignorado'}: ${WEBHOOK_REASON_LABELS[r.reason ?? ''] ?? r.reason ?? ''}`)
      void qc.invalidateQueries({ queryKey: ['integrations'] })
      void qc.invalidateQueries({ queryKey: ['finance'] })
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const canReprocess = (r: WebhookRow) => r.signature_valid && ['failed', 'ignored'].includes(r.status)
    && ['payment_confirmed', 'payment_refunded', 'payment_processing'].includes(r.payload?.kind ?? '')
    && (r.company_id ? can('integrations.edit', r.company_id) : !!context?.is_ceo)

  const columns: Column<WebhookRow>[] = [
    { key: 'when', header: 'Recebido', className: 'tabular whitespace-nowrap text-muted-foreground', cell: (r) => formatDateTime(r.received_at) },
    { key: 'provider', header: 'Provedor', cell: (r) => PROVIDERS.find((p) => p.key === r.provider)?.name ?? r.provider },
    { key: 'type', header: 'Evento', headClassName: 'hidden md:table-cell', className: 'hidden md:table-cell max-w-[12rem] truncate font-mono text-xs', cell: (r) => r.event_type ?? '—' },
    {
      key: 'status', header: 'Situação',
      cell: (r) => (
        <div className="min-w-0 max-w-[11rem] sm:max-w-xs">
          <Badge variant={STATUS_LABELS[r.status]?.variant ?? 'outline'}>{STATUS_LABELS[r.status]?.label ?? r.status}</Badge>
          {r.error && <p className="mt-0.5 truncate text-xs text-muted-foreground">{WEBHOOK_REASON_LABELS[r.error] ?? r.error}</p>}
        </div>
      ),
    },
    { key: 'attempts', header: 'Tentativas', headClassName: 'hidden sm:table-cell text-right', className: 'hidden sm:table-cell text-right tabular', cell: (r) => r.attempts },
    {
      key: 'actions', header: <span className="sr-only">Ações</span>, className: 'w-10 text-right',
      cell: (r) => canReprocess(r) ? (
        <Button variant="outline" size="sm" onClick={() => reprocess.mutate(r.id)} loading={reprocess.isPending && reprocess.variables === r.id}>
          <RefreshCw /> <span className="hidden sm:inline">Reprocessar</span>
        </Button>
      ) : null,
    },
  ]

  return (
    <Card className="overflow-hidden">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2"><Webhook className="size-4 text-muted-foreground" /> Eventos recebidos</CardTitle>
        <CardDescription>Cada evento é gravado uma única vez por provedor (reentregas são ignoradas). O conteúdo guardado é o evento normalizado, sem dados pessoais do pagador.</CardDescription>
      </CardHeader>
      <TableToolbar>
        <FilterSelect value={status} onChange={(v) => { setStatus(v); setPage(0) }} placeholder="Situação" allLabel="Todas as situações"
          options={Object.entries(STATUS_LABELS).map(([value, s]) => ({ value, label: s.label }))} />
      </TableToolbar>
      {events.error ? <ErrorState error={events.error} onRetry={() => events.refetch()} /> : (
        <DataTable columns={columns} rows={events.data?.rows} isLoading={events.isLoading} rowKey={(r) => r.id}
          total={events.data?.total} page={page} pageSize={PAGE} onPageChange={setPage}
          empty={<EmptyState icon={<Webhook />} title="Nenhum evento recebido" description="Eventos aparecem aqui quando um gateway configurado envia confirmações." />} />
      )}
    </Card>
  )
}
