import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

export interface CompanyAccess {
  company_id: string
  name: string
  slug: string
  logo_path: string | null
  status: string
  role_key: string
  role_name: string
  job_title: string | null
  permissions: string[]
}

export interface AccessContext {
  user_id: string
  email: string
  full_name: string
  phone: string | null
  avatar_url: string | null
  theme: 'light' | 'dark' | 'system'
  is_platform_admin: boolean
  is_ceo: boolean
  aal: 'aal1' | 'aal2'
  mfa_required: boolean
  has_confirmation_password: boolean
  companies: CompanyAccess[]
}

interface AuthState {
  session: Session | null
  loading: boolean
  context: AccessContext | null
  contextLoading: boolean
  contextError: unknown
  isCeo: boolean
  /** Verdadeiro se o usuário possui a permissão (na empresa informada, ou em alguma empresa). */
  can: (permission: string, companyId?: string | null) => boolean
  /** Empresas onde o usuário possui a permissão. */
  companiesWith: (permission: string) => CompanyAccess[]
  refreshContext: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

function aalFromSession(session: Session | null): string {
  if (!session) return 'none'
  try {
    const payload = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload.aal ?? 'aal1'
  } catch {
    return 'aal1'
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const qc = useQueryClient()

  useEffect(() => {
    let mounted = true
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return
      setSession(data.session)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next)
      setLoading(false)
      if (event === 'SIGNED_OUT') qc.clear()
    })
    return () => {
      mounted = false
      sub.subscription.unsubscribe()
    }
  }, [qc])

  const userId = session?.user.id ?? null
  const aal = aalFromSession(session)

  const contextQuery = useQuery({
    queryKey: ['my-context', userId, aal],
    enabled: Boolean(userId),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_my_context')
      if (error) throw error
      return data as unknown as AccessContext
    },
  })

  // Pós-login: aceita convites pendentes e registra último acesso.
  useEffect(() => {
    if (!userId) return
    void (async () => {
      const { data } = await supabase.rpc('accept_pending_invitations')
      if (typeof data === 'number' && data > 0) void qc.invalidateQueries({ queryKey: ['my-context'] })
      await supabase.rpc('touch_last_access')
    })()
  }, [userId, qc])

  const context = contextQuery.data ?? null

  const can = useCallback(
    (permission: string, companyId?: string | null) => {
      if (!context) return false
      if (context.is_ceo) return true
      if (companyId) {
        return context.companies.some((c) => c.company_id === companyId && c.permissions.includes(permission))
      }
      return context.companies.some((c) => c.permissions.includes(permission))
    },
    [context],
  )

  const companiesWith = useCallback(
    (permission: string) => (context ? context.companies.filter((c) => context.is_ceo || c.permissions.includes(permission)) : []),
    [context],
  )

  const refreshContext = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['my-context'] })
  }, [qc])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    localStorage.removeItem('webcash-company-scope')
    qc.clear()
  }, [qc])

  const value = useMemo<AuthState>(
    () => ({
      session,
      loading,
      context,
      contextLoading: contextQuery.isLoading,
      contextError: contextQuery.error,
      isCeo: Boolean(context?.is_ceo),
      can,
      companiesWith,
      refreshContext,
      signOut,
    }),
    [session, loading, context, contextQuery.isLoading, contextQuery.error, can, companiesWith, refreshContext, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider')
  return ctx
}
