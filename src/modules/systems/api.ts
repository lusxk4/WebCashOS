import { FunctionsHttpError } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { StepUpResult } from '@/lib/errors'

export const SYSTEM_COLUMNS = 'id, company_id, name, kind, base_url, status, secret_hint, product_id, capabilities, last_event_at, last_command_at, last_sync_at, last_error, created_at'

export interface SystemPlan { code: string; name?: string; price_cents?: number }
export interface ConnectedSystem {
  id: string
  company_id: string
  name: string
  kind: string
  base_url: string
  status: 'pending' | 'active' | 'error' | 'disabled'
  secret_hint: string | null
  product_id: string | null
  capabilities: { plans?: SystemPlan[]; version?: string; system?: string; actions?: string[] }
  last_event_at: string | null
  last_command_at: string | null
  last_sync_at: string | null
  last_error: string | null
  created_at: string
}

export type SystemAction =
  | 'ping' | 'create_account' | 'update_account' | 'change_plan' | 'set_status' | 'set_courtesy' | 'set_free_months'
  | 'set_dates' | 'reset_password' | 'delete_account' | 'confirm_payment' | 'waive_invoice' | 'cancel_invoice'
  | 'generate_invoice' | 'sync_account' | 'sync_all'

export const ACTION_LABELS: Record<SystemAction, string> = {
  ping: 'Testar conexão', create_account: 'Criar conta', update_account: 'Editar dados', change_plan: 'Trocar plano',
  set_status: 'Alterar status', set_courtesy: 'Cortesia', set_free_months: 'Meses grátis', set_dates: 'Alterar datas',
  reset_password: 'Redefinir senha', delete_account: 'Excluir conta', confirm_payment: 'Confirmar pagamento',
  waive_invoice: 'Isentar cobrança', cancel_invoice: 'Cancelar cobrança', generate_invoice: 'Gerar cobrança',
  sync_account: 'Sincronizar conta', sync_all: 'Sincronizar tudo',
}

export const ACCOUNT_STATUS: Record<string, { label: string; variant: 'success' | 'secondary' | 'destructive' | 'warning' | 'default' | 'outline' }> = {
  trial: { label: 'Em teste', variant: 'default' },
  active: { label: 'Ativa', variant: 'success' },
  past_due: { label: 'Em atraso', variant: 'destructive' },
  suspended: { label: 'Suspensa', variant: 'warning' },
  canceled: { label: 'Cancelada', variant: 'secondary' },
  deleted: { label: 'Excluída', variant: 'outline' },
}

export const SYSTEM_STATUS: Record<ConnectedSystem['status'], { label: string; variant: 'success' | 'secondary' | 'destructive' | 'info' }> = {
  pending: { label: 'Aguardando teste', variant: 'info' },
  active: { label: 'Conectado', variant: 'success' },
  error: { label: 'Com erro', variant: 'destructive' },
  disabled: { label: 'Desativado', variant: 'secondary' },
}

export interface ExternalAccount {
  id: string
  company_id: string
  system_id: string
  customer_id: string
  external_id: string
  email: string | null
  business_name: string | null
  plan_code: string | null
  plan_name: string | null
  plan_price: number | null
  status: keyof typeof ACCOUNT_STATUS
  external_status: string | null
  courtesy: boolean
  trial_ends_on: string | null
  next_due_date: string | null
  due_day: number | null
  free_months: number
  signed_term_at: string | null
  term_version: string | null
  suspended_at: string | null
  cancel_requested_at: string | null
  account_created_at: string | null
  last_access_at: string | null
  auto_debit: { status?: string; brand?: string; last4?: string; next_at?: string }
  referral: { code?: string; referred_by?: string; referrals_count?: number }
  team_members: number | null
  team: TeamMember[]
  billing: Record<string, unknown>
  synced_at: string
}

/** Login de funcionário de uma conta (ex.: profissional da equipe numa conta MAX do BookWeb). */
export interface TeamMember {
  external_id?: string
  name?: string
  email?: string
  phone?: string
  role?: string
  status?: 'active' | 'invited' | 'inactive' | 'removed'
  branch?: string
  branches?: string[]
  invited_at?: string
  first_access_at?: string
  last_access_at?: string
  deactivated_at?: string
  created_at?: string
}

export const TEAM_STATUS: Record<NonNullable<TeamMember['status']>, { label: string; variant: 'success' | 'info' | 'secondary' | 'outline' }> = {
  active: { label: 'Ativo', variant: 'success' },
  invited: { label: 'Convite pendente', variant: 'info' },
  inactive: { label: 'Sem acesso', variant: 'secondary' },
  removed: { label: 'Removido', variant: 'outline' },
}

export interface SystemCommand {
  id: string
  system_id: string
  customer_id: string | null
  action: SystemAction
  status: 'pending' | 'sending' | 'succeeded' | 'failed'
  error: string | null
  http_status: number | null
  retryable: boolean
  attempts: number
  payload: Record<string, unknown>
  result: Record<string, unknown> | null
  created_at: string
  completed_at: string | null
  requester: { full_name: string | null } | null
}

