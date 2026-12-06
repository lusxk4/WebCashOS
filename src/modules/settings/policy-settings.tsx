import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Bell, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useStepUp } from '@/app/step-up'
import { FormField } from '@/components/shared/form-field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { getErrorMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import {
  MANDATORY_NOTIFICATIONS, NOTIFICATION_TYPES, updateSystemSetting, useInvalidateSettings,
  type NotificationSettings, type RetentionSettings, type SecuritySettings,
} from './api'

interface FieldDef { key: string; label: string; hint: string; min: number; max: number; unit: string }

const SECURITY_FIELDS: FieldDef[] = [
  { key: 'step_up_max_age_seconds', label: 'Validade da reautenticação', hint: 'Tempo após a última verificação (MFA/senha) em que operações críticas são aceitas.', min: 120, max: 3600, unit: 'segundos' },
  { key: 'confirmation_max_attempts', label: 'Tentativas da senha especial', hint: 'Erros consecutivos antes do bloqueio temporário.', min: 3, max: 10, unit: 'tentativas' },
  { key: 'confirmation_lock_minutes', label: 'Duração do bloqueio', hint: 'Tempo de bloqueio após exceder as tentativas.', min: 5, max: 1440, unit: 'minutos' },
]
const RETENTION_FIELDS: FieldDef[] = [
  { key: 'audit_days', label: 'Logs de auditoria', hint: 'Registros mais antigos são apagados pelo job diário (mínimo de 1 ano).', min: 365, max: 3650, unit: 'dias' },
  { key: 'company_recovery_days', label: 'Recuperação de empresa excluída', hint: 'Prazo para restaurar antes da exclusão definitiva.', min: 7, max: 365, unit: 'dias' },
  { key: 'webhook_days', label: 'Eventos de webhook', hint: 'Eventos recebidos dos gateways.', min: 30, max: 1825, unit: 'dias' },
  { key: 'notification_days', label: 'Notificações', hint: 'Notificações lidas e não lidas.', min: 30, max: 730, unit: 'dias' },
]

