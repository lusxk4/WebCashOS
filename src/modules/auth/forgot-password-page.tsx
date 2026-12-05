import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { MailCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/form-field'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { emailSchema } from '@/lib/validators'
import { AuthLayout } from './auth-layout'

const schema = z.object({ email: emailSchema })

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { register, handleSubmit, formState } = useForm<{ email: string }>({ resolver: zodResolver(schema), defaultValues: { email: '' } })

  const onSubmit = handleSubmit(async ({ email }) => {
    setError(null)
    const { error: err } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/redefinir-senha` })
    // Resposta sempre genérica (não revela se o e-mail existe), exceto limite de tentativas.
    if (err && /rate|limit|security/i.test(err.message)) {
      setError(getErrorMessage(err))
      return
    }
    setSent(true)
  })

  return (
    <AuthLayout title="Recuperar senha" description="Enviaremos um link seguro para você criar uma nova senha." footer={<Link to="/login" className="text-primary hover:underline">Voltar para o login</Link>}>
      {sent ? (
        <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-4 text-sm">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-success" />
          <p>Se existir uma conta com esse e-mail, você receberá as instruções em instantes. O link expira em 24 horas e só pode ser usado uma vez.</p>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="E-mail" htmlFor="email" error={formState.errors.email?.message}>
            <Input id="email" type="email" autoComplete="email" autoFocus {...register('email')} />
          </FormField>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" size="lg" loading={formState.isSubmitting}>Enviar link</Button>
        </form>
      )}
    </AuthLayout>
  )
}
