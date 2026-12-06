import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, Calendar, CircleDollarSign, Hourglass, Pencil, Repeat, RotateCcw, ScrollText, Trash2, Users, Wallet,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useStepUp } from '@/app/step-up'
import { auditSummary } from '@/components/shared/audit-labels'
import { CompanyAvatar } from '@/components/shared/company-avatar'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { StatCard } from '@/components/shared/stat-card'
import { EmptyState, ErrorState } from '@/components/shared/states'
import { COMPANY_STATUS, StatusBadge } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, formatDateTime, formatDocument, formatNumber, formatPercent } from '@/lib/format'
import { presetRange } from '@/lib/dates'
import { useDashboardOverview } from '@/modules/dashboard/api'
import { MembersPanel } from '@/modules/employees/members-panel'
import { CompanyFormDialog } from './company-form-dialog'
import { DeleteCompanyDialog } from './delete-company-dialog'
import { CompanySettingsCard, DepartmentsCard, PaymentMethodsCard } from './company-settings'
import { useCompany, useCompanyLifecycle } from './api'

export function CompanyDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { can } = useAuth()
  const company = useCompany(id)
  const [editOpen, setEditOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const lifecycle = useCompanyLifecycle()
  const { runCritical } = useStepUp()

  if (company.isLoading) {
    return <div className="space-y-4"><Skeleton className="h-16 w-80" /><Skeleton className="h-10 w-96" /><Skeleton className="h-64" /></div>
  }
  if (company.error) return <ErrorState error={company.error} onRetry={() => company.refetch()} />
  const c = company.data
  if (!c) {
    return <EmptyState title="Empresa não encontrada" description="Ela pode ter sido excluída ou você não tem acesso." action={<Button variant="outline" asChild><Link to="/empresas">Voltar para Empresas</Link></Button>} />
  }
  const deleted = !!c.deleted_at
  const purged = c.status === 'purged'

  return (
    <div className="animate-fade-in space-y-6">
      <div className="space-y-4">
        <Link to="/empresas" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" /> Empresas</Link>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <CompanyAvatar name={c.name} logoPath={c.logo_path} className="size-14 rounded-xl text-base" />
            <div className="min-w-0 space-y-1">
              <h1 className="truncate text-[22px] font-semibold tracking-tight sm:text-2xl">{c.name}</h1>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                {deleted && !purged ? <Badge variant="destructive" dot>Excluída · recuperável até {formatDate(c.purge_after)}</Badge> : <StatusBadge map={COMPANY_STATUS} status={c.status} />}
                {c.segment && <span>{c.segment}</span>}
                {c.cnpj && <span className="tabular">CNPJ {formatDocument(c.cnpj)}</span>}
                <span className="font-mono text-xs">{c.slug}</span>
              </div>
            </div>
          </div>
          {!purged && (
            <div className="flex flex-wrap gap-2">
              {deleted ? (
                <Button variant="outline" onClick={() => setRestoring(true)}><RotateCcw /> Restaurar</Button>
              ) : (
                <>
                  <Button variant="outline" onClick={() => setEditOpen(true)}><Pencil /> Editar</Button>
                  <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)}><Trash2 /> Excluir</Button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
          <TabsTrigger value="overview">Visão geral</TabsTrigger>
          <TabsTrigger value="members">Funcionários</TabsTrigger>
          <TabsTrigger value="settings">Configurações</TabsTrigger>
          {can('audit.view', c.id) && <TabsTrigger value="activity">Atividade</TabsTrigger>}
        </TabsList>
        <TabsContent value="overview" className="mt-4"><CompanyOverview companyId={c.id} description={c.description} foundedOn={c.founded_on} createdAt={c.created_at} /></TabsContent>
        <TabsContent value="members" className="mt-4"><MembersPanel companyId={c.id} fixedCompany /></TabsContent>
        <TabsContent value="settings" className="mt-4 grid gap-4 xl:grid-cols-2">
          <div className="xl:col-span-2"><CompanySettingsCard companyId={c.id} /></div>
          <PaymentMethodsCard companyId={c.id} />
          <DepartmentsCard companyId={c.id} />
        </TabsContent>
        {can('audit.view', c.id) && <TabsContent value="activity" className="mt-4"><CompanyActivity companyId={c.id} /></TabsContent>}
      </Tabs>

      <CompanyFormDialog open={editOpen} onOpenChange={setEditOpen} company={c} onSaved={() => company.refetch()} />
      <DeleteCompanyDialog company={deleting ? c : null} mode="delete" onOpenChange={(o) => !o && setDeleting(false)} onDone={() => navigate('/empresas')} />
      <ConfirmDialog
        open={restoring}
        onOpenChange={setRestoring}
        title={`Restaurar ${c.name}?`}
        description="A empresa volta como inativa, com todos os dados preservados."
        confirmLabel="Restaurar"
        onConfirm={async () => {
          try {
            const res = await runCritical(() => lifecycle.restore(c.id))
            if (res.ok) { toast.success('Empresa restaurada'); lifecycle.invalidate() } else toast.error(res.message ?? 'Não foi possível restaurar.')
          } catch (e) { toast.error(getErrorMessage(e)) }
        }}
      />
    </div>
  )
}

function CompanyOverview({ companyId, description, foundedOn, createdAt }: { companyId: string; description: string | null; foundedOn: string | null; createdAt: string }) {
  const range = presetRange('month')
  const o = useDashboardOverview(range, companyId)
  const d = o.data
  const loading = o.isLoading
  if (o.error) return <ErrorState error={o.error} onRetry={() => o.refetch()} />
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="MRR" icon={<Repeat />} loading={loading} value={formatCurrency(d?.mrr)} hint={`ARR ${formatCurrency(d?.arr)}`} />
        <StatCard label="Recebido no mês" icon={<Wallet />} tone="success" loading={loading} value={formatCurrency(d?.received_period)} delta={d?.growth_rate} hint="vs. mês anterior" />
        <StatCard label="A receber" icon={<Hourglass />} loading={loading} value={formatCurrency(d?.pending_amount)} />
        <StatCard label="Vencido" icon={<AlertTriangle />} tone={Number(d?.overdue_amount ?? 0) > 0 ? 'danger' : 'default'} loading={loading} value={formatCurrency(d?.overdue_amount)}
          hint={`Inadimplência ${formatPercent(d?.delinquency_rate)}`} />
        <StatCard label="Clientes ativos" icon={<Users />} loading={loading} value={formatNumber(d?.customers_active)} hint={`${formatNumber(d?.customers_new)} novo(s) no mês`} />
        <StatCard label="Assinaturas ativas" icon={<CircleDollarSign />} loading={loading} value={formatNumber(d?.subscriptions_active)} hint={`${formatNumber(d?.cancellations)} cancelamento(s) no mês`} />
      </div>
      <Card>
        <CardHeader><CardTitle>Sobre a empresa</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className={description ? '' : 'text-muted-foreground'}>{description ?? 'Sem descrição cadastrada.'}</p>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><Calendar className="size-3.5" /> Fundação: {formatDate(foundedOn)}</span>
            <span className="inline-flex items-center gap-1.5"><Calendar className="size-3.5" /> Cadastro na plataforma: {formatDate(createdAt)}</span>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function CompanyActivity({ companyId }: { companyId: string }) {
  const logs = useQuery({
    queryKey: ['audit', 'company', companyId],
    queryFn: async () => {
      const { data, error } = await supabase.from('audit_logs')
        .select('id, occurred_at, action, table_name, changed_fields, actor_email, actor_role')
        .eq('company_id', companyId).order('occurred_at', { ascending: false }).limit(50)
      if (error) throw error
      return data
    },
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Atividade recente</CardTitle>
        <CardDescription>Últimos 50 eventos auditados desta empresa. A trilha completa está em Auditoria.</CardDescription>
      </CardHeader>
      <CardContent>
        {logs.isLoading ? <Skeleton className="h-48" /> : logs.error ? <ErrorState error={logs.error} onRetry={() => logs.refetch()} /> : !logs.data?.length ? (
          <EmptyState icon={<ScrollText />} title="Sem atividade registrada" />
        ) : (
          <ol className="relative space-y-4 border-l pl-5">
            {logs.data.map((l) => (
              <li key={l.id} className="relative">
                <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-card bg-primary" />
                <p className="text-sm">{auditSummary(l)}</p>
                <p className="text-xs text-muted-foreground">{l.actor_email ?? 'Sistema'} · <span className="tabular">{formatDateTime(l.occurred_at)}</span></p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
