import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { LogOut, Menu, Monitor, Moon, Sun, UserCog } from 'lucide-react'
import { useAuth } from '@/app/auth'
import { useTheme, type ThemePreference } from '@/app/theme'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { WebCashLogo } from '@/components/shared/logo'
import { initials } from '@/lib/format'
import { CompanySwitcher } from './company-switcher'
import { NotificationBell } from './notification-bell'
import { SidebarNav } from './sidebar'

const THEME_ICON = { light: Sun, dark: Moon, system: Monitor }

export function Topbar() {
  const { context, signOut } = useAuth()
  const { theme, setTheme } = useTheme()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const ThemeIcon = THEME_ICON[theme]
  const nextTheme: Record<ThemePreference, ThemePreference> = { light: 'dark', dark: 'system', system: 'light' }
  const themeLabel = { light: 'Tema claro', dark: 'Tema escuro', system: 'Tema do sistema' }

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur-md sm:px-5">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Abrir menu">
        <Menu className="size-5" />
      </Button>
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[280px] gap-2 p-0 pt-4">
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <div className="px-5 pb-2"><WebCashLogo /></div>
          <SidebarNav onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="min-w-0 flex-1">
        <CompanySwitcher />
      </div>

      <Button variant="ghost" size="icon" onClick={() => setTheme(nextTheme[theme])} aria-label={`${themeLabel[theme]} — alternar`} title={themeLabel[theme]}>
        <ThemeIcon className="size-[18px]" />
      </Button>
      <NotificationBell />

      <DropdownMenu>
        <DropdownMenuTrigger className="ml-1 cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-ring" aria-label="Menu do usuário">
          <Avatar className="size-8">
            <AvatarFallback>{initials(context?.full_name || context?.email)}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="space-y-0.5">
            <p className="truncate text-sm font-medium text-foreground">{context?.full_name || 'Usuário'}</p>
            <p className="truncate text-xs font-normal">{context?.email}</p>
            {context?.is_ceo && <p className="pt-1 text-[11px] font-semibold tracking-wide text-primary uppercase">CEO</p>}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link to="/conta"><UserCog /> Minha conta e segurança</Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={async () => {
              await signOut()
              navigate('/login', { replace: true })
            }}
          >
            <LogOut /> Sair
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}