/** Sistemas visíveis (um por empresa). */
export function useConnectedSystems(companyId?: string | null) {
  return useQuery({
    queryKey: ['systems', 'list', companyId ?? 'all'],
    queryFn: async () => {
      let q = supabase.from('connected_systems').select(SYSTEM_COLUMNS).order('name')
      if (companyId) q = q.eq('company_id', companyId)
      const { data, error } = await q
      if (error) throw error
      return data as unknown as ConnectedSystem[]
    },
    staleTime: 30_000,
  })
}

export function useExternalAccount(customerId: string | undefined) {
  return useQuery({
    queryKey: ['systems', 'account', customerId],
    enabled: !!customerId,
    queryFn: async () => {
      const { data, error } = await supabase.from('external_accounts').select('*').eq('customer_id', customerId!).maybeSingle()
      if (error) throw error
      return data as unknown as ExternalAccount | null
    },
  })
}

export function useExternalAccountsFor(customerIds: string[]) {
  return useQuery({
    queryKey: ['systems', 'accounts-for', customerIds],
    enabled: customerIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('external_accounts').select('customer_id, system_id, status, plan_name, plan_code, next_due_date, courtesy')
        .in('customer_id', customerIds)
      if (error) throw error
      return new Map((data ?? []).map((r) => [r.customer_id, r]))
    },
    placeholderData: (prev) => prev,
  })
}

export function useSystemCommands(filter: { systemId?: string; customerId?: string }, limit = 20) {
  return useQuery({
    queryKey: ['systems', 'commands', filter, limit],
    enabled: !!(filter.systemId || filter.customerId),
    queryFn: async () => {
      let q = supabase.from('system_commands')
        .select('id, system_id, customer_id, action, status, error, http_status, retryable, attempts, payload, result, created_at, completed_at, requester:profiles!system_commands_requested_by_fkey(full_name)')
        .order('created_at', { ascending: false }).limit(limit)
      if (filter.systemId) q = q.eq('system_id', filter.systemId)
      if (filter.customerId) q = q.eq('customer_id', filter.customerId)
      const { data, error } = await q
      if (error) throw error
      return data as unknown as SystemCommand[]
    },
  })
}

export function useSystemEvents(systemId: string | undefined) {
  return useQuery({
    queryKey: ['systems', 'events', systemId],
    enabled: !!systemId,
    queryFn: async () => {
      const { data, error } = await supabase.from('system_events').select('id, event_id, event_type, external_id, status, error, attempts, received_at')
        .eq('system_id', systemId!).order('received_at', { ascending: false }).limit(20)
      if (error) throw error
      return data
    },
  })
}

export interface CommandOutcome {
  ok: boolean
  error?: string
  message?: string
  customer_id?: string | null
  password?: string | null
  warning?: string | null
  plans?: SystemPlan[] | null
  [key: string]: unknown
}

/** Dispara um comando já registrado (Edge Function system-command). */
export async function sendCommand(commandId: string): Promise<CommandOutcome> {
  const { data, error } = await supabase.functions.invoke('system-command', { body: { command_id: commandId } })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = (await error.context.json().catch(() => null)) as { error?: string; message?: string } | null
      return { ok: false, error: body?.error ?? 'error', message: body?.message ?? 'Falha ao enviar o comando.' }
    }
    return { ok: false, error: 'network', message: 'Não foi possível conectar ao servidor.' }
  }
  return data as CommandOutcome
}

/** Registra (RPC com permissões no banco) e envia o comando. Compatível com runCritical (step-up). */
export async function runSystemCommand(args: {
  systemId: string
  action: SystemAction
  customerId?: string | null
  payload?: Record<string, unknown>
  confirm?: string | null
}): Promise<StepUpResult & CommandOutcome> {
  const { data, error } = await supabase.rpc('request_system_command', {
    p_system_id: args.systemId,
    p_action: args.action,
    p_customer_id: (args.customerId ?? null) as string,
    p_payload: (args.payload ?? {}) as never,
    p_confirm: (args.confirm ?? null) as string,
  })
  if (error) throw error
  const req = data as unknown as StepUpResult & { command_id?: string }
  if (!req.ok || !req.command_id) return req as StepUpResult & CommandOutcome
  const out = await sendCommand(req.command_id)
  return { ...out, ok: out.ok, command_id: req.command_id }
}

export async function retryCommand(commandId: string): Promise<CommandOutcome> {
  const { data, error } = await supabase.rpc('retry_system_command', { p_command_id: commandId })
  if (error) throw error
  const r = data as unknown as StepUpResult
  if (!r.ok) return r as CommandOutcome
  return sendCommand(commandId)
}

export function useInvalidateSystems() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: ['systems'] })
    void qc.invalidateQueries({ queryKey: ['customers'] })
    void qc.invalidateQueries({ queryKey: ['finance'] })
    void qc.invalidateQueries({ queryKey: ['dashboard'] })
  }
}

export function planLabel(p: SystemPlan): string {
  const price = typeof p.price_cents === 'number' ? ` — ${(p.price_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : ''
  return `${p.name ?? p.code}${price}`
}
