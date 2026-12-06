import { functionsUrl, supabase } from './supabase'

export type ExportFormat = 'csv' | 'xlsx' | 'pdf'

export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
  csv: 'CSV (planilha simples)',
  xlsx: 'Excel (.xlsx)',
  pdf: 'PDF',
}

export interface ExportParams {
  report: string
  format: ExportFormat
  from?: string | null
  to?: string | null
  companyId?: string | null
  filters?: Record<string, string | null | undefined>
}

/** Extrai o nome do arquivo do cabeçalho Content-Disposition. */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  const m = header ? /filename="?([^";]+)"?/i.exec(header) : null
  return m?.[1] ?? fallback
}

/**
 * Gera o arquivo no servidor (Edge Function `export-report`) e dispara o download.
 * Permissão, escopo por empresa, limite de taxa e auditoria são decididos no banco.
 */
export async function downloadExport(params: ExportParams): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Sessão expirada. Entre novamente.')
  const filters = Object.fromEntries(Object.entries(params.filters ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== ''))
  const res = await fetch(`${functionsUrl}/export-report`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      report: params.report, format: params.format, from: params.from ?? null, to: params.to ?? null,
      company_id: params.companyId ?? null, filters,
    }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { message?: string } | null
    throw new Error(body?.message ?? 'Não foi possível gerar o arquivo. Tente novamente.')
  }
  const blob = await res.blob()
  const filename = filenameFromDisposition(res.headers.get('Content-Disposition'), `webcash-${params.report}.${params.format}`)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return filename
}
