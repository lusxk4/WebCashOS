import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { escapeLike, type SortState } from '@/components/shared/data-table'
import { onlyDigits } from '@/lib/format'
import type { Database } from '@/types/database'

export type CustomerRow = Database['public']['Views']['customers_overview']['Row']
export type Customer = Database['public']['Tables']['customers']['Row']
export type CustomerEvent = Database['public']['Tables']['customer_events']['Row']

export interface CustomerFilters {
  companyId: string | null
  search: string
  status: string
  productId: string
  archived: boolean
  sort: SortState
  range: [number, number]
}

export function useCustomers(f: CustomerFilters) {
  return useQuery({
    queryKey: ['customers', 'list', f],
    queryFn: async () => {
      let q = supabase.from('customers_overview').select('*', { count: 'exact' })
      if (f.companyId) q = q.eq('company_id', f.companyId)
      if (f.search) {
        const t = escapeLike(f.search)
        const digits = onlyDigits(f.search)
        const ors = [`full_name.ilike.%${t}%`, `email.ilike.%${t}%`]
        if (digits.length >= 3) ors.push(`document.ilike.%${digits}%`, `phone.ilike.%${digits}%`)
        q = q.or(ors.join(','))
      }
      if (f.status) q = q.eq('status', f.status)
      if (f.productId) q = q.eq('product_id', f.productId)
      q = f.archived ? q.not('deleted_at', 'is', null) : q.is('deleted_at', null)
      const { data, error, count } = await q.order(f.sort.column, { ascending: f.sort.ascending, nullsFirst: false }).range(...f.range)
      if (error) throw error
      return { rows: data, total: count ?? 0 }
    },
    placeholderData: (prev) => prev,
  })
}

export function useCustomer(id: string | undefined) {
  return useQuery({
    queryKey: ['customers', 'detail', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('customers_overview').select('*').eq('id', id!).maybeSingle()
      if (error) throw error
      return data
    },
  })
}

export function useCustomerFull(id: string | undefined) {
  return useQuery({
    queryKey: ['customers', 'full', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('customers').select('*').eq('id', id!).maybeSingle()
      if (error) throw error
      return data
    },
  })
}

export function useCustomerEvents(id: string | undefined) {
  return useQuery({
    queryKey: ['customers', 'events', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('customer_events').select('*, actor:profiles!customer_events_actor_id_fkey(full_name)')
        .eq('customer_id', id!).order('occurred_at', { ascending: false }).limit(200)
      if (error) throw error
      return data
    },
  })
}

export function useMemberOptions(companyId: string | null) {
  return useQuery({
    queryKey: ['member-options', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('company_member_options', { p_company_id: companyId! })
      if (error) throw error
      return data
    },
  })
}

function useInvalidate() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: ['customers'] })
    void qc.invalidateQueries({ queryKey: ['dashboard'] })
  }
}

export interface CustomerValues {
  company_id: string
  full_name: string
  email: string | null
  phone: string | null
  document: string | null
  status: string
  product_id: string | null
  contract_start_on: string | null
  sales_owner_id: string | null
  source: string | null
  notes: string | null
}

export function useSaveCustomer() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: CustomerValues }) => {
      if (id) {
        const { company_id: _c, ...rest } = values
        void _c
        const { error } = await supabase.from('customers').update(rest).eq('id', id)
        if (error) throw error
        return id
      }
      const { data, error } = await supabase.from('customers').insert(values).select('id').single()
      if (error) throw error
      return data.id
    },
    onSuccess: invalidate,
  })
}

export function useCustomerArchive() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, restore }: { id: string; restore?: boolean }) => {
      const { error } = await supabase.rpc(restore ? 'restore_customer' : 'archive_customer', { p_customer_id: id })
      if (error) throw error
    },
    onSuccess: invalidate,
  })
}

export function useAddCustomerNote(customerId: string, companyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { type: 'note' | 'interaction'; title: string; description: string | null }) => {
      const { data: { user } } = await supabase.auth.getUser()
      const { error } = await supabase.from('customer_events').insert({
        company_id: companyId, customer_id: customerId, type: v.type, title: v.title, description: v.description, actor_id: user!.id,
      })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['customers'] }),
  })
}

export function useCustomerSubscriptions(customerId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['customers', 'subscriptions', customerId],
    enabled: !!customerId && enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('subscriptions').select('*, plan:plans(name), product:products(name)')
        .eq('customer_id', customerId!).order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

export function useCustomerInvoices(customerId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['customers', 'invoices', customerId],
    enabled: !!customerId && enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('invoices').select('*').eq('customer_id', customerId!).order('due_date', { ascending: false }).limit(100)
      if (error) throw error
      return data
    },
  })
}
