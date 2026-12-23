import { useState } from "react"
import { NavLink, useNavigate } from "react-router-dom"
import { LogOut, Shield, HelpCircle, Settings, Bell, BookOpen, KeyRound, MessageSquare, Library, Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAuth } from "@/context/AuthContext"
import { useLanguage } from "@/context/LanguageContext"
import { authService } from "@/services"
import { visibleSections } from "./navigation"
import { NotificationBell } from "@/components/NotificationBell"
import { ONBOARDING_TOUR_RESTART_EVENT } from "@/i18n/w5Onboarding"

/**
 * @param {{ className?: string, onOpenCommand?: (() => void) | null, onNavigate?: (() => void) | null, rail?: boolean }} props
 * rail: icons only on small screens, full labels from md up.
 */
export function Sidebar({ className = "", onOpenCommand = null, onNavigate = null, rail = false }) {
  const { user, signOut, updateUser } = useAuth()
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [tourError, setTourError] = useState(false)
  /** @type {{ path: string, text: string, icon: import("react").ElementType, divider?: boolean }[]} */
  const links = [
    ...visibleSections(user?.feature_flags).map((section) => ({ ...section, text: t(section.key, section.label) })),
    { path: "/access", divider: true, text: t("accessUsage"), icon: KeyRound },
    { path: "/docs", text: t("docsNavigation"), icon: BookOpen },
    { path: "/knowledge", text: t("knowledgeNavigation", "Knowledge base"), icon: Library },
    { path: "/support", text: t("supportNavigation"), icon: MessageSquare },
    { path: "/settings", text: t("settingsNavigation"), icon: Settings },
    { path: "/notifications", text: t("updatesNavigation"), icon: Bell },
    ...(user?.role === "admin" ? [{ path: "/admin", text: t("adminConsoleLabel"), icon: Shield }] : []),
  ]

  async function restartTour() {
    setTourError(false)
    setBusy(true)
    try {
      await authService.restartOnboarding()
      updateUser({ has_completed_onboarding: false })
      onNavigate?.()
      if (window.location.pathname === "/discover") {
        window.dispatchEvent(new CustomEvent(ONBOARDING_TOUR_RESTART_EVENT, { detail: { persisted: true } }))
      } else navigate("/discover?tour=restart")
    } catch { setTourError(true) }
    finally { setBusy(false) }
  }

  return (
    <nav className={cn("flex shrink-0 flex-col border-e border-border bg-surface select-none", rail ? "w-14 md:w-[210px]" : "w-[210px]", className)} aria-label={t("primaryNavigation")}>
      <NavLink to="/discover" aria-label="Helix Intelligence" className={cn("flex h-12 items-center gap-2 border-b border-border px-3 font-semibold", rail && "max-md:justify-center max-md:px-0")}>
        <img src="/brand/helix-mark.svg" alt="" className="h-5 w-5" /><span className={cn(rail && "max-md:hidden")}>Helix Intelligence</span>
      </NavLink>
      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        <p className={cn("label-mono px-2 py-2 text-text-faint", rail && "max-md:hidden")}>{t("workspaceNavigation")}</p>
        {onOpenCommand && <button type="button" onClick={onOpenCommand} aria-label={t("searchAction")} title={t("searchAction")} className={cn("flex w-full items-center gap-2 px-2 py-2 text-start text-sm text-text-muted hover:text-text", rail && "max-md:h-10 max-md:justify-center max-md:px-0")}><Search className={"h-4 w-4 shrink-0"} aria-hidden="true" /><span className={cn(rail && "max-md:hidden")}>{t("searchAction")}</span></button>}
        {links.map(({ path, text, icon: Icon, divider }) => (
          <NavLink key={path} to={path} title={rail ? text : undefined} id={path === "/discover" ? "tour-discover-nav" : undefined}
            className={({ isActive }) => cn("relative flex items-center gap-2 rounded-sm px-2 py-2 text-sm transition-colors duration-150", divider && "mt-3 before:absolute before:inset-x-0 before:-top-2 before:h-px before:bg-border", rail && "max-md:h-10 max-md:justify-center max-md:px-0", isActive ? "bg-surface-3 font-semibold text-text after:absolute after:inset-y-1.5 after:start-0 after:w-0.5 after:bg-accent [&>svg]:text-accent" : "text-text-muted hover:bg-surface-2 hover:text-text")}>
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className={cn(rail && "max-md:sr-only")}>{text}</span>
          </NavLink>
        ))}
      </div>
      <div className={cn("space-y-2 border-t border-border p-3", rail && "max-md:px-0")}>
        <p className={cn("truncate text-xs text-text-muted", rail && "max-md:hidden")}>{user?.name || user?.email}</p>
        {tourError && <p role="alert" className="text-xs text-danger">{t("tourRestartFailed")}</p>}
        <div className={cn("flex items-center gap-3", rail && "max-md:flex-col")}>
          <NotificationBell className="" />
          <button type="button" onClick={restartTour} disabled={busy} aria-label={t("helpTour")} title={t("helpTour")} className="text-text-muted hover:text-text disabled:opacity-50"><HelpCircle className="h-4 w-4" /></button>
          <button type="button" onClick={signOut} aria-label={t("logout")} title={t("logout")} className="text-text-muted hover:text-text"><LogOut className="h-4 w-4" /></button>
        </div>
      </div>
    </nav>
  )
}
