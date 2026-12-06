import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Building2 } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { PageHeader } from '@/components/shared/page-header'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states'
import { Card } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CompanySettingsCard } from '@/modules/companies/company-settings'
import { useSystemSettings } from './api'
import { LgpdPanel } from './lgpd-panel'
import { OrganizationSettingsCard } from './organization-settings'
import { JobsStatusCard, NotificationSettingsCard, PolicyCard } from './policy-settings'

type TabKey = 'empresa' | 'webcash' | 'seguranca' | 'retencao' | 'notificacoes' | 'lgpd'

export function SettingsPage() {
  const { context, can, companiesWith } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const [params, setParams] = useSearchParams()
  const isCeo = !!context?.is_ceo

  const settingsCompanies = isCeo ? (context?.companies ?? []) : companiesWith('settings.view')
  const tabs = useMemo(() => {
    const t: { key: TabKey; label: string }[] = []
    if (settingsCompanies.length) t.push({ key: 'empresa', label: 'Empresa' })
    if (isCeo) t.push({ key: 'webcash', label: 'WebCash' }, { key: 'seguranca', label: 'Segurança' }, { key: 'retencao', label: 'Retenção' }, { key: 'notificacoes', label: 'Notificações' })
    if (isCeo || can('lgpd.view')) t.push({ key: 'lgpd', label: 'LGPD' })
    return t
  }, [settingsCompanies.length, isCeo, can])

  const requested = params.get('aba') as TabKey | null
  const active: TabKey | undefined = tabs.find((t) => t.key === requested)?.key ?? tabs[0]?.key
  const setTab = (key: string) => setParams((p) => { p.set('aba', key); return p }, { replace: true })

  // Empresa da aba "Empresa": a do escopo (se permitida) ou escolhida aqui.
  const companyParam = params.get('empresa')
  const settingsCompany = (companyId && settingsCompanies.some((c) => c.company_id === companyId) ? companyId : null)
    ?? (companyParam && settingsCompanies.some((c) => c.company_id === companyParam) ? companyParam : null)
    ?? settingsCompanies[0]?.company_id ?? null

  const system = useSystemSettings()

  if (!tabs.length || !active) {
    return (
      <div className="animate-fade-in">
        <PageHeader title="Configurações" />
        <Card><EmptyState title="Nenhuma configuração disponível" description="Seu perfil não tem acesso às configurações." /></Card>
      </div>
    )
  }

  const globalTab = ['webcash', 'seguranca', 'retencao', 'notificacoes'].includes(active)
  return (
    <div className="animate-fade-in">
      <PageHeader title="Configurações" description={isCeo ? 'Configurações globais da plataforma e de cada empresa.' : 'Configurações das empresas às quais você tem acesso.'} />
      <Tabs value={active} onValueChange={setTab}>
        <div className="-mx-4 mb-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList>{tabs.map((t) => <TabsTrigger key={t.key} value={t.key}>{t.label}</TabsTrigger>)}</TabsList>
        </div>

        {globalTab && system.error ? <Card><ErrorState error={system.error} onRetry={() => system.refetch()} /></Card>
          : globalTab && system.isLoading ? <Card><TableSkeleton rows={4} cols={2} /></Card> : null}

        <TabsContent value="empresa">
          {settingsCompany ? (
            <div className="space-y-4">
              {!currentCompany && settingsCompanies.length > 1 && (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <span className="text-sm text-muted-foreground">Empresa:</span>
                  <Select value={settingsCompany} onValueChange={(v) => setParams((p) => { p.set('empresa', v); return p }, { replace: true })}>
                    <SelectTrigger className="w-full sm:w-72" aria-label="Empresa"><SelectValue /></SelectTrigger>
                    <SelectContent>{settingsCompanies.map((c) => <SelectItem key={c.company_id} value={c.company_id}>{c.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
              <CompanySettingsCard key={settingsCompany} companyId={settingsCompany} />
            </div>
          ) : <Card><EmptyState icon={<Building2 />} title="Nenhuma empresa" description="Crie uma empresa para configurar faturamento e contato." /></Card>}
        </TabsContent>
        {isCeo && system.data && (
          <>
            <TabsContent value="webcash"><OrganizationSettingsCard value={system.data.organization} updatedAt={system.data.updatedAt.organization} /></TabsContent>
            <TabsContent value="seguranca"><PolicyCard kind="security" value={system.data.security} updatedAt={system.data.updatedAt.security} /></TabsContent>
            <TabsContent value="retencao">
              <div className="space-y-5">
                <PolicyCard kind="retention" value={system.data.retention} updatedAt={system.data.updatedAt.retention} />
                <JobsStatusCard />
              </div>
            </TabsContent>
            <TabsContent value="notificacoes"><NotificationSettingsCard value={system.data.notifications} /></TabsContent>
          </>
        )}
        <TabsContent value="lgpd"><LgpdPanel /></TabsContent>
      </Tabs>
    </div>
  )
}
