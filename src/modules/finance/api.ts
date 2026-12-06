import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { escapeLike, type SortState } from '@/components/shared/data-table'
import type { StepUpResult } from '@/lib/errors'
import { todaySP } from '@/lib/dates'
import type { Database } from '@/types/database'

export type InvoiceRow = Database['public']['Views']['invoices_overview']['Row']
export type SubscriptionRow = Database['public']['Views']['subscriptions_overview']['Row']
export type Payment = Database['public']['Tables']['payments']['Row']
export type LedgerEntry = Database['public']['Tables']['financial_transactions']['Row']
export type DelinquencyRow = Database['public']['Functions']['delinquency_report']['Returns'][number]
export type PaymentMethod = 'pix' | 'boleto' | 'credit_card' | 'manual'

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  pix: 'Pix',
  boleto: 'Boleto',
  credit_card: 'Cartão de crédito',
  manual: 'Manual / outro',
}

export const GATEWAY_LABELS: Record<string, string> = { asaas: 'Asaas', stripe: 'Stripe', mercadopago: 'Mercado Pago', efi: 'Efí' }

export const LEDGER_KIND_LABELS: Record<string, string> = {
  invoice_issued: 'Fatura emitida',
  invoice_adjusted: 'Fatura ajustada',
  invoice_canceled: 'Fatura cancelada',
  payment_received: 'Recebimento',
  payment_refunded: 'Estorno',
  income: 'Receita avulsa',
  expense: 'Despesa',
}

export interface FinanceSummary {
  billed: number
  received: number
  refunded: number
  other_income: number
  expenses: number
  open_amount: number
  overdue_amount: number
  overdue_count: number
}

/** Invalida tudo que depende de dados financeiros (listas, cliente, dashboard). */
export function useInvalidateFinance() {
  const qc = useQueryClient()
  return () => {
    for (const key of ['invoices', 'subscriptions', 'payments', 'ledger', 'finance-summary', 'delinquency', 'customers', 'dashboard', 'invoice']) {
      void qc.invalidateQueries({ queryKey: [key] })
    }
  }
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------
export interface InvoiceFilters {
  companyId: string | null
  search: string
  status: string
  from: string | null
  to: string | null
  sort: SortState
  range: [number, number]
}

export function useInvoices(f: InvoiceFilters) {
  return useQuery({
    queryKey: ['invoices', 'list', f],
    queryFn: async () => {
      let q = supabase.from('invoices_overview').select('*', { count: 'exact' })
      if (f.companyId) q = q.eq('company_id', f.companyId)
      if (f.search) {
        const t = escapeLike(f.search)
        const ors = [`customer_name.ilike.%${t}%`, `description.ilike.%${t}%`]
        if (/^\d{1,12}$/.test(f.search)) ors.push(`number.eq.${f.search}`)
        q = q.or(ors.join(','))
      }
      if (f.status) q = q.eq('effective_status', f.status)
      if (f.from) q = q.gte('due_date', f.from)
      if (f.to) q = q.lte('due_date', f.to)
      const { data, error, count } = await q.order(f.sort.column, { ascending: f.sort.ascending, nullsFirst: false })
        .order('number', { ascending: false }).range(...f.range)
      if (error) throw error
      return { rows: data, total: count ?? 0 }
    },
    placeholderData: (prev) => prev,
  })
}

export function useInvoice(id: string | null) {
  return useQuery({
    queryKey: ['invoice', id],
    enabled: !!id,
    queryFn: async () => {
      const [inv, pays] = await Promise.all([
        supabase.from('invoices_overview').select('*').eq('id', id!).maybeSingle(),
        supabase.from('payments').select('*').eq('invoice_id', id!).order('paid_at', { ascending: true }),
      ])
      if (inv.error) throw inv.error
      if (pays.error) throw pays.error
      return { invoice: inv.data, payments: pays.data }
    },
  })
}

export function useLateCharges(invoiceId: string | null, paidOn: string, enabled: boolean) {
  return useQuery({
    queryKey: ['invoice', invoiceId, 'charges', paidOn],
    enabled: !!invoiceId && enabled && /^\d{4}-\d{2}-\d{2}$/.test(paidOn),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('invoice_late_charges', { p_invoice_id: invoiceId!, p_on: paidOn })
      if (error) throw error
      return data as { days_overdue: number; already_applied: boolean; fine: number; interest: number; balance: number }
    },
  })
}

export interface PaymentFilters {
  companyId: string | null
  kind: string
  from: string
  to: string
  range: [number, number]
}

