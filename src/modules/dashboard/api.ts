import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { DateRange } from '@/lib/dates'

export interface DashboardOverview {
  period: { from: string; to: string; days: number; today: string }
  has_financial_access: boolean
  companies_total: number
  companies_active: number
  customers_total: number
  customers_active: number
  customers_new: number
  customers_new_previous: number
  subscriptions_active: number
  cancellations: number
  mrr: number | null
  arr: number | null
  billed_period: number | null
  billed_ytd: number | null
  received_period: number | null
  received_previous: number | null
  received_ytd: number | null
  pending_amount: number | null
  overdue_amount: number | null
  overdue_customers: number
  delinquency_rate: number | null
  growth_rate: number | null
}

export function useDashboardOverview(range: DateRange, companyId: string | null) {
  return useQuery({
    queryKey: ['dashboard', 'overview', range, companyId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dashboard_overview', { p_from: range.from, p_to: range.to, p_company_id: companyId ?? undefined })
      if (error) throw error
      return data as unknown as DashboardOverview
    },
  })
}

export function useDashboardTimeseries(to: string, months: number, companyId: string | null) {
  return useQuery({
    queryKey: ['dashboard', 'timeseries', to, months, companyId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dashboard_timeseries', { p_to: to, p_months: months, p_company_id: companyId ?? undefined })
      if (error) throw error
      return data
    },
  })
}

export function useCompanyCards(enabled = true) {
  return useQuery({
    queryKey: ['dashboard', 'company-cards'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dashboard_company_cards', {})
      if (error) throw error
      return data
    },
  })
}
