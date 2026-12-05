import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { escapeLike, type SortState } from '@/components/shared/data-table'
import type { StepUpResult } from '@/lib/errors'
import type { Database } from '@/types/database'

export type Member = Database['public']['Views']['members_overview']['Row']
export type Role = Database['public']['Tables']['roles']['Row']
export type Permission = Database['public']['Tables']['permissions']['Row']
export type Department = Database['public']['Tables']['departments']['Row']

export function useMembers(opts: { companyId: string | null; search: string; status: string; sort: SortState; range: [number, number] }) {
  return useQuery({
    queryKey: ['members', 'list', opts],
    queryFn: async () => {
      let q = supabase.from('members_overview').select('*', { count: 'exact' })
      if (opts.companyId) q = q.eq('company_id', opts.companyId)
      if (opts.search) {
        const t = escapeLike(opts.search)
        q = q.or(`full_name.ilike.%${t}%,email.ilike.%${t}%,job_title.ilike.%${t}%`)
      }
      if (opts.status) q = q.eq('status', opts.status)
      else q = q.neq('status', 'removed')
      const { data, error, count } = await q.order(opts.sort.column, { ascending: opts.sort.ascending }).range(...opts.range)
      if (error) throw error
      return { rows: data, total: count ?? 0 }
    },
    placeholderData: (prev) => prev,
  })
}

/** Roles atribuíveis numa empresa: modelos globais + roles personalizadas da empresa. */
export function useRoles(companyId: string | null) {
  return useQuery({
    queryKey: ['roles', companyId],
    queryFn: async () => {
      let q = supabase.from('roles').select('*, role_permissions(permission_key)')
      q = companyId ? q.or(`company_id.is.null,company_id.eq.${companyId}`) : q.is('company_id', null)
      const { data, error } = await q.order('is_system', { ascending: false }).order('name')
      if (error) throw error
      return data.map((r) => ({ ...r, permissions: (r.role_permissions ?? []).map((p) => p.permission_key) }))
    },
  })
}
export type RoleWithPermissions = NonNullable<ReturnType<typeof useRoles>['data']>[number]

export function usePermissionsCatalog() {
  return useQuery({
    queryKey: ['permissions-catalog'],
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase.from('permissions').select('*').order('sort_order')
      if (error) throw error
      return data
    },
  })
}

export function useDepartments(companyId: string | null) {
  return useQuery({
    queryKey: ['departments', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from('departments').select('*').eq('company_id', companyId!).order('name')
      if (error) throw error
      return data
    },
  })
}

function useInvalidateMembers() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: ['members'] })
    void qc.invalidateQueries({ queryKey: ['companies', 'impact'] })
  }
}

export interface InvitePayload {
  company_id: string
  email: string
  full_name?: string
  role_id: string
  job_title?: string | null
  department_id?: string | null
  hired_on?: string | null
}

/** Convite via Edge Function (cria a conta no Auth quando necessário e envia o e-mail). */
export async function inviteEmployee(payload: InvitePayload): Promise<{ ok: true; membership_id: string; email_sent: boolean }> {
  const { data, error } = await supabase.functions.invoke('invite-employee', { body: payload })
  if (error) {
    let message = 'Não foi possível enviar o convite.'
    if (error instanceof FunctionsHttpError) {
      const body = await error.context.json().catch(() => null) as { message?: string } | null
      if (body?.message) message = body.message
    }
    throw new Error(message)
  }
  return data
}

export function useInviteEmployee() {
  const invalidate = useInvalidateMembers()
  return useMutation({ mutationFn: inviteEmployee, onSuccess: invalidate })
}

export function useUpdateMember() {
  const invalidate = useInvalidateMembers()
  return useMutation({
    mutationFn: async (v: { id: string; role_id: string; job_title: string | null; department_id: string | null; hired_on: string | null }) => {
      const { error } = await supabase.rpc('update_member', {
        p_membership_id: v.id, p_role_id: v.role_id, p_job_title: v.job_title ?? undefined,
        p_department_id: v.department_id ?? undefined, p_hired_on: v.hired_on ?? undefined,
      })
      if (error) throw error
    },
    onSuccess: invalidate,
  })
}

export function useSetMemberStatus() {
  const invalidate = useInvalidateMembers()
  return useMutation({
    mutationFn: async (v: { id: string; status: 'active' | 'suspended' }) => {
      const { error } = await supabase.rpc('set_member_status', { p_membership_id: v.id, p_status: v.status })
      if (error) throw error
    },
    onSuccess: invalidate,
  })
}

export function useRemoveMember() {
  const invalidate = useInvalidateMembers()
  return {
    invalidate,
    remove: async (id: string) => {
      const { data, error } = await supabase.rpc('remove_member', { p_membership_id: id })
      if (error) throw error
      return data as unknown as StepUpResult
    },
  }
}

export function useSaveRole() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { id: string | null; company_id: string | null; name: string; description: string; permissions: string[] }) => {
      const { data, error } = await supabase.rpc('save_role', {
        p_role_id: v.id as string, p_company_id: v.company_id as string, p_name: v.name, p_description: v.description, p_permissions: v.permissions,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles'] })
      void qc.invalidateQueries({ queryKey: ['members'] })
      void qc.invalidateQueries({ queryKey: ['my-context'] })
    },
  })
}

export function useDeleteRole() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('delete_role', { p_role_id: id })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['roles'] }),
  })
}
