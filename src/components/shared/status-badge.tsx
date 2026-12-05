import { Badge, type BadgeVariant } from '@/components/ui/badge'

type StatusMap = Record<string, { label: string; variant: BadgeVariant }>

export const COMPANY_STATUS: StatusMap = {
  active: { label: 'Ativa', variant: 'success' },
  inactive: { label: 'Inativa', variant: 'secondary' },
  archived: { label: 'Arquivada', variant: 'warning' },
  purged: { label: 'Excluída', variant: 'destructive' },
}

export const MEMBER_STATUS: StatusMap = {
  invited: { label: 'Convidado', variant: 'info' },
  active: { label: 'Ativo', variant: 'success' },
  suspended: { label: 'Suspenso', variant: 'warning' },
  removed: { label: 'Removido', variant: 'secondary' },
}

export const CUSTOMER_STATUS: StatusMap = {
  lead: { label: 'Lead', variant: 'info' },
  active: { label: 'Ativo', variant: 'success' },
  delinquent: { label: 'Inadimplente', variant: 'destructive' },
  trial: { label: 'Em período de teste', variant: 'default' },
  canceled: { label: 'Cancelado', variant: 'secondary' },
  suspended: { label: 'Suspenso', variant: 'warning' },
  archived: { label: 'Arquivado', variant: 'outline' },
}

export const SUBSCRIPTION_STATUS: StatusMap = {
  trialing: { label: 'Em teste', variant: 'default' },
  active: { label: 'Ativa', variant: 'success' },
  past_due: { label: 'Em atraso', variant: 'destructive' },
  paused: { label: 'Pausada', variant: 'warning' },
  canceled: { label: 'Cancelada', variant: 'secondary' },
}

export const INVOICE_STATUS: StatusMap = {
  paid: { label: 'Pago', variant: 'success' },
  pending: { label: 'Pendente', variant: 'warning' },
  overdue: { label: 'Vencido', variant: 'destructive' },
  partially_paid: { label: 'Parcialmente pago', variant: 'info' },
  processing: { label: 'Em processamento', variant: 'default' },
  refunded: { label: 'Estornado', variant: 'secondary' },
  canceled: { label: 'Cancelado', variant: 'outline' },
}

export const DSR_STATUS: StatusMap = {
  open: { label: 'Aberta', variant: 'info' },
  in_progress: { label: 'Em andamento', variant: 'warning' },
  completed: { label: 'Concluída', variant: 'success' },
  rejected: { label: 'Rejeitada', variant: 'secondary' },
}

export function StatusBadge({ map, status }: { map: StatusMap; status: string | null | undefined }) {
  const s = map[status ?? ''] ?? { label: status ?? '—', variant: 'outline' as BadgeVariant }
  return <Badge variant={s.variant} dot>{s.label}</Badge>
}

export function statusOptions(map: StatusMap) {
  return Object.entries(map).map(([value, s]) => ({ value, label: s.label }))
}
