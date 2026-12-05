import { Link } from 'react-router-dom'
import { ArrowRight, Building2, ShieldCheck } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { PageHeader } from '@/components/shared/page-header'
import { CompanyAvatar } from '@/components/shared/company-avatar'
import { EmptyState } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

/** Início para usuários sem acesso ao dashboard: atalhos para os ambientes liberados. */
export function HomePage() {
  const { context } = useAuth()
  const { setScope } = useCompanyScope()
  const firstName = context?.full_name?.split(' ')[0]
  return (
    <div className="space-y-6">
      <PageHeader title={`Olá${firstName ? `, ${firstName}` : ''}`} description="Estes são os ambientes aos quais você tem acesso." />
      {context?.companies.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {context.companies.map((c) => (
            <Card key={c.company_id} className="transition hover:shadow-md">
              <CardHeader className="flex-row items-center gap-3">
                <CompanyAvatar name={c.name} logoPath={c.logo_path} className="size-10" />
                <div className="min-w-0">
                  <CardTitle className="truncate">{c.name}</CardTitle>
                  <p className="text-xs text-muted-foreground">{c.role_name}{c.job_title ? ` · ${c.job_title}` : ''}</p>
                </div>
              </CardHeader>
              <CardContent className="flex items-center justify-between">
                <Badge variant="secondary">{c.permissions.length} permissões</Badge>
                <button type="button" onClick={() => setScope(c.company_id)} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  Trabalhar nesta empresa <ArrowRight className="size-3.5" />
                </button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState icon={<Building2 />} title="Nenhum acesso liberado ainda" description="Seu usuário ainda não está vinculado a nenhuma empresa ativa. Peça ao administrador para liberar seu acesso." />
        </Card>
      )}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-5">
          <div className="flex items-center gap-3 text-sm">
            <ShieldCheck className="size-5 text-primary" />
            Mantenha sua conta protegida com a verificação em duas etapas.
          </div>
          <Link to="/conta" className="text-sm text-primary hover:underline">Configurar segurança</Link>
        </CardContent>
      </Card>
    </div>
  )
}
