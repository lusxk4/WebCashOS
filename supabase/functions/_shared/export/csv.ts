// CSV para Excel em PT-BR: separador ";", decimal com vírgula, UTF-8 com BOM, CRLF.
import { formatCell, periodLabel, scopeLabel, toNumber, type ReportColumn, type ReportPayload } from './format.ts'

const NUMERIC = new Set(['number', 'currency'])

/** Evita injeção de fórmula (=, +, -, @, tab, CR no início) em campos de texto. */
export function neutralizeFormula(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
}

function quote(s: string): string {
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function csvCell(value: unknown, col: Pick<ReportColumn, 'format'>): string {
  if (value === null || value === undefined || value === '') return ''
  if (NUMERIC.has(col.format)) {
    const n = toNumber(value)
    if (n === null) return ''
    // Sem separador de milhar, vírgula decimal: o Excel em PT-BR reconhece como número.
    return col.format === 'currency' ? n.toFixed(2).replace('.', ',') : String(n).replace('.', ',')
  }
  if (col.format === 'percent') {
    const n = toNumber(value)
    return n === null ? '' : `${(n * 100).toFixed(2).replace('.', ',')}%`
  }
  const text = col.format === 'text' ? String(value) : formatCell(value, col.format)
  return quote(neutralizeFormula(text))
}

export function toCsv(r: ReportPayload): Uint8Array {
  const lines: string[] = []
  lines.push(quote(neutralizeFormula(r.title)))
  lines.push(quote(`Período: ${periodLabel(r)}`))
  lines.push(quote(`Escopo: ${scopeLabel(r)}`))
  lines.push('')
  lines.push(r.columns.map((c) => quote(neutralizeFormula(c.label))).join(';'))
  for (const row of r.rows) lines.push(r.columns.map((c) => csvCell(row[c.key], c)).join(';'))
  if (r.totals) lines.push(r.columns.map((c) => csvCell(r.totals?.[c.key], c)).join(';'))
  if (r.total_rows !== undefined && r.total_rows > r.rows.length) {
    lines.push('')
    lines.push(quote(`Exibindo ${r.rows.length} de ${r.total_rows} registros (limite por exportação). Refine os filtros para exportar o restante.`))
  }
  const text = '\ufeff' + lines.join('\r\n') + '\r\n'
  return new TextEncoder().encode(text)
}
