import { isSessionError, recoverSession } from '@/app/query-client'
import type { ReactNode } from 'react'
import { AlertTriangle, Inbox, Lock, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage, isPermissionError } from '@/lib/errors'
import { cn } from '@/lib/utils'

export function EmptyState({ icon, title, description, action, className }: {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 px-6 py-14 text-center', className)}>
      <div className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
        {icon ?? <Inbox />}
      </div>
      <div className="space-y-1">
        <p className="font-medium">{title}</p>
        {description && <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  )
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const denied = isPermissionError(error)
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}>
      <div className={cn('flex size-11 items-center justify-center rounded-full [&_svg]:size-5', denied ? 'bg-warning/15 text-warning-foreground dark:text-warning' : 'bg-destructive/10 text-destructive')}>
        {denied ? <Lock /> : <AlertTriangle />}
      </div>
      <div className="space-y-1">
        <p className="font-medium">{denied ? 'Acesso não permitido' : 'Não foi possível carregar os dados'}</p>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">{getErrorMessage(error)}</p>
      </div>
      {onRetry && !denied && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (isSessionError(error)) void recoverSession().then((ok) => ok && onRetry())
            else onRetry()
          }}
        >
          <RefreshCw /> Tentar novamente
        </Button>
      )}
    </div>
  )
}

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y" aria-busy="true" aria-label="Carregando">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-3.5">
          {Array.from({ length: cols }).map((__, j) => (
            <Skeleton key={j} className={cn('h-4', j === 0 ? 'w-1/4' : 'flex-1')} />
          ))}
        </div>
      ))}
    </div>
  )
}

export function FullPageLoader({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background" aria-busy="true">
      <div className="flex flex-col items-center gap-4">
        <div className="relative size-10">
          <div className="absolute inset-0 rounded-xl bg-primary/15" />
          <div className="absolute inset-0 animate-spin rounded-xl border-2 border-transparent border-t-primary" />
        </div>
        <p className="text-sm text-muted-foreground">{label}</p>
      </div>
    </div>
  )
}
