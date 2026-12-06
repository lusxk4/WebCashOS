import { NavLink } from 'react-router-dom'
import { ChevronsLeft, ChevronsRight } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { WebCashLogo } from '@/components/shared/logo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { IMPLEMENTED_ROUTES, NAV_ITEMS, SECTION_LABELS, type NavItem } from './nav'

export function useVisibleNav(): NavItem[] {
  const { context, can } = useAuth()
  if (!context) return []
  return NAV_ITEMS.filter((item) => {
    if (!IMPLEMENTED_ROUTES.has(item.to)) return false
    if (context.is_ceo) return true
    if (item.ceoOnly) return false
    if (!item.permission) return true
    return (Array.isArray(item.permission) ? item.permission : [item.permission]).some((p) => can(p))
  })
}

export function SidebarNav({ collapsed, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const items = useVisibleNav()
  const sections = (['main', 'manage', 'system'] as const).map((s) => ({ s, items: items.filter((i) => i.section === s) })).filter((x) => x.items.length)

  return (
    <nav aria-label="Navegação principal" className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-2">
      {sections.map(({ s, items: list }) => (
        <div key={s} className="space-y-0.5">
          {!collapsed && <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">{SECTION_LABELS[s]}</p>}
          {list.map((item) => {
            const link = (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] font-medium text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-foreground',
                    isActive && 'bg-sidebar-accent text-foreground shadow-[inset_2px_0_0_var(--primary)]',
                    collapsed && 'justify-center px-0',
                  )
                }
              >
                <item.icon className="size-[17px] shrink-0 opacity-80 group-hover:opacity-100" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            )
            return collapsed ? (
              <Tooltip key={item.to}>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent side="right">{item.label}</TooltipContent>
              </Tooltip>
            ) : (
              link
            )
          })}
        </div>
      ))}
    </nav>
  )
}

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <aside
      className={cn(
        'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 lg:flex',
        collapsed ? 'w-[64px]' : 'w-[244px]',
      )}
    >
      <div className={cn('flex h-14 items-center px-4', collapsed && 'justify-center px-0')}>
        <WebCashLogo compact={collapsed} />
      </div>
      <SidebarNav collapsed={collapsed} />
      <div className={cn('border-t border-sidebar-border p-2', collapsed && 'flex justify-center')}>
        <button
          type="button"
          onClick={onToggle}
          className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
        >
          {collapsed ? <ChevronsRight className="mx-auto size-4" /> : <><ChevronsLeft className="size-4" /> Recolher</>}
        </button>
      </div>
    </aside>
  )
}
