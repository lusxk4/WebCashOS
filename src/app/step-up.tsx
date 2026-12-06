import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { getErrorMessage, type StepUpResult } from '@/lib/errors'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from './auth'

/**
 * Reautenticação (step-up). Quem tem TOTP verificado confirma com um novo código (atualiza o
 * claim `amr` do JWT); quem não tem, confirma a senha. O servidor valida a idade da autenticação.
 */
interface StepUpState {
  requestReauth: (reason?: string) => Promise<boolean>
  /** Executa uma RPC crítica; se o servidor pedir reautenticação, solicita e repete uma vez. */
  runCritical: <T extends StepUpResult>(fn: () => Promise<T>) => Promise<T>
}

const StepUpContext = createContext<StepUpState | null>(null)

export function StepUpProvider({ children }: { children: ReactNode }) {
  const { context } = useAuth()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<string | undefined>()
  const [mode, setMode] = useState<'totp' | 'password'>('password')
  const [factorId, setFactorId] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const requestReauth = useCallback(async (why?: string) => {
    const { data } = await supabase.auth.mfa.listFactors()
    const totp = data?.totp.find((f) => f.status === 'verified')
    setMode(totp ? 'totp' : 'password')
    setFactorId(totp?.id ?? null)
    setReason(why)
    setValue('')
    setError(null)
    setOpen(true)
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve
    })
  }, [])

  const close = (ok: boolean) => {
    setOpen(false)
    resolver.current?.(ok)
    resolver.current = null
  }

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error: err } =
      mode === 'totp' && factorId
        ? await supabase.auth.mfa.challengeAndVerify({ factorId, code: value })
        : await supabase.auth.signInWithPassword({ email: context?.email ?? '', password: value })
    setBusy(false)
    if (err) {
      setError(getErrorMessage(err))
      setValue('')
      return
    }
    close(true)
  }

  const runCritical = useCallback(
    async <T extends StepUpResult>(fn: () => Promise<T>): Promise<T> => {
      const first = await fn()
      if (first?.error !== 'reauth_required') return first
      const ok = await requestReauth(first.message)
      if (!ok) return first
      return fn()
    },
    [requestReauth],
  )

  return (
    <StepUpContext.Provider value={{ requestReauth, runCritical }}>
      {children}
      <Dialog open={open} onOpenChange={(o) => !o && close(false)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary"><ShieldCheck className="size-5" /></div>
            <DialogTitle>Confirme sua identidade</DialogTitle>
            <DialogDescription>{reason ?? 'Esta é uma operação protegida. Confirme para continuar.'}</DialogDescription>
          </DialogHeader>
          <form onSubmit={confirm} className="space-y-4">
            <div className="grid gap-1.5">
              <Label htmlFor="stepup">{mode === 'totp' ? 'Código do aplicativo autenticador' : 'Sua senha'}</Label>
              {mode === 'totp' ? (
                <Input id="stepup" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value}
                  onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="h-11 text-center font-mono text-lg tracking-[0.4em]" placeholder="000000" />
              ) : (
                <Input id="stepup" autoFocus type="password" autoComplete="current-password" value={value} onChange={(e) => setValue(e.target.value)} />
              )}
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>Cancelar</Button>
              <Button type="submit" loading={busy} disabled={mode === 'totp' ? value.length !== 6 : value.length === 0}>Confirmar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </StepUpContext.Provider>
  )
}

export function useStepUp() {
  const ctx = useContext(StepUpContext)
  if (!ctx) throw new Error('useStepUp deve ser usado dentro de StepUpProvider')
  return ctx
}
