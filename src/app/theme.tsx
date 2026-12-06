import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { queryClient } from './query-client'
import { useAuth } from './auth'

export type ThemePreference = 'light' | 'dark' | 'system'

interface ThemeState {
  theme: ThemePreference
  resolved: 'light' | 'dark'
  setTheme: (t: ThemePreference) => void
}

const ThemeContext = createContext<ThemeState | null>(null)
const STORAGE_KEY = 'webcash-theme'

function systemPrefersDark() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { context } = useAuth()
  const [theme, setThemeState] = useState<ThemePreference>(() => (localStorage.getItem(STORAGE_KEY) as ThemePreference) || 'system')
  const [systemDark, setSystemDark] = useState(systemPrefersDark)

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', listener)
    return () => mq.removeEventListener('change', listener)
  }, [])

  // Preferência persistida por usuário (profiles.theme) prevalece após o login.
  useEffect(() => {
    if (context?.theme && context.theme !== theme) {
      setThemeState(context.theme)
      localStorage.setItem(STORAGE_KEY, context.theme)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context?.theme])

  const resolved: 'light' | 'dark' = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark')
  }, [resolved])

  const setTheme = useCallback(
    (t: ThemePreference) => {
      setThemeState(t)
      localStorage.setItem(STORAGE_KEY, t)
      if (context?.user_id) {
        supabase.from('profiles').update({ theme: t }).eq('id', context.user_id).then(({ error }) => {
          if (!error) void queryClient.invalidateQueries({ queryKey: ['my-context'] })
        })
      }
    },
    [context?.user_id],
  )

  return <ThemeContext.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme deve ser usado dentro de ThemeProvider')
  return ctx
}