/** Formulário de política crítica: alterar exige a senha especial e MFA recente (validados no servidor). */
export function PolicyCard({ kind, value, updatedAt }: { kind: 'security' | 'retention'; value: SecuritySettings | RetentionSettings | undefined; updatedAt?: string }) {
  const { context } = useAuth()
  const { runCritical } = useStepUp()
  const invalidate = useInvalidateSettings()
  const fields = kind === 'security' ? SECURITY_FIELDS : RETENTION_FIELDS
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState(false)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (value) setDraft(Object.fromEntries(fields.map((f) => [f.key, String((value as unknown as Record<string, number>)[f.key] ?? '')])))
  }, [value, fields])

  const invalid = fields.filter((f) => {
    const n = Number(draft[f.key])
    return !/^\d+$/.test(draft[f.key] ?? '') || n < f.min || n > f.max
  }).map((f) => f.key)
  const dirty = !!value && fields.some((f) => String((value as unknown as Record<string, number>)[f.key]) !== draft[f.key])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const payload = Object.fromEntries(fields.map((f) => [f.key, Number(draft[f.key])]))
      const res = await runCritical(() => updateSystemSetting(kind, payload, password))
      if (res.ok) {
        toast.success('Política atualizada', { description: 'A alteração foi registrada na auditoria.' })
        setConfirming(false)
        invalidate()
      } else {
        setError(res.message ?? 'Não foi possível confirmar a operação.')
        if (res.error === 'invalid_confirmation_password' || res.error === 'locked') setPassword('')
      }
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Lock className="size-4 text-muted-foreground" /> {kind === 'security' ? 'Políticas de segurança' : 'Retenção de dados'}</CardTitle>
        <CardDescription>
          {kind === 'security'
            ? 'Regras para operações críticas (exclusão de empresas, estornos, alteração de políticas).'
            : 'Prazos aplicados pelo job diário de retenção. Registros financeiros (faturas, pagamentos e livro-razão) não são apagados.'}
          {updatedAt && ` Última alteração em ${formatDateTime(updatedAt)}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => (
          <FormField key={f.key} label={f.label} htmlFor={`${kind}-${f.key}`} hint={`${f.hint} De ${formatNumber(f.min)} a ${formatNumber(f.max)} ${f.unit}.`}
            error={invalid.includes(f.key) && draft[f.key] !== undefined ? `Informe um valor entre ${f.min} e ${f.max}` : undefined}>
            <div className="flex items-center gap-2">
              <Input id={`${kind}-${f.key}`} inputMode="numeric" className="tabular w-32" value={draft[f.key] ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value.replace(/\D/g, '').slice(0, 5) }))} />
              <span className="text-sm text-muted-foreground">{f.unit}</span>
            </div>
          </FormField>
        ))}
      </CardContent>
      <CardFooter className="justify-end border-t pt-4">
        <Button disabled={!dirty || invalid.length > 0} onClick={() => { setPassword(''); setError(null); setConfirming(true) }}>Salvar política</Button>
      </CardFooter>

      <Dialog open={confirming} onOpenChange={(o) => !busy && setConfirming(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirmar alteração crítica</DialogTitle>
            <DialogDescription>Alterações de política exigem a senha especial de confirmação e uma verificação recente do autenticador.</DialogDescription>
          </DialogHeader>
          {!context?.has_confirmation_password ? (
            <div className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground dark:text-warning" />
              <p>Defina sua <strong>senha especial de confirmação</strong> em Minha conta → Segurança antes de alterar políticas.</p>
            </div>
          ) : (
            <form id={`confirm-${kind}`} onSubmit={submit} className="space-y-3">
              <FormField label="Senha especial de confirmação" htmlFor={`pw-${kind}`}>
                <Input id={`pw-${kind}`} type="password" autoComplete="off" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
              </FormField>
              {error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy}>Cancelar</Button>
            <Button type="submit" form={`confirm-${kind}`} loading={busy} disabled={!context?.has_confirmation_password || !password}>Confirmar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

const JOB_LABELS: Record<string, string> = {
  daily_billing: 'Faturamento diário (faturas, vencimentos, inadimplência e lembretes)', retention: 'Retenção de dados',
}

export function JobsStatusCard() {
  const jobs = useQuery({
    queryKey: ['system-jobs'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('system_jobs_status')
      if (error) throw error
      return data
    },
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rotinas automáticas</CardTitle>
        <CardDescription>Última execução registrada de cada job agendado (pg_cron, horário de Brasília).</CardDescription>
      </CardHeader>
      <CardContent>
        {jobs.isLoading ? <p className="text-sm text-muted-foreground">Carregando…</p>
          : jobs.error ? <p className="text-sm text-destructive">{getErrorMessage(jobs.error)}</p>
          : !jobs.data?.length ? <p className="text-sm text-muted-foreground">Nenhuma execução registrada ainda. Verifique se o pg_cron está habilitado no projeto (veja o README).</p>
          : (
            <ul className="divide-y text-sm">
              {jobs.data.map((j) => (
                <li key={j.job} className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="font-medium">{JOB_LABELS[j.job] ?? j.job}</span>
                  <span className="tabular text-muted-foreground">
                    {j.finished_at ? `Concluído em ${formatDateTime(j.finished_at)}` : j.last_run_date ? `Referência ${formatDate(j.last_run_date)} (sem conclusão)` : '—'}
                  </span>
                </li>
              ))}
            </ul>
          )}
      </CardContent>
    </Card>
  )
}

export function NotificationSettingsCard({ value }: { value: NotificationSettings | undefined }) {
  const invalidate = useInvalidateSettings()
  const [pending, setPending] = useState<string | null>(null)
  const disabled = new Set(value?.disabled_types ?? [])

  const toggle = async (key: string, on: boolean) => {
    const next = new Set(disabled)
    if (on) next.delete(key)
    else next.add(key)
    setPending(key)
    try {
      await updateSystemSetting('notifications', { disabled_types: [...next] })
      invalidate()
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setPending(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Bell className="size-4 text-muted-foreground" /> Notificações</CardTitle>
        <CardDescription>Tipos de notificação gerados para todas as empresas. Cada notificação só chega a quem tem permissão no módulo e na empresa correspondentes.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        <ul className="divide-y">
          {NOTIFICATION_TYPES.map((t) => (
            <li key={t.key} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{t.label}</p>
                <p className="text-xs text-muted-foreground">{t.description}</p>
              </div>
              <Switch checked={!disabled.has(t.key)} disabled={!value || pending !== null} onCheckedChange={(v) => void toggle(t.key, v)} aria-label={t.label} />
            </li>
          ))}
        </ul>
        <div className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
          <p className="mb-1.5 font-medium text-foreground">Sempre ativas (segurança e conformidade)</p>
          <div className="flex flex-wrap gap-1.5">{MANDATORY_NOTIFICATIONS.map((m) => <Badge key={m} variant="outline">{m}</Badge>)}</div>
          <p className="mt-2">Envio por e-mail e WhatsApp: <strong className="text-foreground">Não configurado</strong> (veja Integrações).</p>
        </div>
      </CardContent>
    </Card>
  )
}
