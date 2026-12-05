import { useState, type ReactNode } from 'react'
import { Table2, BarChart3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/shared/states'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/** Paleta categórica validada (ordem fixa; a cor segue a entidade, nunca a posição). */
export const SERIES_COLORS = Array.from({ length: 8 }, (_, i) => `var(--chart-${i + 1})`)
export const STATUS_COLORS = {
  good: 'var(--status-good)',
  warning: 'var(--status-warning)',
  serious: 'var(--status-serious)',
  critical: 'var(--status-critical)',
}

export const axisProps = {
  stroke: 'var(--muted-foreground)',
  fontSize: 11,
  tickLine: false,
  axisLine: false,
  tickMargin: 8,
} as const

export const gridProps = { stroke: 'var(--chart-grid)', strokeDasharray: '0', vertical: false } as const

export interface LegendItem {
  label: string
  color: string
  dashed?: boolean
}

export function ChartLegend({ items }: { items: LegendItem[] }) {
  if (items.length < 2) return null
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legenda">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className={cn('inline-block h-0.5 w-3.5 rounded-full', it.dashed && 'border-t-2 border-dashed bg-transparent')} style={{ backgroundColor: it.dashed ? undefined : it.color, borderColor: it.color }} />
          <span className="text-foreground/80">{it.label}</span>
        </li>
      ))}
    </ul>
  )
}

export interface TooltipRow {
  label: string
  value: string
  color?: string
}

/** Conteúdo de tooltip do Recharts com tokens de texto (nunca a cor da série no texto). */
export function ChartTooltipBox({ title, rows }: { title: string; rows: TooltipRow[] }) {
  return (
    <div className="min-w-40 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="mb-1.5 font-medium text-foreground">{title}</p>
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {r.color && <span className="size-2 rounded-full" style={{ backgroundColor: r.color }} />}
              {r.label}
            </span>
            <span className="font-medium text-foreground tabular">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export interface TableView {
  columns: string[]
  rows: (string | number)[][]
}

/** Card de gráfico com alternância para visualização em tabela (acessibilidade). */
export function ChartCard({ title, description, legend, loading, empty, table, actions, className, height = 260, children }: {
  title: string
  description?: ReactNode
  legend?: LegendItem[]
  loading?: boolean
  empty?: boolean
  table?: TableView
  actions?: ReactNode
  className?: string
  height?: number
  children: ReactNode
}) {
  const [showTable, setShowTable] = useState(false)
  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0 space-y-1">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {table && !empty && !loading && (
            <Button variant="ghost" size="icon-sm" onClick={() => setShowTable((s) => !s)} aria-label={showTable ? 'Ver gráfico' : 'Ver tabela'} title={showTable ? 'Ver gráfico' : 'Ver tabela'}>
              {showTable ? <BarChart3 /> : <Table2 />}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {legend && !showTable && !empty && !loading && <ChartLegend items={legend} />}
        {loading ? (
          <Skeleton style={{ height }} className="w-full" />
        ) : empty ? (
          <div style={{ minHeight: height }} className="flex items-center justify-center">
            <EmptyState className="py-6" title="Sem dados no período" description="Os dados aparecem aqui assim que houver movimentação." />
          </div>
        ) : showTable && table ? (
          <div className="max-h-80 overflow-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>{table.columns.map((c) => <TableHead key={c}>{c}</TableHead>)}</TableRow>
              </TableHeader>
              <TableBody>
                {table.rows.map((r, i) => (
                  <TableRow key={i}>{r.map((v, j) => <TableCell key={j} className={j > 0 ? 'text-right tabular' : ''}>{v}</TableCell>)}</TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div style={{ height }} className="w-full">{children}</div>
        )}
      </CardContent>
    </Card>
  )
}
