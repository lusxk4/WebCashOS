import { useState } from 'react'
import { Check, Copy, KeyRound, Link2, Plus, Power, RefreshCw, ShieldCheck, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useStepUp } from '@/app/step-up'
import { FormField } from '@/components/shared/form-field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage, type StepUpResult } from '@/lib/errors'
import { formatDateTime, formatRelative } from '@/lib/format'
import { functionsUrl, supabase } from '@/lib/supabase'
import { planLabel, runSystemCommand, SYSTEM_STATUS, useConnectedSystems, useInvalidateSystems, useSystemEvents, type ConnectedSystem } from './api'
import { CommandHistory } from './external-account-card'

function CopyField({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [done, setDone] = useState(false)
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-1 flex items-center gap-1 rounded-md border bg-muted/40 py-1 pr-1 pl-2.5">
        <code className={`min-w-0 flex-1 text-xs ${secret ? 'break-all' : 'truncate'}`}>{value}</code>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Copiar ${label}`}
          onClick={() => { void navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }}>
          {done ? <Check /> : <Copy />}
        </Button>
      </div>
    </div>
  )
}

const webhookUrl = (id: string) => `${functionsUrl}/system-webhook/${id}`

/** Mostra o segredo uma única vez, com tudo que precisa ir para o .env do sistema. */
function SecretDialog({ data, onClose }: { data: { system: string; id: string; secret: string } | null; onClose: () => void }) {
  return (
    <Dialog open={!!data} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary"><KeyRound className="size-5" /></div>
          <DialogTitle>Configure o {data?.system}</DialogTitle>
          <DialogDescription>Coloque estas duas variáveis no ambiente do {data?.system} (Hostinger/servidor). O segredo aparece só agora; se perder, gere outro.</DialogDescription>
        </DialogHeader>
        {data && (
          <div className="space-y-3">
            <CopyField label="WEBCASH_WEBHOOK_URL" value={webhookUrl(data.id)} />
            <CopyField label="WEBCASH_SECRET" value={data.secret} secret />
            <CopyField label="Tudo junto (.env)" value={`WEBCASH_WEBHOOK_URL=${webhookUrl(data.id)}\nWEBCASH_SECRET=${data.secret}`} secret />
          </div>
        )}
        <DialogFooter><Button onClick={onClose}>Já copiei</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ConnectedSystemsSection({ companyId, companyName }: { companyId: string | null; companyName?: string }) {
  const { can } = useAuth()
  const systems = useConnectedSystems(companyId)
  const [adding, setAdding] = useState(false)
  const [secret, setSecret] = useState<{ system: string; id: string; secret: string } | null>(null)
  const canEdit = companyId ? can('integrations.edit', companyId) : false
  const list = systems.data ?? []

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Sistemas conectados</h2>
          <p className="text-xs text-muted-foreground">Seus SaaS (ex.: BookWeb) ligados ao WebCash: contas, assinaturas e cobranças espelhadas aqui, e ações enviadas daqui.</p>
        </div>
        {canEdit && list.length === 0 && <Button size="sm" onClick={() => setAdding(true)}><Plus /> Conectar sistema</Button>}
      </div>
      {systems.isLoading ? <Skeleton className="h-40" /> : list.length === 0 ? (
        <Card><CardContent className="flex flex-col items-start gap-2 py-6 text-sm text-muted-foreground">
          <p className="flex items-center gap-2"><Link2 className="size-4" /> {companyId ? `Nenhum sistema conectado a ${companyName ?? 'esta empresa'}.` : 'Selecione uma empresa no topo para conectar um sistema.'}</p>
          {canEdit && <Button variant="outline" size="sm" onClick={() => setAdding(true)}><Plus /> Conectar sistema</Button>}
        </CardContent></Card>
      ) : (
        <div className="grid gap-4">
          {list.map((s) => <SystemCard key={s.id} system={s} onSecret={setSecret} />)}
        </div>
      )}
      {companyId && <AddSystemDialog open={adding} onOpenChange={setAdding} companyId={companyId} onCreated={setSecret} />}
      <SecretDialog data={secret} onClose={() => setSecret(null)} />
    </section>
  )
}

function AddSystemDialog({ open, onOpenChange, companyId, onCreated }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  companyId: string
  onCreated: (d: { system: string; id: string; secret: string }) => void
}) {
  const { runCritical } = useStepUp()
  const invalidate = useInvalidateSystems()
  const [name, setName] = useState('BookWeb')
  const [url, setUrl] = useState('https://')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Conectar sistema</DialogTitle>
          <DialogDescription>Informe o endereço onde o sistema está publicado. Depois você copia o segredo para o servidor dele.</DialogDescription>
        </DialogHeader>
        <form id="add-system" className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            const r = await runCritical(async () => {
              const { data, error } = await supabase.rpc('create_connected_system', { p_company_id: companyId, p_name: name, p_base_url: url })
              if (error) throw error
              return data as unknown as StepUpResult & { system_id?: string; secret?: string }
            })
            if (!r.ok) { toast.error(r.message ?? 'Não foi possível conectar.'); return }
            invalidate()
            onOpenChange(false)
            onCreated({ system: name.trim(), id: r.system_id!, secret: r.secret! })
          } catch (err) { toast.error(getErrorMessage(err)) } finally { setBusy(false) }
        }}>
          <FormField label="Nome" htmlFor="sys-name" required><Input id="sys-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></FormField>
          <FormField label="Endereço do sistema" htmlFor="sys-url" required hint="Ex.: https://bookweb.com.br"><Input id="sys-url" value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" /></FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button type="submit" form="add-system" loading={busy}>Conectar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SystemCard({ system, onSecret }: { system: ConnectedSystem; onSecret: (d: { system: string; id: string; secret: string }) => void }) {
  const { can } = useAuth()
  const { runCritical } = useStepUp()
  const invalidate = useInvalidateSystems()
  const events = useSystemEvents(system.id)
  const canEdit = can('integrations.edit', system.company_id)
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState(system.base_url)
  const st = SYSTEM_STATUS[system.status]
  const plans = system.capabilities?.plans ?? []

  const command = async (action: 'ping' | 'sync_all') => {
    setBusy(action)
    try {
      const r = await runSystemCommand({ systemId: system.id, action })
      invalidate()
      if (!r.ok) toast.error(r.message ?? 'Falhou.')
      else toast.success(action === 'ping' ? `Conexão com ${system.name} funcionando` : 'Sincronização iniciada: as contas chegam em instantes')
    } catch (e) { toast.error(getErrorMessage(e)) } finally { setBusy(null) }
  }
  const update = async (args: { p_base_url?: string; p_enabled?: boolean }) => {
    setBusy('update')
    try {
      const { data, error } = await supabase.rpc('update_connected_system', { p_system_id: system.id, ...args } as never)
      if (error) throw error
      const r = data as unknown as StepUpResult
      if (!r.ok) toast.error(r.message ?? 'Falhou.'); else { toast.success('Sistema atualizado'); setEditing(false) }
      invalidate()
    } catch (e) { toast.error(getErrorMessage(e)) } finally { setBusy(null) }
  }
  const rotate = async () => {
    setBusy('rotate')
    try {
      const r = await runCritical(async () => {
        const { data, error } = await supabase.rpc('rotate_connected_system_secret', { p_system_id: system.id })
        if (error) throw error
        return data as unknown as StepUpResult & { secret?: string }
      })
      if (!r.ok) { toast.error(r.message ?? 'Falhou.'); return }
      invalidate()
      onSecret({ system: system.name, id: system.id, secret: r.secret! })
    } catch (e) { toast.error(getErrorMessage(e)) } finally { setBusy(null) }
  }

  return (
    <Card data-testid="connected-system">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex flex-wrap items-center gap-2"><Link2 className="size-4 text-muted-foreground" /> {system.name} <Badge variant={st.variant} dot>{st.label}</Badge></CardTitle>
          <CardDescription className="truncate">{system.base_url}</CardDescription>
        </div>
        {canEdit && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => void command('ping')} loading={busy === 'ping'} disabled={system.status === 'disabled'}><Zap /> Testar</Button>
            <Button variant="outline" size="sm" onClick={() => void command('sync_all')} loading={busy === 'sync_all'} disabled={system.status === 'disabled'}><RefreshCw /> Sincronizar tudo</Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {system.status === 'pending' && (
          <p className="flex items-start gap-2 rounded-md border border-dashed p-3 text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
            Configure WEBCASH_WEBHOOK_URL e WEBCASH_SECRET no servidor do {system.name} e clique em <strong className="text-foreground">Testar</strong>.
          </p>
        )}
        {system.last_error && <p className="text-xs text-destructive">Último erro: {system.last_error}</p>}
        <CopyField label="URL de avisos (WEBCASH_WEBHOOK_URL)" value={webhookUrl(system.id)} />
        <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
          <p>Segredo: <span className="font-mono text-foreground">••••{system.secret_hint}</span></p>
          <p>Último aviso: {system.last_event_at ? formatRelative(system.last_event_at) : 'nenhum'}</p>
          <p>Última sincronização: {system.last_sync_at ? formatRelative(system.last_sync_at) : 'nunca'}</p>
        </div>
        {plans.length > 0 && (
          <div className="flex flex-wrap gap-1.5">{plans.map((p) => <Badge key={p.code} variant="outline">{planLabel(p)}</Badge>)}</div>
        )}
        {canEdit && (
          editing ? (
            <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); void update({ p_base_url: url }) }}>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Endereço do sistema" />
              <div className="flex gap-2"><Button type="submit" size="sm" loading={busy === 'update'}>Salvar</Button><Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button></div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>Alterar endereço</Button>
              <Button variant="ghost" size="sm" onClick={() => void rotate()} loading={busy === 'rotate'}><KeyRound /> Gerar novo segredo</Button>
              <Button variant="ghost" size="sm" onClick={() => void update({ p_enabled: system.status === 'disabled' })} loading={busy === 'update'}>
                <Power /> {system.status === 'disabled' ? 'Reativar' : 'Desativar'}
              </Button>
            </div>
          )
        )}
        <CommandHistory systemId={system.id} systemName={system.name} />
        {!!events.data?.length && (
          <div>
            <p className="mb-2 text-sm font-medium">Avisos recebidos</p>
            <ul className="divide-y rounded-lg border">
              {events.data.slice(0, 8).map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <span className="min-w-0 truncate"><span className="font-mono">{e.event_type}</span>{e.error ? <span className="text-destructive"> · {e.error}</span> : ''}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <Badge variant={e.status === 'processed' ? 'success' : e.status === 'failed' ? 'destructive' : 'secondary'}>
                      {e.status === 'processed' ? 'Aplicado' : e.status === 'failed' ? 'Falhou' : e.status === 'ignored' ? 'Ignorado' : 'Recebido'}
                    </Badge>
                    <span className="tabular text-muted-foreground">{formatDateTime(e.received_at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
