import type { ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'

export function StatCard({ label, value, hint, icon, delta, deltaInverted, loading, tone, className }: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  /** Variação relativa (0.12 = +12%). */
  delta?: number | null
  /** Para métricas em que subir é ruim (ex.: inadimplência). */
  deltaInverted?: boolean
  loading?: boolean
  tone?: 'default' | 'danger' | 'warning' | 'success'
  className?: string
}) {
  const positive = (delta ?? 0) >= 0
  const good = deltaInverted ? !positive : positive
  return (
    <Card className={cn('relative overflow-hidden p-4 sm:p-5', className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12.5px] font-medium text-muted-foreground">{label}</p>
        {icon && (
          <span className={cn('flex size-7 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-3.5',
            tone === 'danger' && 'bg-destructive/10 text-destructive', tone === 'warning' && 'bg-warning/15 text-warning-foreground dark:text-warning',
            tone === 'success' && 'bg-success/10 text-success')}>{icon}</span>
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-2 h-7 w-28" />
      ) : (
        <p className="mt-1.5 truncate text-[22px] font-semibold tracking-tight tabular sm:text-2xl">{value}</p>
      )}
      <div className="mt-1 flex min-h-4 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {delta !== undefined && delta !== null && !loading && (
          <span className={cn('inline-flex items-center gap-0.5 font-medium', good ? 'text-success' : 'text-destructive')}>
            {positive ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
            {formatPercent(Math.abs(delta))}
          </span>
        )}
        {hint}
      </div>
    </Card>
  )
}
