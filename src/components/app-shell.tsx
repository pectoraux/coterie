'use client'

import {
  Compass, Handshake, Wallet, Radar, BadgeCheck, Star,
  RefreshCw, Ticket, MessageCircle, Settings, Sparkles, ShieldCheck, ShieldAlert,
  LogOut, ChevronUp, User,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useApp, type ViewId } from '@/lib/store'
import { Button } from '@/components/ui/button'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { useTheme } from 'next-themes'
import { Moon, Sun } from 'lucide-react'
import type { Role } from '@prisma/client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useSignout } from '@/components/auth/use-signout'

interface NavItem {
  id: ViewId
  label: string
  icon: typeof Compass
  group: 'main' | 'trust' | 'market' | 'account' | 'admin'
  roles?: Role[]
}

const ADMIN_ROLES: Role[] = ['ADMIN', 'SUPER_ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT']

const NAV: NavItem[] = [
  { id: 'discover', label: 'Discover', icon: Compass, group: 'main' },
  { id: 'partnerships', label: 'Partnerships', icon: Handshake, group: 'main' },
  { id: 'chat', label: 'Messages', icon: MessageCircle, group: 'main' },
  { id: 'meetings', label: 'Meetings', icon: Radar, group: 'trust' },
  { id: 'verify', label: 'Verification', icon: BadgeCheck, group: 'trust' },
  { id: 'ratings', label: 'Ratings', icon: Star, group: 'trust' },
  { id: 'wallet', label: 'Wallet', icon: Wallet, group: 'market' },
  { id: 'swaps', label: 'Swaps', icon: RefreshCw, group: 'market' },
  { id: 'lotteries', label: 'Lotteries', icon: Ticket, group: 'market' },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'account' },
  { id: 'security', label: 'Security', icon: ShieldAlert, group: 'account' },
  { id: 'admin', label: 'Admin', icon: ShieldCheck, group: 'admin', roles: ADMIN_ROLES },
]

const GROUPS: { id: NavItem['group']; label: string }[] = [
  { id: 'main', label: 'Circle' },
  { id: 'trust', label: 'Trust' },
  { id: 'market', label: 'Marketplace' },
  { id: 'account', label: 'Account' },
  { id: 'admin', label: 'Administration' },
]

function ThemeToggle() {
  const { setTheme } = useTheme()
  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-9 w-9 text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        const isDark = document.documentElement.classList.contains('dark')
        setTheme(isDark ? 'light' : 'dark')
      }}
      aria-label="Toggle dark mode"
      title="Toggle theme"
      suppressHydrationWarning
    >
      <Sun className="hidden dark:block h-4 w-4" aria-hidden="true" />
      <Moon className="block dark:hidden h-4 w-4" aria-hidden="true" />
      <span className="sr-only">Toggle dark mode</span>
    </Button>
  )
}

export interface AppShellUser {
  name: string
  handle: string
  avatarUrl: string | null
  role?: Role
}

