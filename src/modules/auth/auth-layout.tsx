import type { ReactNode } from 'react'
import { BarChart3, Building2, ShieldCheck } from 'lucide-react'
import { WebCashLogo } from '@/components/shared/logo'

export function AuthLayout({ title, description, children, footer }: {
  title: string
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-[oklch(0.17_0.03_275)] p-10 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -top-40 -left-32 size-[34rem] rounded-full bg-[oklch(0.5_0.22_276)] opacity-30 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 -bottom-40 size-[28rem] rounded-full bg-[oklch(0.55_0.18_200)] opacity-20 blur-3xl" />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'linear-gradient(white 1px, transparent 1px), linear-gradient(90deg, white 1px, transparent 1px)', backgroundSize: '44px 44px' }}
        />
        <WebCashLogo className="relative [&_span]:text-white" />
        <div className="relative max-w-md space-y-8">
          <div className="space-y-3">
            <h2 className="text-3xl leading-tight font-semibold tracking-tight">O centro de comando do ecossistema WebCash.</h2>
            <p className="text-[15px] text-white/70">Empresas, clientes, assinaturas e finanças do grupo em um único lugar — com isolamento, auditoria e controle total.</p>
          </div>
          <ul className="space-y-4 text-sm text-white/80">
            <li className="flex items-center gap-3"><Building2 className="size-4 text-white/60" /> Gestão multiempresa com isolamento real de dados</li>
            <li className="flex items-center gap-3"><BarChart3 className="size-4 text-white/60" /> MRR, faturamento e inadimplência em tempo real</li>
            <li className="flex items-center gap-3"><ShieldCheck className="size-4 text-white/60" /> MFA, permissões granulares e trilha de auditoria</li>
          </ul>
        </div>
        <p className="relative text-xs text-white/40">© {new Date().getFullYear()} WebCash. Acesso restrito a usuários autorizados.</p>
      </aside>
      <main className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[380px] animate-slide-up space-y-7">
          <WebCashLogo className="lg:hidden" />
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {description && <p className="text-sm text-muted-foreground">{description}</p>}
          </div>
          {children}
          {footer && <div className="text-center text-sm text-muted-foreground">{footer}</div>}
        </div>
      </main>
    </div>
  )
}
