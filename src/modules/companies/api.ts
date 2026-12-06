import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { SortState } from '@/components/shared/data-table'
import { escapeLike } from '@/components/shared/data-table'
import type { StepUpResult } from '@/lib/errors'
import { LOGO_BUCKET } from '@/lib/storage'
import type { Database } from '@/types/database'

export type Company = Database['public']['Tables']['companies']['Row']
export type CompanyInsert = Database['public']['Tables']['companies']['Insert']
export type CompanySettings = Database['public']['Tables']['company_settings']['Row']

export type CompanyStatusFilter = '' | 'active' | 'inactive' | 'deleted' | 'purged'

export function useCompanies(opts: { search: string; status: CompanyStatusFilter; sort: SortState; range: [number, number] }) {
  return useQuery({
    queryKey: ['companies', 'list', opts],
    queryFn: async () => {
      let q = supabase.from('companies').select('*', { count: 'exact' })
      if (opts.search) {
        const t = escapeLike(opts.search)
        q = q.or(`name.ilike.%${t}%,slug.ilike.%${t}%,segment.ilike.%${t}%,cnpj.ilike.%${t.replace(/\D/g, '') || t}%`)
      }
      if (opts.status === 'deleted') q = q.not('deleted_at', 'is', null).neq('status', 'purged')
      else if (opts.status === 'purged') q = q.eq('status', 'purged')
      else if (opts.status) q = q.eq('status', opts.status).is('deleted_at', null)
      else q = q.neq('status', 'purged')
      const { data, error, count } = await q.order(opts.sort.column, { ascending: opts.sort.ascending }).range(...opts.range)
      if (error) throw error
      return { rows: data, total: count ?? 0 }
    },
    placeholderData: (prev) => prev,
  })
}

export function useCompany(id: string | undefined) {
  return useQuery({
    queryKey: ['companies', 'detail', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('companies').select('*').eq('id', id!).maybeSingle()
      if (error) throw error
      return data
    },
  })
}

export function useCompanyImpact(id: string | null) {
  return useQuery({
    queryKey: ['companies', 'impact', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('company_impact_summary', { p_company_id: id! })
      if (error) throw error
      return data as {
        name: string; customers: number; active_subscriptions: number; open_invoices: number; open_amount: number; members: number; recovery_days: number
      }
    },
  })
}

function useInvalidateCompanies() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: ['companies'] })
    void qc.invalidateQueries({ queryKey: ['dashboard'] })
    void qc.invalidateQueries({ queryKey: ['my-context'] })
  }
}

export interface CompanyFormValues {
  name: string
  slug: string
  cnpj: string | null
  segment: string | null
  founded_on: string | null
  description: string | null
  status: 'active' | 'inactive'
  owner_user_id: string | null
}

export function useSaveCompany() {
  const invalidate = useInvalidateCompanies()
  return useMutation({
    mutationFn: async ({ id, values, logo }: { id?: string; values: CompanyFormValues; logo?: File | null }) => {
      let companyId = id
      if (id) {
        const { error } = await supabase.from('companies').update(values).eq('id', id)
        if (error) throw error
      } else {
        const { owner_user_id: _owner, ...rest } = values
        void _owner
        const { data, error } = await supabase.from('companies').insert(rest).select('id').single()
        if (error) throw error
        companyId = data.id
      }
      if (logo && companyId) await uploadLogo(companyId, logo)
      return companyId!
    },
    onSuccess: invalidate,
  })
}

export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp']
export const LOGO_MAX_BYTES = 2 * 1024 * 1024

export async function uploadLogo(companyId: string, file: File) {
  if (!LOGO_TYPES.includes(file.type)) throw new Error('Formato de logotipo não suportado. Use PNG, JPG ou WEBP.')
  if (file.size > LOGO_MAX_BYTES) throw new Error('O logotipo deve ter no máximo 2 MB.')
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${companyId}/logo-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(LOGO_BUCKET).upload(path, file, { contentType: file.type, upsert: false, cacheControl: '31536000' })
  if (error) throw new Error('Não foi possível enviar o logotipo.')
  const { data: prev } = await supabase.from('companies').select('logo_path').eq('id', companyId).single()
  const { error: upErr } = await supabase.from('companies').update({ logo_path: path }).eq('id', companyId)
  if (upErr) throw upErr
  if (prev?.logo_path && prev.logo_path !== path) await supabase.storage.from(LOGO_BUCKET).remove([prev.logo_path])
}

export async function removeLogo(company: Pick<Company, 'id' | 'logo_path'>) {
  const { error } = await supabase.from('companies').update({ logo_path: null }).eq('id', company.id)
  if (error) throw error
  if (company.logo_path) await supabase.storage.from(LOGO_BUCKET).remove([company.logo_path])
}

export function useSetCompanyStatus() {
  const invalidate = useInvalidateCompanies()
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'active' | 'inactive' }) => {
      const { error } = await supabase.from('companies').update({ status }).eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
  })
}

export function useCompanyLifecycle() {
  const invalidate = useInvalidateCompanies()
  return {
    invalidate,
    remove: async (id: string, name: string, password: string) => {
      const { data, error } = await supabase.rpc('delete_company', { p_company_id: id, p_confirm_name: name, p_confirmation_password: password })
      if (error) throw error
      return data as unknown as StepUpResult
    },
    purge: async (id: string, name: string, password: string) => {
      const { data, error } = await supabase.rpc('purge_company', { p_company_id: id, p_confirm_name: name, p_confirmation_password: password })
      if (error) throw error
      return data as unknown as StepUpResult
    },
    restore: async (id: string) => {
      const { data, error } = await supabase.rpc('restore_company', { p_company_id: id })
      if (error) throw error
      return data as unknown as StepUpResult
    },
  }
}
