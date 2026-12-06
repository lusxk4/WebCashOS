import { useEffect, type ReactNode } from 'react'
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom'
import { ShieldX } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { ErrorState, FullPageLoader } from '@/components/shared/states'
import { useAuth } from './auth'

/** Exige sessão; para CEO, exige MFA verificado (aal2). A proteção real está no banco. */
export function RequireAuth() {
  const { session, loading, context, contextLoading, contextError, refreshContext } = useAuth()
  const location = useLocation()

  if (loading || (session && contextLoading)) return <FullPageLoader />
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (contextError) return <div className="p-10"><ErrorState error={contextError} onRetry={() => void refreshContext()} /></div>
  if (context?.mfa_required) return <Navigate to="/mfa" replace />
  return <Outlet />
}

export function AccessDenied({ resource }: { resource: string }) {
  useEffect(() => {
    // Builders do supabase-js são "lazy": só executam com then/await.
    supabase.rpc('report_access_denied', { p_resource: resource }).then(() => undefined)
  }, [resource])
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-24 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <ShieldX className="size-6" />
      </div>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Acesso negado</h1>
        <p className="max-w-sm text-sm text-muted-foreground">Você não tem permissão para acessar esta área. A tentativa foi registrada. Se precisar de acesso, fale com o administrador da sua empresa.</p>
      </div>
      <Button asChild variant="outline"><Link to="/">Voltar ao início</Link></Button>
    </div>
  )
}

/** Guard de rota por permissão (conveniência de interface). */
/** `permission` aceita uma lista: basta ter qualquer uma delas (em alguma empresa). */
export function RequirePermission({ permission, ceoOnly, children }: { permission?: string | string[]; ceoOnly?: boolean; children: ReactNode }) {
  const { context, can } = useAuth()
  const location = useLocation()
  if (!context) return null
  const perms = permission === undefined ? [] : Array.isArray(permission) ? permission : [permission]
  const allowed = context.is_ceo || (!ceoOnly && (perms.length === 0 || perms.some((p) => can(p))))
  if (!allowed) return <AccessDenied resource={location.pathname} />
  return <>{children}</>
}
