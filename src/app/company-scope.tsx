import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAuth, type CompanyAccess } from './auth'

/**
 * Escopo de empresa selecionado no topo. É APENAS um filtro de conveniência da interface:
 * o banco continua decidindo, via RLS, quais linhas o usuário pode ler/alterar.
 * 'all' só existe para o CEO (visão consolidada).
 */
interface CompanyScopeState {
  scope: string | 'all'
  setScope: (id: string | 'all') => void
  /** company_id para filtrar consultas (null = todas as empresas permitidas). */
  companyId: string | null
  currentCompany: CompanyAccess | null
  companies: CompanyAccess[]
}

const STORAGE_KEY = 'webcash-company-scope'
const CompanyScopeContext = createContext<CompanyScopeState | null>(null)

export function CompanyScopeProvider({ children }: { children: ReactNode }) {
  const { context } = useAuth()
  const companies = useMemo(() => context?.companies ?? [], [context])
  const [scope, setScopeState] = useState<string | 'all'>(() => localStorage.getItem(STORAGE_KEY) || 'all')

  // Garante um escopo válido para o usuário atual.
  useEffect(() => {
    if (!context) return
    const valid = scope === 'all' ? context.is_ceo || companies.length > 1 : companies.some((c) => c.company_id === scope)
    if (!valid) {
      const next = context.is_ceo ? 'all' : (companies[0]?.company_id ?? 'all')
      setScopeState(next)
      localStorage.setItem(STORAGE_KEY, next)
    }
  }, [context, companies, scope])

  const setScope = useCallback((id: string | 'all') => {
    setScopeState(id)
    localStorage.setItem(STORAGE_KEY, id)
  }, [])

  const value = useMemo<CompanyScopeState>(() => {
    const currentCompany = scope === 'all' ? null : (companies.find((c) => c.company_id === scope) ?? null)
    return { scope, setScope, companyId: currentCompany?.company_id ?? null, currentCompany, companies }
  }, [scope, setScope, companies])

  return <CompanyScopeContext.Provider value={value}>{children}</CompanyScopeContext.Provider>
}

export function useCompanyScope() {
  const ctx = useContext(CompanyScopeContext)
  if (!ctx) throw new Error('useCompanyScope deve ser usado dentro de CompanyScopeProvider')
  return ctx
}
