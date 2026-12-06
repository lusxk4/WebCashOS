// @vitest-environment node
import { unzipSync, strFromU8 } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import { csvCell, neutralizeFormula, toCsv } from './csv'
import { exportFileName, formatCell, metricChange, type ReportPayload } from './format'
import { columnLetter, excelDateSerial, excelDateTimeSerial, toXlsx, xmlEscape } from './xlsx'
import { toPdf } from './pdf'

const report: ReportPayload = {
  key: 'revenue',
  title: 'Faturamento por empresa',
  description: 'Descrição com acentuação: ção, ã, é ≈ teste',
  period: { from: '2026-03-01', to: '2026-03-31' },
  previous: { from: '2026-01-29', to: '2026-02-28' },
  generated_at: '2026-04-01T15:30:00Z',
  scope: { company_id: null, companies: ['BookWeb', 'WebGym'] },
  summary: [
    { key: 'billed', label: 'Faturado', value: 1500, previous: 1000, format: 'currency' },
    { key: 'rate', label: '% recebido', value: 0.8, previous: null, format: 'percent' },
  ],
  columns: [
    { key: 'company_name', label: 'Empresa', format: 'text' },
    { key: 'billed', label: 'Faturado', format: 'currency' },
    { key: 'rate', label: '% recebido', format: 'percent' },
    { key: 'due', label: 'Vencimento', format: 'date' },
    { key: 'n', label: 'Faturas', format: 'number' },
  ],
  rows: [
    { company_name: 'WebGym; "Matriz"', billed: 1234.5, rate: 0.8123, due: '2026-03-07', n: 3 },
    { company_name: '=HYPERLINK("x")', billed: -10, rate: null, due: null, n: 0 },
  ],
  totals: { company_name: 'Total', billed: 1224.5, n: 3 },
  total_rows: 5,
}

describe('formatação PT-BR', () => {
  it('formata moeda, percentual, datas e mês', () => {
    expect(formatCell(1234.5, 'currency').replace(/\s/g, ' ')).toBe('R$ 1.234,50')
    expect(formatCell(0.1234, 'percent')).toBe('12,3%')
    expect(formatCell('2026-03-07', 'date')).toBe('07/03/2026')
    expect(formatCell('2026-04-01T15:30:00Z', 'datetime')).toBe('01/04/2026 12:30')
    expect(formatCell('2026-03', 'month')).toBe('03/2026')
    expect(formatCell('11987654321', 'phone')).toBe('(11) 98765-4321')
    expect(formatCell(null, 'currency')).toBe('—')
  })
  it('variação contra o período anterior', () => {
    expect(metricChange(report.summary[0])).toBe('+50,0% vs. período anterior')
    expect(metricChange(report.summary[1])).toBeNull()
  })
  it('nome de arquivo sem acentos', () => {
    expect(exportFileName(report, 'csv')).toBe('webcash-faturamento-por-empresa-2026-04-01.csv')
  })
})

describe('CSV', () => {
  it('neutraliza fórmulas e escapa separadores', () => {
    expect(neutralizeFormula('=SUM(A1)')).toBe("'=SUM(A1)")
    expect(neutralizeFormula('+5511')).toBe("'+5511")
    expect(csvCell('a;b', { format: 'text' })).toBe('"a;b"')
    expect(csvCell(1234.5, { format: 'currency' })).toBe('1234,50')
    expect(csvCell(-10, { format: 'currency' })).toBe('-10,00')
    expect(csvCell(0.8123, { format: 'percent' })).toBe('81,23%')
  })
  it('gera arquivo com BOM, cabeçalho, totais e aviso de limite', () => {
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(toCsv(report))
    expect(text.startsWith('﻿')).toBe(true)
    const lines = text.split('\r\n')
    expect(lines).toContain('Empresa;Faturado;% recebido;Vencimento;Faturas')
    expect(lines).toContain('"WebGym; ""Matriz""";1234,50;81,23%;07/03/2026;3')
    expect(lines).toContain(`"'=HYPERLINK(""x"")";-10,00;;;0`)
    expect(lines).toContain('Total;1224,50;;;3')
    expect(text).toContain('Exibindo 2 de 5 registros')
  })
})

describe('XLSX', () => {
  it('auxiliares', () => {
    expect(columnLetter(0)).toBe('A')
    expect(columnLetter(25)).toBe('Z')
    expect(columnLetter(27)).toBe('AB')
    expect(excelDateSerial('2026-03-07')).toBe(46088)
    expect(excelDateSerial('1900-03-01')).toBe(61)
    expect(excelDateTimeSerial('2026-03-07T15:00:00Z')).toBeCloseTo(46088 + 12 / 24, 6)
    expect(xmlEscape('a<b & "c"\u0001')).toBe('a&lt;b &amp; &quot;c&quot;')
  })
  it('gera pacote válido com valores numéricos tipados', () => {
    const files = unzipSync(toXlsx(report))
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml',
      'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml',
    ])
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml'])
    expect(sheet).toContain('<c r="B6" s="2"><v>1234.5</v></c>') // moeda
    expect(sheet).toContain('<c r="C6" s="3"><v>0.8123</v></c>') // percentual
    expect(sheet).toContain('<c r="D6" s="4"><v>46088</v></c>') // data
    expect(sheet).toContain('WebGym; &quot;Matriz&quot;')
    expect(sheet).toContain('<autoFilter ref="A5:E7"/>')
    expect(sheet).toContain('<c r="B8" s="11"><v>1224.5</v></c>') // total em negrito
    expect(strFromU8(files['xl/worksheets/sheet2.xml'])).toContain('+50,0% vs. período anterior')
  })
})

describe('PDF', () => {
  it('gera documento com fonte padrão mesmo com caracteres fora do WinAnsi', async () => {
    const bytes = await toPdf(report, 'usuario@exemplo.com')
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(1)
    expect(doc.getTitle()).toBe('Faturamento por empresa')
  })
  it('pagina tabelas longas', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ company_name: `Empresa ${i}`, billed: i, rate: 0.5, due: '2026-03-01', n: i }))
    const doc = await PDFDocument.load(await toPdf({ ...report, rows, total_rows: 120 }))
    expect(doc.getPageCount()).toBeGreaterThan(2)
  })
})
