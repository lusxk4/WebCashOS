import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Copy, KeyRound, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { FormField } from '@/components/shared/form-field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/errors'
import { onlyDigits } from '@/lib/format'
import { isValidCNPJ, isValidCPF, isValidPhone } from '@/lib/validators'
import { planLabel, runSystemCommand, useConnectedSystems, useInvalidateSystems, type ConnectedSystem } from './api'

/** Mostra a senha provisória uma única vez (nunca é gravada no WebCash). */
export function PasswordRevealDialog({ password, email, systemName, onClose }: {
  password: string | null
  email?: string | null
  systemName: string
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  const text = `Acesso ao ${systemName}\nE-mail: ${email ?? ''}\nSenha provisória: ${password ?? ''}`
  return (
    <Dialog open={!!password} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary"><KeyRound className="size-5" /></div>
          <DialogTitle>Senha provisória</DialogTitle>
          <DialogDescription>Envie ao cliente agora. Ela não fica guardada no WebCash e não será mostrada de novo; no primeiro acesso o {systemName} pede para trocar.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
          {email && <p><span className="text-muted-foreground">E-mail:</span> <span className="font-medium break-all">{email}</span></p>}
          <p className="flex items-center gap-2"><span className="text-muted-foreground">Senha:</span> <code className="rounded bg-background px-2 py-1 font-mono text-base select-all" data-testid="temp-password">{password}</code></p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); toast.success('Dados de acesso copiados') }) }}>
            {copied ? <Check /> : <Copy />} Copiar acesso
          </Button>
          <Button onClick={onClose}>Já enviei</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface CreateForm {
  system_id: string
  name: string
  email: string
  phone: string
  business_name: string
  document: string
  plan_code: string
  trial_days: string
  courtesy: boolean
  notes: string
}

/**
 * Cria a conta do cliente no sistema conectado (ex.: BookWeb). O sistema cria o login, devolve a senha
 * provisória e o espelho (cliente, assinatura e cobranças) é criado no WebCash automaticamente.
 */
