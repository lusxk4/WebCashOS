// PDF tabular gerado no servidor (pdf-lib, fontes padrão — sem downloads em tempo de execução).
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'npm:pdf-lib@1.17.1'
import { formatCell, formatDateTimeBR, metricChange, periodLabel, scopeLabel, type ReportPayload } from './format.ts'

export const PDF_MAX_ROWS = 3000

const C = {
  text: rgb(0.06, 0.09, 0.16),
  muted: rgb(0.39, 0.45, 0.55),
  border: rgb(0.89, 0.91, 0.94),
  zebra: rgb(0.973, 0.98, 0.988),
  header: rgb(0.945, 0.957, 0.969),
  brand: rgb(0.31, 0.27, 0.9),
  up: rgb(0.02, 0.47, 0.34),
  down: rgb(0.75, 0.11, 0.11),
}
const RIGHT = new Set(['number', 'currency', 'percent'])

/** Substitui caracteres que a fonte padrão (WinAnsi) não codifica. */
export function makeSanitizer(font: PDFFont) {
  const cache = new Map<string, boolean>()
  return (text: string): string => {
    let out = ''
    for (const ch of text.replace(/\s+/g, ' ')) {
      let ok = cache.get(ch)
      if (ok === undefined) {
        try { font.encodeText(ch); ok = true } catch { ok = false }
        cache.set(ch, ok)
      }
      out += ok ? ch : ch === '≈' ? '~' : ch === '→' ? '->' : '?'
    }
    return out
  }
}

function truncate(font: PDFFont, text: string, size: number, max: number): string {
  if (font.widthOfTextAtSize(text, size) <= max) return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (font.widthOfTextAtSize(text.slice(0, mid) + '…', size) <= max) lo = mid
    else hi = mid - 1
  }
  return lo > 0 ? text.slice(0, lo) + '…' : ''
}

