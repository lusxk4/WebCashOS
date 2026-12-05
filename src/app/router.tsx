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

function page(node: ReactNode, permission?: string, ceoOnly?: boolean) {
  return (
    <Suspense fallback={<PageFallback />}>
      {permission || ceoOnly ? <RequirePermission permission={permission} ceoOnly={ceoOnly}>{node}</RequirePermission> : node}
    </Suspense>
  )
}

function IndexRoute() {
  const { can } = useAuth()
  // Fase 2 substitui por dashboard executivo quando houver permissão dashboard.view.
  void can
  return page(<HomePage />)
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
          { path: 'conta', element: page(<AccountPage />) },
          { path: 'notificacoes', element: page(<NotificationsPage />, 'notifications.view') },
          { path: '*', element: <Navigate to="/" replace /> },
        ],
      },
    ],
  },
])
