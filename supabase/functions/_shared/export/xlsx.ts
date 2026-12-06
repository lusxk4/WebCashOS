// Gerador XLSX mínimo (Office Open XML) com tipos reais: números, moeda, percentual e datas
// ficam como valores numéricos formatados — o usuário pode somar e filtrar no Excel.
import { strToU8, zipSync } from 'npm:fflate@0.8.2'
import { formatCell, metricChange, periodLabel, scopeLabel, toNumber, type CellFormat, type ReportPayload } from './format.ts'

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

// Índices de estilo (cellXfs em styles.xml)
const S = {
  header: 1, currency: 2, percent: 3, date: 4, datetime: 5, month: 6, integer: 7, title: 8, meta: 9,
  totalText: 10, totalCurrency: 11, totalPercent: 12, totalInteger: 13, decimal: 14, totalDecimal: 15,
} as const

export function xmlEscape(s: string): string {
  // Remove caracteres de controle inválidos em XML 1.0.
  // deno-lint-ignore no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function columnLetter(index: number): string {
  let n = index + 1
  let s = ''
  while (n > 0) {
    const m = (n - 1) % 26
    s = String.fromCharCode(65 + m) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/** "2026-03-07" → número de série do Excel (dias desde 30/12/1899). */
export function excelDateSerial(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(isoDate)
  if (!m) return null
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? '1')) / 86400000 + 25569
}

/** Instante ISO → série do Excel no horário de São Paulo. */
export function excelDateTimeSerial(iso: string): number | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0')
  const hour = get('hour') % 24
  return Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second')) / 86400000 + 25569
}

