import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

/** Erro de sessão vencida/ausente (JWT expirado, PGRST301, ou RPC sem auth.uid() → 28000). */
export function isSessionError(error: unknown): boolean {
  const e = error as { code?: string; message?: string; status?: number } | null | undefined
  if (!e) return false
  if (e.code === '28000' || e.code === 'PGRST301' || e.status === 401) return true
  return /jwt expired|invalid jwt|session.*(missing|not found)|não autenticado/i.test(e.message ?? '')
}

let refreshing: Promise<boolean> | null = null

/**
 * Renova a sessão uma única vez (chamadas simultâneas aguardam a mesma renovação).
 * Se não der para renovar (refresh token vencido/revogado), sai da conta e o app volta ao login.
 */
export function recoverSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const { data, error } = await supabase.auth.refreshSession()
      if (!error && data.session) return true
      await supabase.auth.signOut({ scope: 'local' })
      return false
    } catch {
      return false
    } finally {
      setTimeout(() => (refreshing = null), 5_000)
    }
  })()
  return refreshing
}

function onSessionError(error: unknown) {
  if (!isSessionError(error)) return
  void recoverSession().then((ok) => {
    if (ok) void queryClient.refetchQueries({ type: 'active', predicate: (q) => q.state.status === 'error' })
  })
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onSessionError }),
  mutationCache: new MutationCache({ onError: onSessionError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        const code = (error as { code?: string })?.code
        if (code === '42501' || code === 'PGRST116' || isSessionError(error)) return false
        return failureCount < 2
      },
    },
  },
})

// Aba parada / computador dormindo: ao voltar, garante que o token ainda vale antes do usuário clicar.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    void supabase.auth.getSession().then(({ data }) => {
      const exp = data.session?.expires_at
      if (exp && exp * 1000 - Date.now() < 60_000) void recoverSession()
    })
  })
}
