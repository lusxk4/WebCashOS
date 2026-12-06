import type { ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider } from './auth'
import { CompanyScopeProvider } from './company-scope'
import { queryClient } from './query-client'
import { StepUpProvider } from './step-up'
import { ThemeProvider, useTheme } from './theme'

function ThemedToaster() {
  const { resolved } = useTheme()
  return <Toaster theme={resolved} position="top-right" richColors closeButton toastOptions={{ duration: 4500 }} />
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider>
          <CompanyScopeProvider>
            <TooltipProvider delayDuration={300}>
              <StepUpProvider>
                {children}
                <ThemedToaster />
              </StepUpProvider>
            </TooltipProvider>
          </CompanyScopeProvider>
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
