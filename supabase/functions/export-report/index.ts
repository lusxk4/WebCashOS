// Exportação de relatórios (CSV, Excel, PDF) gerada no servidor.
// Permissão, isolamento por empresa, limite de taxa e auditoria são decididos no banco pela RPC
// `report_data(..., p_export => true)`, executada com o JWT do próprio usuário.
import { requireUser, userClient } from '../_shared/supabase.ts'
import { corsHeaders, errorResponse, HttpError, preflight, UUID_RE } from '../_shared/http.ts'
import { exportFileName, type ReportPayload } from '../_shared/export/format.ts'
import { toCsv } from '../_shared/export/csv.ts'
import { toXlsx } from '../_shared/export/xlsx.ts'
import { toPdf } from '../_shared/export/pdf.ts'

const FORMATS = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const
type Format = keyof typeof FORMATS
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const KEY_RE = /^[a-z_]{3,40}$/

interface Body {
  report: string
  format: Format
  from: string | null
  to: string | null
  company_id: string | null
  filters: Record<string, string>
}

function validate(raw: unknown): Body {
  const b = (raw ?? {}) as Record<string, unknown>
  const report = String(b.report ?? '')
  const format = String(b.format ?? '') as Format
  if (!KEY_RE.test(report)) throw new HttpError(400, 'invalid_report', 'Relatório inválido.')
  if (!(format in FORMATS)) throw new HttpError(400, 'invalid_format', 'Formato inválido. Use CSV, Excel ou PDF.')
  const date = (v: unknown, label: string) => {
    if (v === null || v === undefined || v === '') return null
    if (!DATE_RE.test(String(v))) throw new HttpError(400, 'invalid_date', `${label} inválida.`)
    return String(v)
  }
  const companyId = b.company_id ? String(b.company_id) : null
  if (companyId && !UUID_RE.test(companyId)) throw new HttpError(400, 'invalid_company', 'Empresa inválida.')
  // Filtros: somente chaves conhecidas, valores curtos em texto.
  const filters: Record<string, string> = {}
  const rawFilters = (b.filters ?? {}) as Record<string, unknown>
  for (const key of ['status', 'search', 'table', 'action', 'actor']) {
    const v = rawFilters[key]
    if (v !== undefined && v !== null && v !== '') filters[key] = String(v).slice(0, 120)
  }
  return { report, format, from: date(b.from, 'Data inicial'), to: date(b.to, 'Data final'), company_id: companyId, filters }
}

Deno.serve(async (req) => {
  const pre = preflight(req)
  if (pre) return pre
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Método não permitido.')
    const client = userClient(req)
    const user = await requireUser(client)
    const body = validate(await req.json().catch(() => null))

    const { data, error } = await client.rpc('report_data', {
      p_report: body.report, p_from: body.from, p_to: body.to, p_company_id: body.company_id,
      p_filters: body.filters, p_export: true, p_format: body.format,
    })
    if (error) {
      // Só os códigos lançados pelas nossas funções trazem mensagens próprias (PT-BR, sem detalhes
      // internos); qualquer outro erro do banco vira uma resposta genérica.
      const known: Record<string, number> = { '42501': 403, '28000': 401, P0001: 429, '22023': 400, P0002: 404 }
      const status = known[error.code ?? '']
      if (!status) {
        console.error('[export-report] erro inesperado', error.code, error.message)
        throw new HttpError(500, 'report_error', 'Não foi possível gerar o relatório. Tente novamente.')
      }
      throw new HttpError(status, error.code, error.message)
    }
    const report = data as ReportPayload

    let bytes: Uint8Array
    if (body.format === 'csv') bytes = toCsv(report)
    else if (body.format === 'xlsx') bytes = toXlsx(report)
    else bytes = await toPdf(report, user.email ?? undefined)

    const filename = exportFileName(report, body.format)
    return new Response(bytes, {
      status: 200,
      headers: {
        ...corsHeaders(req),
        'Access-Control-Expose-Headers': 'Content-Disposition',
        'Content-Type': FORMATS[body.format],
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    return errorResponse(req, err)
  }
})