export function usePayments(f: PaymentFilters) {
  return useQuery({
    queryKey: ['payments', 'list', f],
    queryFn: async () => {
      let q = supabase.from('payments')
        .select('*, invoice:invoices!payments_company_id_invoice_id_fkey(number, description), customer:customers!payments_company_id_customer_id_fkey(full_name)', { count: 'exact' })
        .gte('paid_at', `${f.from}T00:00:00-03:00`).lte('paid_at', `${f.to}T23:59:59.999-03:00`)
      if (f.companyId) q = q.eq('company_id', f.companyId)
      if (f.kind) q = q.eq('kind', f.kind)
      const { data, error, count } = await q.order('paid_at', { ascending: false }).range(...f.range)
      if (error) throw error
      return { rows: data, total: count ?? 0 }
    },
    placeholderData: (prev) => prev,
  })
}

export interface LedgerFilters {
  companyId: string | null
  kind: string
  from: string
  to: string
  range: [number, number]
}

export function useLedger(f: LedgerFilters) {
  return useQuery({
    queryKey: ['ledger', f],
    queryFn: async () => {
      let q = supabase.from('financial_transactions')
        .select('*, actor:profiles!financial_transactions_actor_id_fkey(full_name)', { count: 'exact' })
        .gte('occurred_on', f.from).lte('occurred_on', f.to)
      if (f.companyId) q = q.eq('company_id', f.companyId)
      if (f.kind) q = q.eq('kind', f.kind)
      const { data, error, count } = await q.order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).range(...f.range)
      if (error) throw error
      return { rows: data, total: count ?? 0 }
    },
    placeholderData: (prev) => prev,
  })
}

export function useFinanceSummary(from: string, to: string, companyId: string | null) {
  return useQuery({
    queryKey: ['finance-summary', from, to, companyId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('finance_summary', { p_from: from, p_to: to, p_company_id: companyId ?? undefined })
      if (error) throw error
      return data as unknown as FinanceSummary
    },
  })
}

export function useDelinquency(companyId: string | null) {
  return useQuery({
    queryKey: ['delinquency', companyId, todaySP()],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('delinquency_report', { p_company_id: companyId ?? undefined })
      if (error) throw error
      return data
    },
  })
}

export interface SubscriptionFilters {
  companyId: string | null
  customerId?: string
  search: string
  status: string
  sort: SortState
  range: [number, number]
}

export function useSubscriptions(f: SubscriptionFilters) {
  return useQuery({
    queryKey: ['subscriptions', 'list', f],
    queryFn: async () => {
      let q = supabase.from('subscriptions_overview').select('*', { count: 'exact' })
      if (f.companyId) q = q.eq('company_id', f.companyId)
      if (f.customerId) q = q.eq('customer_id', f.customerId)
      if (f.search) {
        const t = escapeLike(f.search)
        q = q.or(`customer_name.ilike.%${t}%,plan_name.ilike.%${t}%,product_name.ilike.%${t}%,description.ilike.%${t}%`)
      }
      if (f.status) q = q.eq('status', f.status)
      const { data, error, count } = await q.order(f.sort.column, { ascending: f.sort.ascending, nullsFirst: false }).range(...f.range)
      if (error) throw error
      return { rows: data, total: count ?? 0 }
    },
    placeholderData: (prev) => prev,
  })
}

/** Clientes selecionáveis para cobrança/assinatura (não arquivados, não anonimizados). */
export function useCustomerOptions(companyId: string | null) {
  return useQuery({
    queryKey: ['customers', 'options', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from('customers').select('id, full_name, email, status')
        .eq('company_id', companyId!).is('deleted_at', null).is('anonymized_at', null).order('full_name').limit(1000)
      if (error) throw error
      return data
    },
  })
}

export function usePlanOptions(companyId: string | null) {
  return useQuery({
    queryKey: ['plans', 'options', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from('plans').select('id, name, amount, billing_interval, interval_count, trial_days, product:products!plans_company_id_product_id_fkey(name, active, deleted_at)')
        .eq('company_id', companyId!).eq('active', true).is('deleted_at', null).order('name')
      if (error) throw error
      return data.filter((p) => {
        const prod = p.product as { active?: boolean; deleted_at?: string | null } | null
        return !prod || (prod.active !== false && !prod.deleted_at)
      })
    },
  })
}

// ---------------------------------------------------------------------------
// Escrita (todas via RPC; o banco valida permissões e regras)
// ---------------------------------------------------------------------------
function useRpcMutation<V, R = void>(fn: (v: V) => Promise<R>) {
  const invalidate = useInvalidateFinance()
  return useMutation({ mutationFn: fn, onSuccess: invalidate })
}

export interface NewSubscription {
  company_id: string
  customer_id: string
  plan_id: string | null
  amount: number
  billing_interval: string
  interval_count: number
  start_date: string
  trial_days: number
  end_date: string | null
  payment_method: PaymentMethod
  description: string | null
  notes: string | null
}

