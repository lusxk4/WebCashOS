import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'
import { AppLayout } from '@/components/layout/app-layout'
import { Skeleton } from '@/components/ui/skeleton'
import { LoginPage } from '@/modules/auth/login-page'
import { ForgotPasswordPage } from '@/modules/auth/forgot-password-page'
import { SetPasswordPage } from '@/modules/auth/set-password-page'
import { MfaPage } from '@/modules/auth/mfa-page'
import { RequireAuth, RequirePermission } from './guards'
import { useAuth } from './auth'

const AccountPage = lazy(() => import('@/modules/account/account-page').then((m) => ({ default: m.AccountPage })))
const NotificationsPage = lazy(() => import('@/modules/notifications/notifications-page').then((m) => ({ default: m.NotificationsPage })))
const DashboardPage = lazy(() => import('@/modules/dashboard/dashboard-page').then((m) => ({ default: m.DashboardPage })))
const CompaniesPage = lazy(() => import('@/modules/companies/companies-page').then((m) => ({ default: m.CompaniesPage })))
const CompanyDetailPage = lazy(() => import('@/modules/companies/company-detail-page').then((m) => ({ default: m.CompanyDetailPage })))
const EmployeesPage = lazy(() => import('@/modules/employees/employees-page').then((m) => ({ default: m.EmployeesPage })))
const CustomersPage = lazy(() => import('@/modules/customers/customers-page').then((m) => ({ default: m.CustomersPage })))
const CustomerDetailPage = lazy(() => import('@/modules/customers/customer-detail-page').then((m) => ({ default: m.CustomerDetailPage })))
const SubscriptionsPage = lazy(() => import('@/modules/finance/subscriptions-page').then((m) => ({ default: m.SubscriptionsPage })))
const FinancePage = lazy(() => import('@/modules/finance/finance-page').then((m) => ({ default: m.FinancePage })))
const DelinquencyPage = lazy(() => import('@/modules/finance/delinquency-page').then((m) => ({ default: m.DelinquencyPage })))
const ReportsPage = lazy(() => import('@/modules/reports/reports-page').then((m) => ({ default: m.ReportsPage })))
const AuditPage = lazy(() => import('@/modules/audit/audit-page').then((m) => ({ default: m.AuditPage })))
const IntegrationsPage = lazy(() => import('@/modules/integrations/integrations-page').then((m) => ({ default: m.IntegrationsPage })))
const SettingsPage = lazy(() => import('@/modules/settings/settings-page').then((m) => ({ default: m.SettingsPage })))
const HomePage = lazy(() => import('@/modules/home/home-page').then((m) => ({ default: m.HomePage })))

function PageFallback() {
  return (
    <div className="space-y-6" aria-busy="true">
      <Skeleton className="h-8 w-64" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
      </div>
      <Skeleton className="h-80" />
    </div>
  )
}

function page(node: ReactNode, permission?: string | string[], ceoOnly?: boolean) {
  return (
    <Suspense fallback={<PageFallback />}>
      {permission || ceoOnly ? <RequirePermission permission={permission} ceoOnly={ceoOnly}>{node}</RequirePermission> : node}
    </Suspense>
  )
}

function IndexRoute() {
  const { can } = useAuth()
  return can('dashboard.view') ? page(<DashboardPage />) : page(<HomePage />)
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/recuperar-senha', element: <ForgotPasswordPage /> },
  { path: '/redefinir-senha', element: <SetPasswordPage mode="recovery" /> },
  { path: '/convite', element: <SetPasswordPage mode="invite" /> },
  { path: '/mfa', element: <MfaPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <IndexRoute /> },
          { path: 'empresas', element: page(<CompaniesPage />, undefined, true) },
          { path: 'empresas/:id', element: page(<CompanyDetailPage />, undefined, true) },
          { path: 'clientes', element: page(<CustomersPage />, 'customers.view') },
          { path: 'clientes/:id', element: page(<CustomerDetailPage />, 'customers.view') },
          { path: 'assinaturas', element: page(<SubscriptionsPage />, 'subscriptions.view') },
          { path: 'financeiro', element: page(<FinancePage />, 'finance.view') },
          { path: 'inadimplencia', element: page(<DelinquencyPage />, 'delinquency.view') },
          { path: 'funcionarios', element: page(<EmployeesPage />, 'employees.view') },
          { path: 'relatorios', element: page(<ReportsPage />, 'reports.view') },
          { path: 'auditoria', element: page(<AuditPage />, 'audit.view') },
          { path: 'integracoes', element: page(<IntegrationsPage />, 'integrations.view') },
          { path: 'configuracoes', element: page(<SettingsPage />, ['settings.view', 'lgpd.view']) },
          { path: 'conta', element: page(<AccountPage />) },
          { path: 'notificacoes', element: page(<NotificationsPage />, 'notifications.view') },
          { path: '*', element: <Navigate to="/" replace /> },
        ],
      },
    ],
  },
])
