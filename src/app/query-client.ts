import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        const code = (error as { code?: string })?.code
        if (code === '42501' || code === 'PGRST116' || code === '28000') return false
        return failureCount < 2
      },
    },
  },
})