function textCell(ref: string, text: string, style = 0): string {
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`
}

function numCell(ref: string, n: number, style: number): string {
  return `<c r="${ref}" s="${style}"><v>${n}</v></c>`
}

function cellXml(ref: string, value: unknown, format: CellFormat, total: boolean): string {
  if (value === null || value === undefined || value === '') return ''
  switch (format) {
    case 'currency': {
      const n = toNumber(value)
      return n === null ? '' : numCell(ref, n, total ? S.totalCurrency : S.currency)
    }
    case 'percent': {
      const n = toNumber(value)
      return n === null ? '' : numCell(ref, n, total ? S.totalPercent : S.percent)
    }
    case 'number': {
      const n = toNumber(value)
      if (n === null) return ''
      const int = Number.isInteger(n)
      return numCell(ref, n, total ? (int ? S.totalInteger : S.totalDecimal) : (int ? S.integer : S.decimal))
    }
    case 'date': {
      const n = excelDateSerial(String(value))
      return n === null ? textCell(ref, String(value)) : numCell(ref, n, S.date)
    }
    case 'datetime': {
      const n = excelDateTimeSerial(String(value))
      return n === null ? textCell(ref, String(value)) : numCell(ref, n, S.datetime)
    }
    case 'month': {
      const n = excelDateSerial(String(value))
      return n === null ? textCell(ref, String(value)) : numCell(ref, n, S.month)
    }
    default:
      return textCell(ref, formatCell(value, format), total ? S.totalText : 0)
  }
}

function sheet(rowsXml: string[], cols: number[], opts: { freezeRow?: number; autoFilter?: string } = {}): string {
  const pane = opts.freezeRow
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${opts.freezeRow}" topLeftCell="A${opts.freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
  const colsXml = cols.length ? `<cols>${cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">${pane}${colsXml}<sheetData>${rowsXml.join('')}</sheetData>${opts.autoFilter ? `<autoFilter ref="${opts.autoFilter}"/>` : ''}</worksheet>`
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${MAIN_NS}">
<numFmts count="5"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00;[Red]\\-&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy"/><numFmt numFmtId="167" formatCode="dd/mm/yyyy\\ hh:mm"/><numFmt numFmtId="168" formatCode="mm/yyyy"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF94A3B8"/></top><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="16">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

export function toXlsx(r: ReportPayload): Uint8Array {
  // Planilha 1 — dados
  const meta = [
    textCell('A1', r.title, S.title),
    textCell('A2', `Período: ${periodLabel(r)}`, S.meta),
    textCell('A3', `Escopo: ${scopeLabel(r)}`, S.meta),
  ]
  const rows: string[] = [
    `<row r="1">${meta[0]}</row>`, `<row r="2">${meta[1]}</row>`, `<row r="3">${meta[2]}</row>`,
  ]
  const headerRow = 5
  rows.push(`<row r="${headerRow}">${r.columns.map((c, i) => textCell(`${columnLetter(i)}${headerRow}`, c.label, S.header)).join('')}</row>`)
  let rn = headerRow
  for (const row of r.rows) {
    rn++
    rows.push(`<row r="${rn}">${r.columns.map((c, i) => cellXml(`${columnLetter(i)}${rn}`, row[c.key], c.format, false)).join('')}</row>`)
  }
  const lastDataRow = rn
  if (r.totals) {
    rn++
    rows.push(`<row r="${rn}">${r.columns.map((c, i) => cellXml(`${columnLetter(i)}${rn}`, r.totals?.[c.key], c.format, true)).join('')}</row>`)
  }
  if (r.total_rows !== undefined && r.total_rows > r.rows.length) {
    rn += 2
    rows.push(`<row r="${rn}">${textCell(`A${rn}`, `Exibindo ${r.rows.length} de ${r.total_rows} registros (limite por exportação). Refine os filtros para exportar o restante.`, S.meta)}</row>`)
  }
  const sample = r.rows.slice(0, 500)
  const widths = r.columns.map((c) => {
    const longest = Math.max(c.label.length, ...sample.map((row) => formatCell(row[c.key], c.format).length))
    return Math.min(Math.max(longest + 2, 9), 50)
  })
  const lastCol = columnLetter(Math.max(r.columns.length - 1, 0))
  const dataSheet = sheet(rows, widths, {
    freezeRow: headerRow,
    autoFilter: r.rows.length ? `A${headerRow}:${lastCol}${lastDataRow}` : undefined,
  })

  // Planilha 2 — resumo (indicadores e comparação com o período anterior)
  const sumRows: string[] = [
    `<row r="1">${textCell('A1', `${r.title} — resumo`, S.title)}</row>`,
    `<row r="2">${textCell('A2', `Período: ${periodLabel(r)}`, S.meta)}</row>`,
    `<row r="3">${textCell('A3', `Escopo: ${scopeLabel(r)}`, S.meta)}</row>`,
    `<row r="5">${['Indicador', 'Valor', 'Período anterior', 'Variação'].map((h, i) => textCell(`${columnLetter(i)}5`, h, S.header)).join('')}</row>`,
  ]
  r.summary.forEach((m, idx) => {
    const n = 6 + idx
    sumRows.push(`<row r="${n}">${textCell(`A${n}`, m.label)}${cellXml(`B${n}`, m.value, m.format, false)}${cellXml(`C${n}`, m.previous, m.format, false)}${textCell(`D${n}`, metricChange(m) ?? '')}</row>`)
  })
  let extra = 7 + r.summary.length
  if (r.previous && r.period_applies !== false) {
    sumRows.push(`<row r="${extra}">${textCell(`A${extra}`, `Período anterior: ${formatCell(r.previous.from, 'date')} a ${formatCell(r.previous.to, 'date')}`, S.meta)}</row>`)
    extra++
  }
  if (r.description) sumRows.push(`<row r="${extra}">${textCell(`A${extra}`, r.description, S.meta)}</row>`)
  const summarySheet = sheet(sumRows, [34, 20, 20, 30])

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Dados" sheetId="1" r:id="rId1"/><sheet name="Resumo" sheetId="2" r:id="rId2"/></sheets>${r.rows.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Dados!$A$${headerRow}:$${lastCol}$${lastDataRow}</definedName></definedNames>` : ''}</workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(STYLES),
    'xl/worksheets/sheet1.xml': strToU8(dataSheet),
    'xl/worksheets/sheet2.xml': strToU8(summarySheet),
  }
  return zipSync(files, { level: 6 })
}