export function useCreateSubscription() {
  return useRpcMutation(async (v: NewSubscription) => {
    const { data, error } = await supabase.rpc('create_subscription', {
      p_company_id: v.company_id, p_customer_id: v.customer_id, p_plan_id: v.plan_id ?? undefined, p_amount: v.amount,
      p_billing_interval: v.billing_interval, p_interval_count: v.interval_count, p_start_date: v.start_date,
      p_trial_days: v.trial_days, p_end_date: v.end_date ?? undefined, p_payment_method: v.payment_method,
      p_description: v.description ?? undefined, p_notes: v.notes ?? undefined,
    })
    if (error) throw error
    return data as string
  })
}

export function useUpdateSubscription() {
  return useRpcMutation(async (v: { id: string; plan_id: string | null; amount: number; payment_method: PaymentMethod; end_date: string | null; description: string; notes: string }) => {
    const { error } = await supabase.rpc('update_subscription', {
      p_subscription_id: v.id, p_plan_id: v.plan_id ?? undefined, p_amount: v.amount, p_payment_method: v.payment_method,
      p_end_date: v.end_date ?? undefined, p_clear_end_date: !v.end_date, p_description: v.description, p_notes: v.notes,
    })
    if (error) throw error
  })
}

export function useSubscriptionLifecycle() {
  return useRpcMutation(async (v: { id: string; action: 'pause' | 'resume' | 'cancel'; reason?: string; cancelOpenInvoices?: boolean }) => {
    const { error } = v.action === 'pause'
      ? await supabase.rpc('pause_subscription', { p_subscription_id: v.id, p_reason: v.reason })
      : v.action === 'resume'
        ? await supabase.rpc('resume_subscription', { p_subscription_id: v.id })
        : await supabase.rpc('cancel_subscription', { p_subscription_id: v.id, p_reason: v.reason ?? '', p_cancel_open_invoices: !!v.cancelOpenInvoices })
    if (error) throw error
  })
}

export function useCreateInvoice() {
  return useRpcMutation(async (v: { company_id: string; customer_id: string; description: string; amount: number; discount: number; due_date: string; payment_method: PaymentMethod; notes: string | null }) => {
    const { data, error } = await supabase.rpc('create_invoice', {
      p_company_id: v.company_id, p_customer_id: v.customer_id, p_description: v.description, p_amount: v.amount,
      p_discount: v.discount, p_due_date: v.due_date, p_payment_method: v.payment_method, p_notes: v.notes ?? undefined,
    })
    if (error) throw error
    return data as string
  })
}

export function useRegisterPayment() {
  return useRpcMutation(async (v: { invoice_id: string; amount: number; method: PaymentMethod; paid_on: string; notes: string | null; apply_charges: boolean }) => {
    const { data, error } = await supabase.rpc('register_payment', {
      p_invoice_id: v.invoice_id, p_amount: v.amount, p_method: v.method, p_paid_on: v.paid_on,
      p_notes: v.notes ?? undefined, p_apply_charges: v.apply_charges,
    })
    if (error) throw error
    return data as string
  })
}

/** Estorno: devolve o resultado padrão de step-up (reauth_required é tratado por runCritical). */
export function useRefundPayment() {
  const invalidate = useInvalidateFinance()
  return {
    refund: async (v: { payment_id: string; amount: number; reason: string }): Promise<StepUpResult> => {
      const { data, error } = await supabase.rpc('refund_payment', { p_payment_id: v.payment_id, p_amount: v.amount, p_reason: v.reason })
      if (error) throw error
      return data as unknown as StepUpResult
    },
    invalidate,
  }
}

export function useCancelInvoice() {
  return useRpcMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('cancel_invoice', { p_invoice_id: v.id, p_reason: v.reason })
    if (error) throw error
  })
}

export function useAdjustInvoice() {
  return useRpcMutation(async (v: { id: string; reason: string; discount: number; due_date: string; description: string }) => {
    const { error } = await supabase.rpc('adjust_invoice', {
      p_invoice_id: v.id, p_reason: v.reason, p_discount: v.discount, p_due_date: v.due_date, p_description: v.description,
    })
    if (error) throw error
  })
}

export function useAddFinancialEntry() {
  return useRpcMutation(async (v: { company_id: string; kind: 'income' | 'expense'; amount: number; description: string; category: string | null; occurred_on: string; notes: string | null }) => {
    const { error } = await supabase.rpc('add_financial_entry', {
      p_company_id: v.company_id, p_kind: v.kind, p_amount: v.amount, p_description: v.description,
      p_category: v.category ?? undefined, p_occurred_on: v.occurred_on, p_notes: v.notes ?? undefined,
    })
    if (error) throw error
  })
}

export function useRunBilling() {
  return useRpcMutation(async (companyId: string) => {
    const { data, error } = await supabase.rpc('run_billing_for_company', { p_company_id: companyId })
    if (error) throw error
    return data as { invoices_created: number; invoices_overdue: number }
  })
}