export async function toPdf(r: ReportPayload, generatedBy?: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle(r.title)
  doc.setAuthor('WebCash OS')
  doc.setCreator('WebCash OS')
  doc.setProducer('WebCash OS')
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const clean = makeSanitizer(font)

  const landscape = r.columns.length > 6
  const [W, H] = landscape ? [841.89, 595.28] : [595.28, 841.89]
  const M = 36
  const contentW = W - 2 * M
  const FOOTER = 28
  const size = 8
  const rowH = 16
  const pad = 4

  const rows = r.rows.slice(0, PDF_MAX_ROWS)
  const cells = rows.map((row) => r.columns.map((c) => clean(formatCell(row[c.key], c.format))))
  const totals = r.totals ? r.columns.map((c) => (r.totals?.[c.key] === undefined ? '' : clean(formatCell(r.totals?.[c.key], c.format)))) : null

  // Larguras: natural (cabeçalho e amostra de valores); colunas de texto encolhem se faltar espaço.
  const sample = cells.slice(0, 400)
  const natural = r.columns.map((c, i) => {
    const values = sample.map((row) => font.widthOfTextAtSize(row[i], size))
    if (totals) values.push(bold.widthOfTextAtSize(totals[i], size))
    return Math.min(Math.max(bold.widthOfTextAtSize(clean(c.label), size), ...values, 24) + pad * 2 + 1, 260)
  })
  let widths = [...natural]
  const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)
  if (sum(widths) > contentW) {
    // Números e datas mantêm a largura natural; o espaço restante é repartido entre as colunas de
    // texto por preenchimento progressivo (as estreitas ficam inteiras, as largas são truncadas).
    const fixed = r.columns.map((c) => RIGHT.has(c.format) || c.format === 'date' || c.format === 'month' || c.format === 'datetime')
    const flexIdx = widths.map((_, i) => i).filter((i) => !fixed[i]).sort((a, b) => widths[a] - widths[b])
    let room = contentW - sum(widths.filter((_, i) => fixed[i]))
    if (flexIdx.length && room >= flexIdx.length * 36) {
      flexIdx.forEach((i, k) => {
        const share = room / (flexIdx.length - k)
        widths[i] = Math.min(widths[i], share)
        room -= widths[i]
      })
    }
    const scale = contentW / sum(widths)
    if (scale < 1) widths = widths.map((w) => w * scale)
  } else {
    const extra = (contentW - sum(widths)) / widths.length
    widths = widths.map((w) => w + extra)
  }

  const pages: PDFPage[] = []
  let page!: PDFPage
  let y = 0

  const text = (p: PDFPage, s: string, x: number, yy: number, opts: { f?: PDFFont; size?: number; color?: ReturnType<typeof rgb> } = {}) =>
    p.drawText(clean(s), { x, y: yy, font: opts.f ?? font, size: opts.size ?? size, color: opts.color ?? C.text })

  const drawHeaderRow = () => {
    page.drawRectangle({ x: M, y: y - rowH, width: contentW, height: rowH, color: C.header })
    let x = M
    r.columns.forEach((c, i) => {
      const label = truncate(bold, clean(c.label), size, widths[i] - pad * 2)
      const tw = bold.widthOfTextAtSize(label, size)
      page.drawText(label, { x: RIGHT.has(c.format) ? x + widths[i] - pad - tw : x + pad, y: y - rowH + 5, font: bold, size, color: C.muted })
      x += widths[i]
    })
    y -= rowH
  }

  const newPage = (withTableHeader: boolean) => {
    page = doc.addPage([W, H])
    pages.push(page)
    y = H - M
    if (pages.length > 1) {
      text(page, `${r.title} (continuação)`, M, y - 10, { f: bold, size: 10 })
      y -= 22
    }
    if (withTableHeader) drawHeaderRow()
  }

  // Cabeçalho do documento
  newPage(false)
  text(page, 'WebCash OS', M, y - 9, { f: bold, size: 9, color: C.brand })
  y -= 30
  text(page, r.title, M, y, { f: bold, size: 16 })
  y -= 16
  const metaLines = [`Período: ${periodLabel(r)}`, `Escopo: ${scopeLabel(r)}`,
    `Gerado em ${formatDateTimeBR(r.generated_at)}${generatedBy ? ` por ${generatedBy}` : ''}`]
  for (const line of metaLines) {
    text(page, truncate(font, clean(line), 9, contentW), M, y, { size: 9, color: C.muted })
    y -= 12
  }
  if (r.description) {
    text(page, truncate(font, clean(r.description), 8, contentW), M, y, { size: 8, color: C.muted })
    y -= 12
  }
  y -= 6

  // Indicadores
  if (r.summary.length) {
    const perRow = Math.min(r.summary.length, landscape ? 5 : 3)
    const gap = 8
    const cardW = (contentW - gap * (perRow - 1)) / perRow
    const cardH = 46
    r.summary.forEach((m, idx) => {
      const col = idx % perRow
      if (col === 0 && idx > 0) y -= cardH + gap
      const x = M + col * (cardW + gap)
      page.drawRectangle({ x, y: y - cardH, width: cardW, height: cardH, borderColor: C.border, borderWidth: 0.8, color: rgb(1, 1, 1) })
      text(page, truncate(font, clean(m.label), 7.5, cardW - 12), x + 6, y - 12, { size: 7.5, color: C.muted })
      text(page, truncate(bold, clean(formatCell(m.value, m.format)), 12, cardW - 12), x + 6, y - 28, { f: bold, size: 12 })
      const change = metricChange(m)
      if (change) {
        const up = change.startsWith('+')
        text(page, truncate(font, clean(change), 7, cardW - 12), x + 6, y - 39, { size: 7, color: change.startsWith('-') ? C.down : up ? C.up : C.muted })
      }
    })
    y -= cardH + 16
  }

  // Tabela
  if (y - rowH * 2 < M + FOOTER) newPage(true)
  else drawHeaderRow()
  if (!rows.length) {
    text(page, 'Nenhum registro para os filtros selecionados.', M + pad, y - 12, { size: 9, color: C.muted })
    y -= rowH
  }
  cells.forEach((row, ri) => {
    if (y - rowH < M + FOOTER) newPage(true)
    if (ri % 2 === 1) page.drawRectangle({ x: M, y: y - rowH, width: contentW, height: rowH, color: C.zebra })
    let x = M
    r.columns.forEach((c, i) => {
      const s = truncate(font, row[i], size, widths[i] - pad * 2)
      const tw = font.widthOfTextAtSize(s, size)
      page.drawText(s, { x: RIGHT.has(c.format) ? x + widths[i] - pad - tw : x + pad, y: y - rowH + 5, font, size, color: C.text })
      x += widths[i]
    })
    y -= rowH
  })
  if (totals) {
    if (y - rowH < M + FOOTER) newPage(true)
    page.drawLine({ start: { x: M, y }, end: { x: M + contentW, y }, thickness: 0.8, color: C.muted })
    let x = M
    r.columns.forEach((c, i) => {
      const s = truncate(bold, totals[i], size, widths[i] - pad * 2)
      const tw = bold.widthOfTextAtSize(s, size)
      page.drawText(s, { x: RIGHT.has(c.format) ? x + widths[i] - pad - tw : x + pad, y: y - rowH + 5, font: bold, size, color: C.text })
      x += widths[i]
    })
    y -= rowH
  }
  const available = r.total_rows ?? r.rows.length
  if (available > rows.length) {
    if (y - 20 < M + FOOTER) newPage(false)
    text(page, `Exibindo ${rows.length} de ${available} registros. Para a lista completa, exporte em Excel ou CSV ou refine os filtros.`, M, y - 14, { size: 8, color: C.muted })
  }

  // Rodapé com paginação
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: M + 14 }, end: { x: W - M, y: M + 14 }, thickness: 0.5, color: C.border })
    text(p, 'WebCash OS · Documento confidencial · Gerado no servidor', M, M + 3, { size: 7, color: C.muted })
    const label = `Página ${i + 1} de ${pages.length}`
    text(p, label, W - M - font.widthOfTextAtSize(label, 7), M + 3, { size: 7, color: C.muted })
  })

  return await doc.save()
}
