import {
  Bell, Building2, CreditCard, FileBarChart, LayoutDashboard, Plug, Repeat, ScrollText, Settings, ShieldAlert, Users, UserSquare2,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  /** Permissão exigida (em alguma empresa). Lista = qualquer uma delas. */
  permission?: string | string[]
  /** Exclusivo do CEO. */
  ceoOnly?: boolean
  /** Visível para o CEO OU para quem tem a permissão. */
  section: 'main' | 'manage' | 'system'
}

/** Menu do CEO (ordem definida no escopo do produto). Para demais usuários, filtrado por permissão. */
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Visão Geral', icon: LayoutDashboard, permission: 'dashboard.view', section: 'main' },
  { to: '/empresas', label: 'Empresas', icon: Building2, ceoOnly: true, section: 'main' },
  { to: '/clientes', label: 'Clientes', icon: UserSquare2, permission: 'customers.view', section: 'main' },
  { to: '/assinaturas', label: 'Assinaturas', icon: Repeat, permission: 'subscriptions.view', section: 'main' },
  { to: '/financeiro', label: 'Financeiro', icon: CreditCard, permission: 'finance.view', section: 'main' },
  { to: '/inadimplencia', label: 'Inadimplência', icon: ShieldAlert, permission: 'delinquency.view', section: 'main' },
  { to: '/funcionarios', label: 'Funcionários', icon: Users, permission: 'employees.view', section: 'manage' },
  { to: '/relatorios', label: 'Relatórios', icon: FileBarChart, permission: 'reports.view', section: 'manage' },
  { to: '/notificacoes', label: 'Notificações', icon: Bell, permission: 'notifications.view', section: 'manage' },
  { to: '/auditoria', label: 'Auditoria', icon: ScrollText, permission: 'audit.view', section: 'system' },
  { to: '/integracoes', label: 'Integrações', icon: Plug, permission: 'integrations.view', section: 'system' },
  { to: '/configuracoes', label: 'Configurações', icon: Settings, permission: ['settings.view', 'lgpd.view'], section: 'system' },
]

/** Rotas efetivamente implementadas — itens fora desta lista não aparecem no menu. */
export const IMPLEMENTED_ROUTES = new Set<string>(['/', '/empresas', '/clientes', '/assinaturas', '/financeiro', '/inadimplencia', '/funcionarios', '/relatorios', '/notificacoes', '/auditoria', '/integracoes', '/configuracoes'])

export const SECTION_LABELS: Record<NavItem['section'], string> = {
  main: 'Operação',
  manage: 'Gestão',
  system: 'Sistema',
}
