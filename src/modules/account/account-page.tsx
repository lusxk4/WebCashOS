import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { KeyRound, Monitor, Moon, ShieldCheck, Smartphone, Sun, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/app/auth'
import { useTheme, type ThemePreference } from '@/app/theme'
import { useStepUp } from '@/app/step-up'
import { PageHeader } from '@/components/shared/page-header'
import { FormField } from '@/components/shared/form-field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { supabase } from '@/lib/supabase'
import { getErrorMessage, type StepUpResult } from '@/lib/errors'
import { confirmationPasswordSchema, emptyToNull, optionalPhone, passwordSchema } from '@/lib/validators'
import { formatDateTime, onlyDigits } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Link } from 'react-router-dom'

const profileSchema = z.object({ full_name: z.string().trim().min(2, 'Informe seu nome').max(160), phone: optionalPhone })

function ProfileCard() {
  const { context, refreshContext } = useAuth()
  const form = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    values: { full_name: context?.full_name ?? '', phone: context?.phone ?? '' },
  })
  const onSubmit = form.handleSubmit(async (v) => {
    const { error } = await supabase.from('profiles').update({ full_name: v.full_name, phone: emptyToNull(onlyDigits(v.phone)) }).eq('id', context!.user_id)
    if (error) return toast.error(getErrorMessage(error))
    toast.success('Perfil atualizado')
    await refreshContext()
  })
  return (
    <Card>
      <CardHeader><CardTitle>Perfil</CardTitle><CardDescription>Seus dados de identificação no sistema.</CardDescription></CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <FormField label="Nome completo" htmlFor="full_name" error={form.formState.errors.full_name?.message} required>
            <Input id="full_name" {...form.register('full_name')} />
          </FormField>
          <FormField label="Telefone" htmlFor="phone" error={form.formState.errors.phone?.message}>
            <Input id="phone" inputMode="tel" placeholder="(11) 98765-4321" {...form.register('phone')} />
          </FormField>
          <FormField label="E-mail" htmlFor="email" hint="Para alterar o e-mail, fale com o administrador.">
            <Input id="email" value={context?.email ?? ''} disabled readOnly />
          </FormField>
          <div className="flex items-end justify-end sm:col-span-2">
            <Button type="submit" loading={form.formState.isSubmitting}>Salvar</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function AppearanceCard() {
  const { theme, setTheme } = useTheme()
  const options: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
    { value: 'light', label: 'Claro', icon: Sun },
    { value: 'dark', label: 'Escuro', icon: Moon },
    { value: 'system', label: 'Sistema', icon: Monitor },
  ]
  return (
    <Card>
      <CardHeader><CardTitle>Aparência</CardTitle><CardDescription>Sua preferência é salva na sua conta e vale em qualquer dispositivo.</CardDescription></CardHeader>
      <CardContent>
        <div role="radiogroup" aria-label="Tema" className="grid grid-cols-3 gap-2 sm:max-w-md">
          {options.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={theme === o.value} onClick={() => setTheme(o.value)}
              className={cn('flex cursor-pointer flex-col items-center gap-2 rounded-lg border p-3 text-sm transition hover:bg-muted', theme === o.value && 'border-primary bg-primary/5 ring-1 ring-primary')}>
              <o.icon className="size-5" />{o.label}
            </button>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

const passwordFormSchema = z.object({ password: passwordSchema, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: 'As senhas não coincidem', path: ['confirm'] })

function PasswordCard() {
  const form = useForm<z.infer<typeof passwordFormSchema>>({ resolver: zodResolver(passwordFormSchema), defaultValues: { password: '', confirm: '' } })
  const onSubmit = form.handleSubmit(async (v) => {
    const { error } = await supabase.auth.updateUser({ password: v.password })
    if (error) return toast.error(getErrorMessage(error))
    toast.success('Senha alterada com sucesso')
    form.reset()
  })
  return (
    <Card>
      <CardHeader><CardTitle>Senha de acesso</CardTitle><CardDescription>Mínimo de 10 caracteres, com maiúsculas, minúsculas, números e símbolos.</CardDescription></CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <FormField label="Nova senha" htmlFor="np" error={form.formState.errors.password?.message}>
            <Input id="np" type="password" autoComplete="new-password" {...form.register('password')} />
          </FormField>
          <FormField label="Confirmar nova senha" htmlFor="npc" error={form.formState.errors.confirm?.message}>
            <Input id="npc" type="password" autoComplete="new-password" {...form.register('confirm')} />
          </FormField>
          <div className="flex justify-end sm:col-span-2"><Button type="submit" loading={form.formState.isSubmitting}>Alterar senha</Button></div>
        </form>
      </CardContent>
    </Card>
  )
}

function MfaCard() {
  const { context } = useAuth()
  const qc = useQueryClient()
  const { requestReauth } = useStepUp()
  const factors = useQuery({
    queryKey: ['mfa-factors'],
    queryFn: async () => {
      const { data, error } = await supabase.auth.mfa.listFactors()
      if (error) throw error
      return data.totp.filter((f) => f.status === 'verified')
    },
  })
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')

  const start = async () => {
    const { data: list } = await supabase.auth.mfa.listFactors()
    for (const f of list?.all.filter((x) => x.status === 'unverified') ?? []) await supabase.auth.mfa.unenroll({ factorId: f.id })
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Autenticador ${new Date().toLocaleDateString('pt-BR')} ${Math.random().toString(36).slice(2, 6)}` })
    if (error) return toast.error(getErrorMessage(error))
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
  }
  const verify = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enroll!.id, code })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Autenticador ativado')
      setEnroll(null)
      setCode('')
      void qc.invalidateQueries({ queryKey: ['mfa-factors'] })
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const remove = async (factorId: string) => {
    if (context?.is_platform_admin && (factors.data?.length ?? 0) <= 1) {
      toast.error('O CEO precisa manter ao menos um autenticador ativo.')
      return
    }
    if (!(await requestReauth('Confirme para remover um autenticador.'))) return
    const { error } = await supabase.auth.mfa.unenroll({ factorId })
    if (error) return toast.error(getErrorMessage(error))
    toast.success('Autenticador removido')
    void qc.invalidateQueries({ queryKey: ['mfa-factors'] })
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4 text-primary" /> Verificação em duas etapas (MFA)</CardTitle>
          {context?.is_platform_admin && <Badge variant="default">Obrigatória para o CEO</Badge>}
        </div>
        <CardDescription>Proteja sua conta com um código gerado no celular (TOTP).</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {factors.isLoading ? <Skeleton className="h-12" /> : factors.data?.length ? (
          <ul className="divide-y rounded-lg border">
            {factors.data.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-4 py-3">
                <Smartphone className="size-4 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{f.friendly_name || 'Aplicativo autenticador'}</p>
                  <p className="text-xs text-muted-foreground">Ativado em {formatDateTime(f.created_at)}</p>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label="Remover autenticador" onClick={() => void remove(f.id)}><Trash2 /></Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum autenticador ativo.</p>
        )}
        {enroll ? (
          <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-[auto_1fr]">
            <img src={enroll.qr} alt="QR Code do autenticador" className="size-36 rounded-md border bg-white p-2" />
            <div className="space-y-3">
              <p className="text-sm">Escaneie o QR Code e digite o código gerado.</p>
              <code className="block truncate rounded bg-muted px-2 py-1 font-mono text-xs">{enroll.secret}</code>
              <div className="flex gap-2">
                <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="000000" className="max-w-32 font-mono tracking-widest" aria-label="Código" />
                <Button onClick={() => verify.mutate()} loading={verify.isPending} disabled={code.length !== 6}>Ativar</Button>
                <Button variant="ghost" onClick={() => setEnroll(null)}>Cancelar</Button>
              </div>
            </div>
          </div>
        ) : (
          <Button variant="outline" onClick={() => void start()}><Smartphone /> Adicionar autenticador</Button>
        )}
      </CardContent>
    </Card>
  )
}

const confirmSchema = z
  .object({ current: z.string(), password: confirmationPasswordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: 'As senhas não coincidem', path: ['confirm'] })

function ConfirmationPasswordCard() {
  const { context, refreshContext } = useAuth()
  const { runCritical } = useStepUp()
  const hasPassword = Boolean(context?.has_confirmation_password)
  const form = useForm<z.infer<typeof confirmSchema>>({ resolver: zodResolver(confirmSchema), defaultValues: { current: '', password: '', confirm: '' } })
  useEffect(() => form.reset(), [hasPassword, form])

  const onSubmit = form.handleSubmit(async (v) => {
    const result = await runCritical(async () => {
      const { data, error } = await supabase.rpc('set_confirmation_password', { p_new_password: v.password, p_current_password: hasPassword ? v.current : undefined })
      if (error) throw error
      return data as unknown as StepUpResult
    }).catch((e) => ({ ok: false, message: getErrorMessage(e) }) as StepUpResult)
    if (!result.ok) return toast.error(result.message ?? 'Não foi possível salvar a senha especial')
    toast.success(hasPassword ? 'Senha especial alterada' : 'Senha especial definida')
    form.reset()
    await refreshContext()
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound className="size-4 text-primary" /> Senha especial de confirmação</CardTitle>
        <CardDescription>
          Exigida em operações críticas (como excluir uma empresa). Deve ser diferente da senha de login. É armazenada apenas como hash e bloqueada após 5 tentativas inválidas.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-3" noValidate>
          {hasPassword && (
            <FormField label="Senha especial atual" htmlFor="cur">
              <Input id="cur" type="password" autoComplete="off" {...form.register('current')} />
            </FormField>
          )}
          <FormField label="Nova senha especial" htmlFor="cp" error={form.formState.errors.password?.message} hint="Mínimo 12 caracteres">
            <Input id="cp" type="password" autoComplete="new-password" {...form.register('password')} />
          </FormField>
          <FormField label="Confirmar" htmlFor="cpc" error={form.formState.errors.confirm?.message}>
            <Input id="cpc" type="password" autoComplete="new-password" {...form.register('confirm')} />
          </FormField>
          <div className="flex items-center justify-between gap-2 sm:col-span-3">
            <Badge variant={hasPassword ? 'success' : 'warning'} dot>{hasPassword ? 'Definida' : 'Não definida'}</Badge>
            <Button type="submit" loading={form.formState.isSubmitting}>{hasPassword ? 'Alterar senha especial' : 'Definir senha especial'}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

export function AccountPage() {
  const { context } = useAuth()
  return (
    <div className="space-y-6">
      <PageHeader title="Minha conta" description="Perfil, aparência e segurança de acesso." />
      <div className="grid gap-6 xl:grid-cols-2">
        <ProfileCard />
        <AppearanceCard />
        <PasswordCard />
        <MfaCard />
        {context?.is_platform_admin && <div className="xl:col-span-2"><ConfirmationPasswordCard /></div>}
      </div>
      {context && !context.is_ceo && context.companies.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Meus acessos</CardTitle><CardDescription>Empresas e cargos aos quais você está vinculado.</CardDescription></CardHeader>
          <CardContent className="divide-y">
            {context.companies.map((c) => (
              <div key={c.company_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="text-muted-foreground">{c.role_name}{c.job_title ? ` · ${c.job_title}` : ''} · {c.permissions.length} permissões</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">Precisa de ajuda? <Link to="/" className="text-primary hover:underline">Voltar ao início</Link></p>
    </div>
  )
}