export function AppShell({ children, me }: { children: React.ReactNode; me: AppShellUser | null }) {
  const { view, setView } = useApp()
  const { signOutCurrent } = useSignout()

  // Filter NAV: admin items only render if the current user has a matching role.
  const visibleNav = NAV.filter((n) => {
    if (!n.roles) return true
    if (!me?.role) return false
    return n.roles.includes(me.role)
  })
  const visibleGroups = GROUPS.filter((g) => visibleNav.some((n) => n.group === g.id))

  return (
    <div className="min-h-screen flex bg-background overflow-x-hidden">
      {/* Desktop sidebar */}
      <aside
        className="hidden md:flex md:w-64 lg:w-72 flex-col bg-sidebar text-sidebar-foreground fixed inset-y-0 left-0 z-30 border-r border-sidebar-border"
        role="complementary"
        aria-label="Primary navigation"
      >
        <div className="flex items-center gap-2.5 px-5 h-16 border-b border-sidebar-border">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg shadow-emerald-900/30">
            <Sparkles className="h-5 w-5 text-gold" />
          </div>
          <div className="leading-tight">
            <div className="font-semibold tracking-tight text-sidebar-foreground">Coterie</div>
            <div className="text-[10px] uppercase tracking-widest text-gold/80">Exclusive Partnerships</div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Main sections">
          {visibleGroups.map((g) => (
            <div key={g.id}>
              <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-sidebar-foreground/40">
                {g.label}
              </div>
              <div className="space-y-0.5">
                {visibleNav.filter((n) => n.group === g.id).map((item) => {
                  const active = view === item.id
                  return (
                    <button
                      key={item.id}
                      onClick={() => setView(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar',
                        active
                          ? 'bg-sidebar-primary text-sidebar-primary-foreground shadow-sm'
                          : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {item.label}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-sidebar-border p-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={`Open account menu for ${me?.name || 'current user'}`}
                className="w-full flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-sidebar-accent transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Avatar className="h-9 w-9 border border-sidebar-border">
                  <AvatarImage src={me?.avatarUrl || undefined} alt={me?.name ? `${me.name} profile photo` : 'User avatar'} />
                  <AvatarFallback className="bg-sidebar-accent text-sidebar-foreground text-xs">
                    {me?.name?.split(' ').map((n) => n[0]).join('')}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 text-left leading-tight">
                  <div className="truncate text-sm font-medium text-sidebar-foreground">{me?.name || '—'}</div>
                  <div className="truncate text-xs text-sidebar-foreground/50">@{me?.handle}</div>
                </div>
                <ChevronUp className="h-4 w-4 text-sidebar-foreground/50 shrink-0" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-56 mb-2">
              <DropdownMenuLabel className="font-normal">
                <div className="flex flex-col space-y-1">
                  <p className="text-sm font-medium leading-none">{me?.name || 'User'}</p>
                  <p className="text-xs leading-none text-muted-foreground">@{me?.handle}</p>
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setView('settings')} className="cursor-pointer">
                <Settings className="mr-2 h-4 w-4" />
                <span>Settings</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setView('security')} className="cursor-pointer">
                <ShieldAlert className="mr-2 h-4 w-4" />
                <span>Security</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => signOutCurrent()} className="cursor-pointer text-rose-600 dark:text-rose-400 focus:text-rose-600 dark:focus:text-rose-400">
                <LogOut className="mr-2 h-4 w-4" />
                <span>Sign out</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 md:ml-64 lg:ml-72">
        {/* Mobile header */}
        <header className="md:hidden sticky top-0 z-20 flex items-center justify-between px-4 h-14 bg-sidebar text-sidebar-foreground border-b border-sidebar-border pt-[env(safe-area-inset-top)]">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-600 to-emerald-800">
              <Sparkles className="h-4 w-4 text-gold" />
            </div>
            <span className="font-semibold tracking-tight">Coterie</span>
          </div>
          <ThemeToggle />
        </header>

        <main className="flex-1 min-w-0 pb-24 md:pb-0" role="main">{children}</main>

        {/* Mobile bottom nav */}
        <nav
          className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-sidebar/95 backdrop-blur border-t border-sidebar-border pb-[env(safe-area-inset-bottom)]"
          aria-label="Mobile navigation"
        >
          <div className="grid grid-cols-6 gap-0.5 px-1 py-1">
            {visibleNav.filter((n) => ['discover', 'partnerships', 'wallet', 'meetings', 'chat'].includes(n.id)).map((item) => {
              const active = view === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => setView(item.id)}
                  aria-current={active ? 'page' : undefined}
                  aria-label={item.label}
                  className={cn(
                    'flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-lg text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar',
                    active ? 'text-gold' : 'text-sidebar-foreground/60'
                  )}
                >
                  <item.icon className="h-5 w-5" aria-hidden="true" />
                  {item.label}
                </button>
              )
            })}
            {/* More menu (mobile) — access settings, security, sign out */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  aria-label="More options"
                  className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-lg text-[10px] font-medium text-sidebar-foreground/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar"
                >
                  <Avatar className="h-5 w-5">
                    <AvatarImage src={me?.avatarUrl || undefined} alt={me?.name} />
                    <AvatarFallback className="text-[8px] bg-sidebar-accent text-sidebar-foreground">
                      {me?.name?.split(' ').map((n) => n[0]).join('')}
                    </AvatarFallback>
                  </Avatar>
                  More
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="flex flex-col space-y-1">
                    <p className="text-sm font-medium leading-none">{me?.name || 'User'}</p>
                    <p className="text-xs leading-none text-muted-foreground">@{me?.handle}</p>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setView('settings')} className="cursor-pointer">
                  <Settings className="mr-2 h-4 w-4" />
                  <span>Settings</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setView('security')} className="cursor-pointer">
                  <ShieldAlert className="mr-2 h-4 w-4" />
                  <span>Security</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => signOutCurrent()} className="cursor-pointer text-rose-600 dark:text-rose-400 focus:text-rose-600 dark:focus:text-rose-400">
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Sign out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </nav>
      </div>
    </div>
  )
}

export function DesktopHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <header className="hidden md:flex sticky top-0 z-20 items-center justify-between gap-4 px-6 lg:px-8 h-16 bg-background/80 backdrop-blur border-b border-border" role="banner">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight truncate">{title}</h1>
        {subtitle && <p className="text-xs text-muted-foreground truncate">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">
        {action}
        <ThemeToggle />
      </div>
    </header>
  )
}
