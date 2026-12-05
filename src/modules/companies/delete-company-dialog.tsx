import { useEffect, useState } from 'react'
import { AlertTriangle, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useStepUp } from '@/app/step-up'
import { FormField } from '@/components/shared/form-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, formatNumber } from '@/lib/format'
import { useCompanyImpact, useCompanyLifecycle, type Company } from './api'

/**
 * Exclusão protegida (soft delete) ou definitiva (purge). Todas as etapas são validadas no servidor:
 * CEO com MFA (aal2) + autenticação recente, nome digitado, senha especial com limite de tentativas.
 */
export function DeleteCompanyDialog({ company, mode, onOpenChange, onDone }: {
  company: Company | null
  mode: 'delete' | 'purge'
  onOpenChange: (o: boolean) => void
  onDone?: () => void
}) {
  const open = !!company
  const { context } = useAuth()
  const { runCritical } = useStepUp()
  const lifecycle = useCompanyLifecycle()
  const impact = useCompanyImpact(open ? company!.id : null)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) { setName(''); setPassword(''); setError(null) }
  }, [open])

  const purge = mode === 'purge'
  const nameOk = !!company && name === company.name
  const hasPassword = !!context?.has_confirmation_password

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!company || !nameOk || !password) return
    setBusy(true)
    setError(null)
    try {
      const res = await runCritical(() => (purge ? lifecycle.purge : lifecycle.remove)(company.id, name, password))
      if (res.ok) {
        toast.success(purge ? 'Empresa excluída definitivamente' : 'Empresa excluída', {
          description: purge ? 'Dados pessoais anonimizados; registros financeiros preservados.' : `Pode ser restaurada até ${formatDate(String(res.purge_after ?? ''))}.`,
        })
        lifecycle.invalidate()
        onOpenChange(false)
        onDone?.()
      } else {
        setError(res.message ?? 'Não foi possível concluir a operação.')
        if (res.error === 'invalid_confirmation_password' || res.error === 'locked') setPassword('')
      }
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const i = impact.data
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive"><ShieldAlert className="size-5" /></div>
          <DialogTitle>{purge ? 'Excluir definitivamente' : 'Excluir empresa'} {company ? `“${company.name}”` : ''}</DialogTitle>
          <DialogDescription>
            {purge
              ? 'Esta ação é irreversível. Dados pessoais de clientes serão anonimizados, vínculos encerrados e assinaturas canceladas. Faturas, pagamentos e o livro-razão são preservados por obrigação legal.'
              : 'A empresa sai de operação imediatamente e fica em período de recuperação. Após esse prazo, poderá ser excluída definitivamente.'}
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border bg-muted/40 p-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Impacto da operação</p>
          {impact.isLoading ? <Skeleton className="h-16" /> : impact.isError ? (
            <p className="text-sm text-destructive">{getErrorMessage(impact.error)}</p>
          ) : i && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">Clientes</dt><dd className="font-semibold tabular">{formatNumber(i.customers)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Assinaturas ativas</dt><dd className="font-semibold tabular">{formatNumber(i.active_subscriptions)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Funcionários</dt><dd className="font-semibold tabular">{formatNumber(i.members)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Faturas em aberto</dt><dd className="font-semibold tabular">{formatNumber(i.open_invoices)}</dd></div>
              <div className="col-span-2"><dt className="text-xs text-muted-foreground">Valor em aberto</dt><dd className="font-semibold tabular">{formatCurrency(i.open_amount)}</dd></div>
              {!purge && <div className="col-span-full text-xs text-muted-foreground">Período de recuperação: {i.recovery_days} dias.</div>}
            </dl>
          )}
        </div>

        {!hasPassword ? (
          <div className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning" />
            <p>Defina sua <strong>senha especial de confirmação</strong> em Minha conta → Segurança antes de realizar operações críticas.</p>
          </div>
        ) : (
          <form id="delete-company" onSubmit={submit} className="space-y-4">
            <FormField label={`Digite o nome da empresa (${company?.name ?? ''}) para confirmar`} htmlFor="del-name">
              <Input id="del-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} />
            </FormField>
            <FormField label="Senha especial de confirmação" htmlFor="del-pass">
              <Input id="del-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
            </FormField>
            {error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
            <p className="text-xs text-muted-foreground">Você também precisará confirmar um código do aplicativo autenticador caso sua última verificação tenha mais de 10 minutos.</p>
          </form>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button type="submit" form="delete-company" variant="destructive" loading={busy} disabled={!hasPassword || !nameOk || !password || impact.isLoading}>
            {purge ? 'Excluir definitivamente' : 'Excluir empresa'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
