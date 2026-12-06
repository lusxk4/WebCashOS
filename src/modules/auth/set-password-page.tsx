import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/form-field'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { passwordSchema } from '@/lib/validators'
import { useAuth } from '@/app/auth'
import { AuthLayout } from './auth-layout'

const schema = z
  .object({
    full_name: z.string().trim().max(160).optional(),
    password: passwordSchema,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: 'As senhas não coincidem', path: ['confirm'] })
type FormValues = z.infer<typeof schema>

/**
 * Fluxo para convite (type=invite) e recuperação (type=recovery).
 * Os e-mails apontam para /convite?token_hash=…&type=invite e /redefinir-senha?token_hash=…&type=recovery.
 * O token só é consumido quando o usuário clica em "Continuar" (evita que scanners de e-mail o invalidem).
 */
export function SetPasswordPage({ mode }: { mode: 'invite' | 'recovery' }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { session, refreshContext } = useAuth()
  const tokenHash = params.get('token_hash')
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { register, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: '', password: '', confirm: '' },
  })

  const verify = async () => {
    if (!tokenHash) return
    setVerifying(true)
    setError(null)
    const { error: err } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: mode === 'invite' ? 'invite' : 'recovery' })
    setVerifying(false)
    if (err) setError(getErrorMessage(err))
  }

  const onSubmit = handleSubmit(async (values) => {
    setError(null)
    const { data, error: err } = await supabase.auth.updateUser({ password: values.password })
    if (err) {
      setError(getErrorMessage(err))
      return
    }
    if (mode === 'invite' && values.full_name && data.user) {
      await supabase.from('profiles').update({ full_name: values.full_name }).eq('id', data.user.id)
    }
    await supabase.rpc('accept_pending_invitations')
    await refreshContext()
    navigate('/', { replace: true })
  })

  const title = mode === 'invite' ? 'Aceitar convite' : 'Criar nova senha'

  if (!session) {
    return (
      <AuthLayout title={title} description={mode === 'invite' ? 'Você foi convidado para o WebCash OS.' : 'Confirme para definir uma nova senha.'} footer={<Link to="/login" className="text-primary hover:underline">Ir para o login</Link>}>
        {tokenHash ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Por segurança, o link só é validado quando você clicar em continuar. Ele expira em 24 horas e pode ser usado uma única vez.</p>
            {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
            <Button className="w-full" size="lg" onClick={verify} loading={verifying}>Continuar</Button>
          </div>
        ) : (
          <p className="rounded-md border bg-muted/40 p-4 text-sm">Link inválido ou incompleto. {mode === 'invite' ? 'Peça um novo convite ao administrador.' : <Link className="text-primary hover:underline" to="/recuperar-senha">Solicite um novo link.</Link>}</p>
        )}
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title={title} description="Defina uma senha forte: mínimo de 10 caracteres, com maiúsculas, minúsculas, números e símbolos.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {mode === 'invite' && (
          <FormField label="Seu nome completo" htmlFor="full_name" error={formState.errors.full_name?.message}>
            <Input id="full_name" autoComplete="name" {...register('full_name')} />
          </FormField>
        )}
        <FormField label="Nova senha" htmlFor="password" error={formState.errors.password?.message}>
          <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!formState.errors.password} {...register('password')} />
        </FormField>
        <FormField label="Confirmar senha" htmlFor="confirm" error={formState.errors.confirm?.message}>
          <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!formState.errors.confirm} {...register('confirm')} />
        </FormField>
        {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" size="lg" loading={formState.isSubmitting}>Salvar senha e entrar</Button>
      </form>
    </AuthLayout>
  )
}
