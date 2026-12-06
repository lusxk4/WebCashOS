import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { EmptyState, ErrorState, TableSkeleton } from './states'

export interface SortState {
  column: string
  ascending: boolean
}

export interface Column<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  /** Coluna do banco usada na ordenação (ordenação feita no servidor). */
  sortKey?: string
  className?: string
  headClassName?: string
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return v
}

/** Estado de paginação/ordenação/busca de uma listagem server-side. */
export function useTableState(defaultSort: SortState, pageSize = 20) {
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState<SortState>(defaultSort)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounced(search.trim())
  useEffect(() => setPage(0), [debouncedSearch])
  const range: [number, number] = [page * pageSize, page * pageSize + pageSize - 1]
  const toggleSort = (column: string) => {
    setPage(0)
    setSort((s) => (s.column === column ? { column, ascending: !s.ascending } : { column, ascending: true }))
  }
  return { page, setPage, sort, toggleSort, search, setSearch, debouncedSearch, range, pageSize }
}

export function SearchInput({ value, onChange, placeholder = 'Buscar…', className }: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
}) {
  return (
    <div className={cn('relative w-full sm:w-72', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-9 pr-8" aria-label={placeholder} maxLength={120} />
      {value && (
        <button type="button" onClick={() => onChange('')} className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground" aria-label="Limpar busca">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}

export function FilterSelect({ value, onChange, options, placeholder, className, allLabel = 'Todos' }: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  placeholder: string
  className?: string
  allLabel?: string
}) {
  return (
    <Select value={value || 'all'} onValueChange={(v) => onChange(v === 'all' ? '' : v)}>
      <SelectTrigger className={cn('w-full sm:w-44', className)} aria-label={placeholder}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function DataTable<T>({
  columns, rows, isLoading, error, onRetry, sort, onSort, rowKey, onRowClick, empty,
  total, page, pageSize, onPageChange,
}: {
  columns: Column<T>[]
  rows: T[] | undefined
  isLoading?: boolean
  error?: unknown
  onRetry?: () => void
  sort?: SortState
  onSort?: (column: string) => void
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  empty?: ReactNode
  total?: number
  page?: number
  pageSize?: number
  onPageChange?: (p: number) => void
}) {
  if (isLoading) return <TableSkeleton cols={Math.min(columns.length, 6)} />
  if (error) return <ErrorState error={error} onRetry={onRetry} />
  if (!rows?.length) return <>{empty ?? <EmptyState title="Nenhum registro encontrado" description="Ajuste os filtros ou a busca." />}</>

  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((c) => (
              <TableHead key={c.key} className={c.headClassName} aria-sort={sort && c.sortKey === sort.column ? (sort.ascending ? 'ascending' : 'descending') : undefined}>
                {c.sortKey && onSort ? (
                  <button type="button" onClick={() => onSort(c.sortKey!)} className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground">
                    {c.header}
                    {sort?.column === c.sortKey ? (sort.ascending ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowUpDown className="size-3 opacity-40" />}
                  </button>
                ) : (
                  c.header
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={rowKey(row)}
              className={cn(onRowClick && 'cursor-pointer')}
              onClick={onRowClick ? (e) => {
                if ((e.target as HTMLElement).closest('button, a, [role="menuitem"], input')) return
                onRowClick(row)
              } : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(row) } : undefined}
              tabIndex={onRowClick ? 0 : undefined}
            >
              {columns.map((c) => (
                <TableCell key={c.key} className={c.className}>{c.cell(row)}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {total !== undefined && page !== undefined && pageSize && onPageChange && (
        <Pagination total={total} page={page} pageSize={pageSize} onPageChange={onPageChange} />
      )}
    </div>
  )
}

export function Pagination({ total, page, pageSize, onPageChange }: { total: number; page: number; pageSize: number; onPageChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : page * pageSize + 1
  const to = Math.min(total, (page + 1) * pageSize)
  return (
    <div className="flex flex-col items-center justify-between gap-2 border-t px-5 py-3 text-xs text-muted-foreground sm:flex-row">
      <span>{formatNumber(from)}–{formatNumber(to)} de {formatNumber(total)}</span>
      <div className="flex items-center gap-2">
        <span>Página {page + 1} de {pages}</span>
        <Button variant="outline" size="icon-sm" onClick={() => onPageChange(page - 1)} disabled={page === 0} aria-label="Página anterior"><ChevronLeft /></Button>
        <Button variant="outline" size="icon-sm" onClick={() => onPageChange(page + 1)} disabled={page + 1 >= pages} aria-label="Próxima página"><ChevronRight /></Button>
      </div>
    </div>
  )
}

export function TableToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-col gap-2 border-b p-3 sm:flex-row sm:flex-wrap sm:items-center sm:px-4', className)}>{children}</div>
}

/** Escapa caracteres especiais para filtros ilike/or do PostgREST. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_,()*]/g, (c) => `\\${c}`).replace(/"/g, '')
}
