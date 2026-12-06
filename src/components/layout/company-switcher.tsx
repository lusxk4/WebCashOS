import { Check, ChevronsUpDown, Layers } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { CompanyAvatar } from '@/components/shared/company-avatar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export function CompanySwitcher() {
  const { isCeo } = useAuth()
  const { scope, setScope, currentCompany, companies } = useCompanyScope()
  const showAll = isCeo || companies.length > 1

  if (companies.length === 0 && !isCeo) return null
  if (companies.length === 1 && !isCeo) {
    return (
      <div className="flex min-w-0 items-center gap-2 px-1">
        <CompanyAvatar name={companies[0].name} logoPath={companies[0].logo_path} />
        <span className="truncate text-sm font-medium">{companies[0].name}</span>
      </div>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-9 max-w-[16rem] min-w-0 cursor-pointer items-center gap-2 rounded-md border bg-card px-2 text-sm shadow-xs hover:bg-muted" aria-label="Selecionar empresa">
        {currentCompany ? (
          <CompanyAvatar name={currentCompany.name} logoPath={currentCompany.logo_path} className="size-6" />
        ) : (
          <span className="flex size-6 items-center justify-center rounded-md bg-primary/10 text-primary"><Layers className="size-3.5" /></span>
        )}
        <span className="truncate font-medium">{currentCompany?.name ?? 'Todas as empresas'}</span>
        <ChevronsUpDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Escopo</DropdownMenuLabel>
        {showAll && (
          <DropdownMenuItem onSelect={() => setScope('all')}>
            <Layers /> Todas as empresas
            {scope === 'all' && <Check className="ml-auto" />}
          </DropdownMenuItem>
        )}
        {companies.length > 0 && <DropdownMenuSeparator />}
        {companies.map((c) => (
          <DropdownMenuItem key={c.company_id} onSelect={() => setScope(c.company_id)}>
            <CompanyAvatar name={c.name} logoPath={c.logo_path} className="size-5" />
            <span className="truncate">{c.name}</span>
            {scope === c.company_id && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
