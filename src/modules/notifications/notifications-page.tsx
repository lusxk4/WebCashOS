import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, Info, Trash2, XOctagon } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { PageHeader } from '@/components/shared/page-header'
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { formatDateTime, formatRelative } from '@/lib/format'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 30
const SEVERITY = {
  info: { icon: Info, cls: 'text-info bg-info/10' },
  success: { icon: CheckCircle2, cls: 'text-success bg-success/10' },
  warning: { icon: AlertTriangle, cls: 'text-warning-foreground dark:text-warning bg-warning/15' },
  critical: { icon: XOctagon, cls: 'text-destructive bg-destructive/10' },
} as const

export function NotificationsPage() {
  const { context } = useAuth()
  const { companyId } = useCompanyScope()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [limit, setLimit] = useState(PAGE_SIZE)

  const query = useQuery({
    queryKey: ['notifications', 'list', context?.user_id, filter, companyId, limit],
    queryFn: async () => {
      let q = supabase.from('notifications').select('*, companies(name)', { count: 'exact' }).order('created_at', { ascending: false }).limit(limit)
      if (filter === 'unread') q = q.is('read_at', null)
      if (companyId) q = q.or(`company_id.eq.${companyId},company_id.is.null`)
      const { data, error, count } = await q
      if (error) throw error
      return { rows: data, count: count ?? 0 }
    },
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['notifications'] })
  const markRead = useMutation({
    mutationFn: async (ids: string[] | 'all') => {
      let q = supabase.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null)
      if (ids !== 'all') q = q.in('id', ids)
      const { error } = await q
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('notifications').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Notificação removida')
      void invalidate()
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  })

  return (
    <div>
      <PageHeader
        title="Notificações"
        description="Eventos relevantes das empresas e módulos que você acessa, em tempo real."
        actions={<Button variant="outline" onClick={() => markRead.mutate('all')} loading={markRead.isPending}><CheckCheck /> Marcar todas como lidas</Button>}
      />
      <Tabs value={filter} onValueChange={(v) => setFilter(v as 'all' | 'unread')} className="mb-4">
        <TabsList>
          <TabsTrigger value="all">Todas</TabsTrigger>
          <TabsTrigger value="unread">Não lidas</TabsTrigger>
        </TabsList>
      </Tabs>
      <Card className="overflow-hidden">
        {query.isLoading ? <TableSkeleton rows={6} cols={2} /> : query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : !query.data?.rows.length ? (
          <EmptyState icon={<Bell />} title={filter === 'unread' ? 'Tudo em dia' : 'Nenhuma notificação'} description="Quando algo importante acontecer — pagamentos, novos clientes, vencimentos — você verá aqui." />
        ) : (
          <ul className="divide-y">
            {query.data.rows.map((n) => {
              const sev = SEVERITY[n.severity as keyof typeof SEVERITY] ?? SEVERITY.info
              const Icon = sev.icon
              const content = (
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <p className={cn('text-sm', !n.read_at && 'font-semibold')}>{n.title}</p>
                    {n.companies?.name && <span className="text-xs text-muted-foreground">· {n.companies.name}</span>}
                  </div>
                  {n.body && <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>}
                  <p className="mt-1 text-xs text-muted-foreground" title={formatDateTime(n.created_at)}>{formatRelative(n.created_at)}</p>
                </div>
              )
              return (
                <li key={n.id} className={cn('flex items-start gap-3 px-5 py-4', !n.read_at && 'bg-primary/[0.03]')}>
                  <span className={cn('mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full', sev.cls)}><Icon className="size-4" /></span>
                  {n.link ? <Link to={n.link} className="min-w-0 flex-1 hover:underline-offset-2" onClick={() => !n.read_at && markRead.mutate([n.id])}>{content}</Link> : content}
                  <div className="flex shrink-0 gap-1">
                    {!n.read_at && <Button variant="ghost" size="icon-sm" aria-label="Marcar como lida" onClick={() => markRead.mutate([n.id])}><CheckCheck /></Button>}
                    <Button variant="ghost" size="icon-sm" aria-label="Remover" onClick={() => remove.mutate(n.id)}><Trash2 /></Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        {query.data && query.data.count > query.data.rows.length && (
          <div className="border-t p-3 text-center">
            <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + PAGE_SIZE)}>Carregar mais ({query.data.count - query.data.rows.length})</Button>
          </div>
        )}
      </Card>
    </div>
  )
}
