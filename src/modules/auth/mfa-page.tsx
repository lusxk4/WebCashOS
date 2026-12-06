import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Copy, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { useAuth } from '@/app/auth'
import { AuthLayout } from './auth-layout'

interface Enrollment {
  factorId: string
  qr: string
  secret: string
}

/**
 * MFA obrigatório para o CEO. Sem fator verificado → cadastro (QR + código).
 * Com fator → desafio TOTP. Até concluir, o banco não concede nenhum privilégio de CEO (aal2).
 */
export function MfaPage() {
  const { session, context, refreshContext, signOut } = useAuth()
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [factorId, setFactorId] = useState<string | null>(null)
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null)
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!session) return
    let cancelled = false
    void (async () => {
      const { data, error: err } = await supabase.auth.mfa.listFactors()
      if (cancelled) return
      if (err) {
        setError(getErrorMessage(err))
        setLoading(false)
        return
      }
      const verified = data.totp.find((f) => f.status === 'verified')
      if (verified) {
        setFactorId(verified.id)
      } else {
        // Remove cadastros anteriores não concluídos e inicia um novo.
        for (const f of data.all.filter((x) => x.status === 'unverified')) await supabase.auth.mfa.unenroll({ factorId: f.id })
        const { data: en, error: enErr } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `WebCash OS ${new Date().toISOString().slice(0, 10)}` })
        if (cancelled) return
        if (enErr) setError(getErrorMessage(enErr))
        else {
          setEnrollment({ factorId: en.id, qr: en.totp.qr_code, secret: en.totp.secret })
          setFactorId(en.id)
        }
      }
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [session])

  if (!session) return <Navigate to="/login" replace />
  if (context && !context.mfa_required && context.aal === 'aal2') return <Navigate to="/" replace />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!factorId || code.length !== 6) return
    setSubmitting(true)
    setError(null)
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId, code })
    setSubmitting(false)
    if (err) {
      setError(getErrorMessage(err))
      setCode('')
      return
    }
    toast.success('Verificação em duas etapas concluída')
    await refreshContext()
    navigate('/', { replace: true })
  }

  return (
    <AuthLayout
      title={enrollment ? 'Configure a verificação em duas etapas' : 'Verificação em duas etapas'}
      description={enrollment
        ? 'Obrigatória para o CEO. Escaneie o QR Code com um aplicativo autenticador (Google Authenticator, 1Password, Authy) e informe o código gerado.'
        : 'Informe o código de 6 dígitos do seu aplicativo autenticador.'}
      footer={<button type="button" onClick={() => void signOut()} className="text-primary hover:underline">Sair e entrar com outra conta</button>}
    >
      {loading ? (
        <div className="space-y-4">
          <Skeleton className="mx-auto size-44" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          {enrollment && (
            <div className="space-y-3">
              <div className="mx-auto w-fit rounded-xl border bg-white p-3">
                <img src={enrollment.qr} alt="QR Code para o aplicativo autenticador" className="size-44" />
              </div>
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2">
                <code className="min-w-0 flex-1 truncate font-mono text-xs">{enrollment.secret}</code>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Copiar chave" onClick={() => { void navigator.clipboard.writeText(enrollment.secret); toast.success('Chave copiada') }}>
                  <Copy />
                </Button>
              </div>
            </div>
          )}
          <div className="space-y-2">
            <label htmlFor="totp" className="text-[13px] font-medium">Código de verificação</label>
            <Input
              id="totp"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="h-12 text-center font-mono text-xl tracking-[0.5em]"
              placeholder="000000"
            />
          </div>
          {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" size="lg" loading={submitting} disabled={code.length !== 6}>
            <ShieldCheck /> Verificar
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
