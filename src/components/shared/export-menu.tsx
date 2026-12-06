import { useState } from 'react'
import { Download, FileSpreadsheet, FileText, Sheet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { downloadExport, EXPORT_FORMAT_LABELS, type ExportFormat, type ExportParams } from '@/lib/export'

const ICONS: Record<ExportFormat, typeof FileText> = { csv: Sheet, xlsx: FileSpreadsheet, pdf: FileText }

/**
 * Botão "Exportar" (CSV, Excel, PDF). Só aparece para quem tem a permissão de exportação no
 * escopo atual; o servidor valida novamente e registra a exportação na auditoria.
 */
export function ExportMenu({ permission, params, label = 'Exportar', className, disabled }: {
  permission: string
  params: Omit<ExportParams, 'format'>
  label?: string
  className?: string
  disabled?: boolean
}) {
  const { can } = useAuth()
  const [busy, setBusy] = useState<ExportFormat | null>(null)
  if (!can(permission, params.companyId ?? undefined)) return null

  const run = async (format: ExportFormat) => {
    setBusy(format)
    try {
      const name = await downloadExport({ ...params, format })
      toast.success('Arquivo gerado', { description: name })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar o arquivo.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className={className} loading={busy !== null} disabled={disabled}>
          {busy === null && <Download />} {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Gerado no servidor com os filtros atuais</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {(Object.keys(EXPORT_FORMAT_LABELS) as ExportFormat[]).map((f) => {
          const Icon = ICONS[f]
          return (
            <DropdownMenuItem key={f} onSelect={() => void run(f)} disabled={busy !== null}>
              <Icon /> {EXPORT_FORMAT_LABELS[f]}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