export function CreateSystemAccountDialog({ open, onOpenChange, companyId, customer }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  companyId: string | null
  customer?: { id: string; full_name: string; email: string | null; phone: string | null; document: string | null } | null
}) {
  const { can } = useAuth()
  const navigate = useNavigate()
  const invalidate = useInvalidateSystems()
  const systems = useConnectedSystems(companyId)
  const usable = (systems.data ?? []).filter((s) => s.status !== 'disabled' && can('customers.create', s.company_id))
  const [form, setForm] = useState<CreateForm>(blank())
  const [errors, setErrors] = useState<Partial<Record<keyof CreateForm, string>>>({})
  const [busy, setBusy] = useState(false)
  const [reveal, setReveal] = useState<{ password: string; email: string; system: string; customerId: string | null } | null>(null)

  function blank(): CreateForm {
    return { system_id: '', name: '', email: '', phone: '', business_name: '', document: '', plan_code: '', trial_days: '', courtesy: false, notes: '' }
  }
  useEffect(() => {
    if (!open) return
    setErrors({})
    setForm({
      ...blank(),
      system_id: usable.length === 1 ? usable[0].id : '',
      name: customer?.full_name ?? '',
      email: customer?.email ?? '',
      phone: customer?.phone ?? '',
      document: customer?.document ?? '',
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer?.id, systems.data])

  const system: ConnectedSystem | undefined = usable.find((s) => s.id === form.system_id)
  const plans = system?.capabilities?.plans ?? []
  const set = <K extends keyof CreateForm>(k: K, v: CreateForm[K]) => setForm((f) => ({ ...f, [k]: v }))

  const validate = () => {
    const e: typeof errors = {}
    if (!form.system_id) e.system_id = 'Escolha o sistema'
    if (form.name.trim().length < 2) e.name = 'Informe o nome'
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) e.email = 'E-mail inválido'
    if (form.phone && !isValidPhone(form.phone)) e.phone = 'Telefone inválido'
    if (form.document) {
      const d = onlyDigits(form.document)
      if (!(d.length === 11 ? isValidCPF(d) : d.length === 14 ? isValidCNPJ(d) : false)) e.document = 'CPF/CNPJ inválido'
    }
    if (form.trial_days && (!/^\d+$/.test(form.trial_days) || Number(form.trial_days) > 365)) e.trial_days = 'Entre 0 e 365'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!validate() || !system) return
    setBusy(true)
    try {
      const r = await runSystemCommand({
        systemId: system.id,
        action: 'create_account',
        customerId: customer?.id ?? null,
        payload: {
          name: form.name.trim(), email: form.email.trim().toLowerCase(), phone: onlyDigits(form.phone) || undefined,
          business_name: form.business_name.trim() || undefined, document: onlyDigits(form.document) || undefined,
          plan_code: form.plan_code || undefined, trial_days: form.trial_days ? Number(form.trial_days) : undefined,
          courtesy: form.courtesy || undefined, notes: form.notes.trim() || undefined,
        },
      })
      invalidate()
      if (!r.ok) { toast.error(r.message ?? 'Não foi possível criar a conta.'); return }
      if (r.warning) toast.warning(r.warning)
      toast.success(`Conta criada no ${system.name}`)
      onOpenChange(false)
      if (r.password) setReveal({ password: r.password, email: form.email.trim().toLowerCase(), system: system.name, customerId: r.customer_id ?? null })
      else if (r.customer_id && !customer) navigate(`/clientes/${r.customer_id}`)
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{customer ? `Criar acesso para ${customer.full_name}` : 'Nova conta em sistema'}</DialogTitle>
            <DialogDescription>O login é criado direto no sistema. O cliente, a assinatura e as cobranças aparecem aqui automaticamente.</DialogDescription>
          </DialogHeader>
          {systems.isLoading ? null : usable.length === 0 ? (
            <div className="flex gap-2 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              <TriangleAlert className="size-4 shrink-0 text-warning" />
              <span>Nenhum sistema conectado disponível{companyId ? ' para esta empresa' : ''}. Conecte um em <strong className="text-foreground">Integrações → Sistemas conectados</strong>.</span>
            </div>
          ) : (
            <form id="create-system-account" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
              {usable.length > 1 && (
                <FormField label="Sistema" htmlFor="sa-system" error={errors.system_id} required className="sm:col-span-2">
                  <Select value={form.system_id} onValueChange={(v) => { set('system_id', v); set('plan_code', '') }}>
                    <SelectTrigger id="sa-system"><SelectValue placeholder="Escolha" /></SelectTrigger>
                    <SelectContent>{usable.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                  </Select>
                </FormField>
              )}
              <FormField label="Nome do cliente" htmlFor="sa-name" error={errors.name} required className="sm:col-span-2">
                <Input id="sa-name" value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={160} />
              </FormField>
              <FormField label="E-mail de acesso" htmlFor="sa-email" error={errors.email} required>
                <Input id="sa-email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} maxLength={254} />
              </FormField>
              <FormField label="WhatsApp" htmlFor="sa-phone" error={errors.phone}>
                <Input id="sa-phone" inputMode="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="(11) 99999-0000" />
              </FormField>
              <FormField label="Nome do negócio" htmlFor="sa-business" hint="Ex.: nome do studio">
                <Input id="sa-business" value={form.business_name} onChange={(e) => set('business_name', e.target.value)} maxLength={160} />
              </FormField>
              <FormField label="CPF/CNPJ" htmlFor="sa-doc" error={errors.document}>
                <Input id="sa-doc" inputMode="numeric" value={form.document} onChange={(e) => set('document', e.target.value)} />
              </FormField>
              <FormField label="Plano" htmlFor="sa-plan" hint={plans.length ? undefined : 'Teste a conexão para carregar os planos'}>
                <Select value={form.plan_code || 'default'} onValueChange={(v) => set('plan_code', v === 'default' ? '' : v)}>
                  <SelectTrigger id="sa-plan"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Padrão do sistema</SelectItem>
                    {plans.map((p) => <SelectItem key={p.code} value={p.code}>{planLabel(p)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Dias de teste" htmlFor="sa-trial" error={errors.trial_days} hint="Vazio = padrão do sistema">
                <Input id="sa-trial" inputMode="numeric" value={form.trial_days} onChange={(e) => set('trial_days', e.target.value.replace(/\D/g, '').slice(0, 3))} />
              </FormField>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <Checkbox checked={form.courtesy} onCheckedChange={(v) => set('courtesy', v === true)} /> Conta cortesia (não gera cobrança)
              </label>
              <FormField label="Observações internas" htmlFor="sa-notes" className="sm:col-span-2">
                <Textarea id="sa-notes" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={1000} />
              </FormField>
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
            {usable.length > 0 && <Button type="submit" form="create-system-account" loading={busy}>Criar conta</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PasswordRevealDialog password={reveal?.password ?? null} email={reveal?.email} systemName={reveal?.system ?? ''}
        onClose={() => {
          const target = reveal?.customerId
          setReveal(null)
          if (target && !customer) navigate(`/clientes/${target}`)
        }} />
    </>
  )
}
