import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/form-field'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { emailSchema } from '@/lib/validators'
import { useAuth } from '@/app/auth'
import { AuthLayout } from './auth-layout'

const schema = z.object({ email: emailSchema, password: z.string().min(1, 'Informe a senha') })
type FormValues = z.infer<typeof schema>

export function LoginPage() {
  const { session, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [error, setError] = useState<string | null>(null)
  const [show, setShow] = useState(false)
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } })

  if (!loading && session) return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/'} replace />

  const onSubmit = handleSubmit(async (values) => {
    setError(null)
    const { error: err } = await supabase.auth.signInWithPassword({ email: values.email, password: values.password })
    if (err) {
      setError(getErrorMessage(err))
      return
    }
    navigate((location.state as { from?: string } | null)?.from ?? '/', { replace: true })
  })

  return (
    <AuthLayout title="Entrar" description="Acesse o WebCash OS com suas credenciais corporativas.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormField label="E-mail" htmlFor="email" error={formState.errors.email?.message}>
          <Input id="email" type="email" autoComplete="username" autoFocus placeholder="voce@webcash.com.br" aria-invalid={!!formState.errors.email} {...register('email')} />
        </FormField>
        <FormField label="Senha" htmlFor="password" error={formState.errors.password?.message}>
          <div className="relative">
            <Input id="password" type={show ? 'text' : 'password'} autoComplete="current-password" className="pr-10" aria-invalid={!!formState.errors.password} {...register('password')} />
            <button type="button" onClick={() => setShow((s) => !s)} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground" aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}>
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </FormField>
        {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" size="lg" loading={formState.isSubmitting}>Entrar</Button>
        <div className="text-center">
          <Link to="/recuperar-senha" className="text-sm text-primary hover:underline">Esqueci minha senha</Link>
        </div>
      </form>
    </AuthLayout>
  )
}
