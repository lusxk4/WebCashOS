import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { Pagination } from '@/components/shared/data-table'
import { EmptyState } from '@/components/shared/states'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatNumber, toNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { formatReportCell, NUMERIC_FORMATS, type ReportPayload } from './api'

const PAGE = 25

/** Tabela genérica de relatório: ordenação e paginação no cliente sobre o resultado do servidor. */
export function ReportTable({ report }: { report: ReportPayload }) {
  const [sort, setSort] = useState<{ key: string; asc: boolean } | null>(null)
  const [page, setPage] = useState(0)

  const rows = useMemo(() => {
    if (!sort) return report.rows
    const col = report.columns.find((c) => c.key === sort.key)
    const numeric = col && (NUMERIC_FORMATS.has(col.format))
    return [...report.rows].sort((a, b) => {
      const va = a[sort.key]
      const vb = b[sort.key]
      if (va === null || va === undefined) return 1
      if (vb === null || vb === undefined) return -1
      const r = numeric ? toNumber(va as number) - toNumber(vb as number) : String(va).localeCompare(String(vb), 'pt-BR')
      return sort.asc ? r : -r
    })
  }, [report.rows, report.columns, sort])

  if (!report.rows.length) {
    return <EmptyState title="Nenhum registro no período" description="Ajuste o período, a empresa ou os filtros." />
  }
  const pageRows = rows.slice(page * PAGE, page * PAGE + PAGE)
  const toggle = (key: string) => {
    setPage(0)
    setSort((s) => (s?.key === key ? { key, asc: !s.asc } : { key, asc: false }))
  }
  const truncated = report.total_rows !== undefined && report.total_rows > report.rows.length

  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {report.columns.map((c, i) => (
              <TableHead key={c.key} className={cn(NUMERIC_FORMATS.has(c.format) && 'text-right', i > 2 && 'hidden md:table-cell')}
                aria-sort={sort?.key === c.key ? (sort.asc ? 'ascending' : 'descending') : undefined}>
                <button type="button" onClick={() => toggle(c.key)} className={cn('-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground', NUMERIC_FORMATS.has(c.format) && 'flex-row-reverse')}>
                  {c.label}
                  {sort?.key === c.key ? (sort.asc ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowUpDown className="size-3 opacity-40" />}
                </button>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {pageRows.map((row, ri) => (
            <TableRow key={ri}>
              {report.columns.map((c, i) => (
                <TableCell key={c.key} className={cn(NUMERIC_FORMATS.has(c.format) && 'text-right tabular', ['date', 'datetime', 'month'].includes(c.format) && 'tabular whitespace-nowrap',
                  i > 2 && 'hidden md:table-cell', i === 0 && 'max-w-[11rem] truncate font-medium sm:max-w-xs')}>
                  {formatReportCell(row[c.key], c.format)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
        {report.totals && (
          <TableFooter>
            <TableRow className="hover:bg-transparent">
              {report.columns.map((c, i) => (
                <TableCell key={c.key} className={cn('font-semibold', NUMERIC_FORMATS.has(c.format) && 'text-right tabular', i > 2 && 'hidden md:table-cell')}>
                  {report.totals?.[c.key] === undefined ? '' : formatReportCell(report.totals?.[c.key], c.format)}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
      {report.rows.length > PAGE && <Pagination total={report.rows.length} page={page} pageSize={PAGE} onPageChange={setPage} />}
      {truncated && (
        <p className="border-t px-5 py-3 text-xs text-muted-foreground">
          Exibindo {formatNumber(report.rows.length)} de {formatNumber(report.total_rows)} registros. A exportação inclui até {formatNumber(10000)}.
        </p>
      )}
    </div>
  )
}
