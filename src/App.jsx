import { EXPERIMENTAL_FEATURES_ENABLED } from "@/lib/productFeatures"
import { lazy, Suspense, useEffect } from "react"
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom"
import { AppShell } from "@/app/AppShell"
import { ProtectedRoute } from "@/app/ProtectedRoute"
import { TelemetryProvider } from "@/app/TelemetryContext"
import { NAV_SECTIONS, hasFeature } from "@/app/navigation"
import { ADMIN_NAV_ITEMS } from "@/app/admin/adminNavigation"
import { AuthProvider, useAuth } from "@/context/AuthContext"
import { SearchProvider } from "@/context/SearchContext"
import { LanguageProvider } from "@/context/LanguageContext"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { trackPageview } from "@/lib/analytics"
import { captureAttribution } from "@/lib/utm"

// Safe lazy-loading with automatic auto-reload on stale deployment chunks
function safeLazy(importFn) {
  return lazy(async () => {
    try {
      return await importFn()
    } catch (err) {
      console.warn("A lazy-loaded module failed to load.")
      let lastReload
      try {
        lastReload = Number(window.sessionStorage.getItem("chunk_reload_lock") || 0)
      } catch {
        throw err
      }
      const now = Date.now()
      if (now - lastReload > 8000) {
        try {
          window.sessionStorage.setItem("chunk_reload_lock", String(now))
        } catch {
          throw err
        }
        window.location.reload()
        return new Promise(() => {})
      }
      throw err
    }
  })
}

const LandingPage = safeLazy(() => import("@/pages/LandingPage").then(m => ({ default: m.LandingPage })))
const PricingAdminPage = safeLazy(() => import("@/pages/admin/PricingAdminPage").then(m => ({ default: m.PricingAdminPage })))
const KnowledgeBasePage = safeLazy(() => import("@/pages/admin/KnowledgeBasePage").then(m => ({ default: m.KnowledgeBasePage })))
const PricingPage = safeLazy(() => import("@/pages/PricingPage").then(m => ({ default: m.PricingPage })))
const AdminShell = safeLazy(() => import("@/app/admin/AdminShell").then(m => ({ default: m.AdminShell })))

// Lazy loaded pages with robust named export mapping
const SignInPage = safeLazy(() => import("@/pages/auth/SignInPage").then(m => ({ default: m.SignInPage })))
const SignUpPage = safeLazy(() => import("@/pages/auth/SignUpPage").then(m => ({ default: m.SignUpPage })))
const ForgotPasswordPage = safeLazy(() => import("@/pages/auth/ForgotPasswordPage").then(m => ({ default: m.ForgotPasswordPage })))
const ResetPasswordPage = safeLazy(() => import("@/pages/auth/ResetPasswordPage").then(m => ({ default: m.ResetPasswordPage })))
const DiscoverPage = safeLazy(() => import("@/pages/DiscoverPage").then(m => ({ default: m.DiscoverPage })))
const optionalPage = (page) => EXPERIMENTAL_FEATURES_ENABLED ? page : <Navigate to="/discover" replace />

/* Monitors and Boards follow the workspace's own flags (the same ones the
   API enforces), not a build-time switch. Team stays experimental. */
function FeaturePage({ feature, children }) {
  const { user } = useAuth()
  return hasFeature(feature, user?.feature_flags) ? children : <Navigate to="/discover" replace />
}

const MonitorsPage = safeLazy(() => import("@/pages/MonitorsPage").then(m => ({ default: m.MonitorsPage })))
const MonitorDashboardPage = safeLazy(() => import("@/pages/MonitorDashboardPage").then(m => ({ default: m.MonitorDashboardPage })))
const AdvertiserPage = safeLazy(() => import("@/pages/AdvertiserPage").then(m => ({ default: m.AdvertiserPage })))
const AgentPage = safeLazy(() => import("@/pages/AgentPage").then(m => ({ default: m.AgentPage })))
const SwipeFilesPage = safeLazy(() => import("@/pages/SwipeFilesPage").then(m => ({ default: m.SwipeFilesPage })))
const BillingPage = safeLazy(() => import("@/pages/BillingPage").then(m => ({ default: m.BillingPage })))
const TeamPage = safeLazy(() => import("@/pages/TeamPage").then(m => ({ default: m.TeamPage })))
const TeamAcceptPage = safeLazy(() => import("@/pages/TeamPage").then(m => ({ default: m.TeamAcceptPage })))
const PendingLoopPage = safeLazy(() => import("@/pages/PendingLoopPage").then(m => ({ default: m.PendingLoopPage })))
const NotFoundPage = safeLazy(() => import("@/pages/NotFoundPage").then(m => ({ default: m.NotFoundPage })))
const OverviewPage = safeLazy(() => import("@/pages/admin/OverviewPage").then(m => ({ default: m.OverviewPage })))
const AdminPendingPage = safeLazy(() => import("@/pages/admin/AdminPendingPage").then(m => ({ default: m.AdminPendingPage })))
const OrganizationsPage = safeLazy(() => import("@/pages/admin/OrganizationsPage").then(m => ({ default: m.OrganizationsPage })))
const AccessRequestsPage = safeLazy(() => import("@/pages/admin/AccessRequestsPage").then(m => ({ default: m.AccessRequestsPage })))
const UsagePage = safeLazy(() => import("@/pages/admin/UsagePage").then(m => ({ default: m.UsagePage })))
const FeatureFlagsPage = safeLazy(() => import("@/pages/admin/FeatureFlagsPage").then(m => ({ default: m.FeatureFlagsPage })))
const UsersPage = safeLazy(() => import("@/pages/admin/UsersPage").then(m => ({ default: m.UsersPage })))
const UpdatesPage = safeLazy(() => import("@/pages/admin/UpdatesPage").then(m => ({ default: m.UpdatesPage })))
const SupportAdminPage = safeLazy(() => import("@/pages/admin/SupportAdminPage").then(m => ({ default: m.SupportAdminPage })))
const ScrapeJobsPage = safeLazy(() => import("@/pages/admin/ScrapeJobsPage").then(m => ({ default: m.ScrapeJobsPage })))
const DataSourcesPage = safeLazy(() => import("@/pages/admin/DataSourcesPage").then(m => ({ default: m.DataSourcesPage })))
const SystemHealthPage = safeLazy(() => import("@/pages/admin/SystemHealthPage").then(m => ({ default: m.SystemHealthPage })))
const AuditLogPage = safeLazy(() => import("@/pages/admin/AuditLogPage").then(m => ({ default: m.AuditLogPage })))
const GuestBoardPage = safeLazy(() => import("@/pages/GuestBoardPage").then(m => ({ default: m.GuestBoardPage })))
const PublicPlaybookPage = safeLazy(() => import("@/pages/PublicPlaybookPage").then(m => ({ default: m.PublicPlaybookPage })))
const PublicUpdatesPage = safeLazy(() => import("@/pages/PublicUpdatesPage").then(m => ({ default: m.PublicUpdatesPage })))
const ProfileSettingsPage = safeLazy(() => import("@/pages/ProfileSettingsPage").then(m => ({ default: m.ProfileSettingsPage })))
const KnowledgePage = safeLazy(() => import("@/pages/KnowledgePage").then(m => ({ default: m.KnowledgePage })))
const SupportPage = safeLazy(() => import("@/pages/SupportPage").then(m => ({ default: m.SupportPage })))
const NotificationsPage = safeLazy(() => import("@/pages/NotificationsPage").then(m => ({ default: m.NotificationsPage })))
const DocsHomePage = safeLazy(() => import("@/pages/docs/DocsHomePage").then(m => ({ default: m.DocsHomePage })))
const DocsDetailPage = safeLazy(() => import("@/pages/docs/DocsDetailPage").then(m => ({ default: m.DocsDetailPage })))
const LegalPage = safeLazy(() => import("@/pages/LegalPage").then(m => ({ default: m.LegalPage })))

const PUBLIC_TITLES = {
  "/docs": "Documentation & API Reference",
  "/privacy": "Privacy Policy",
  "/terms": "Terms of Service",
  "/cookies": "Cookie Policy",
  "/legal": "Legal Documents & Compliance",
  "/legal/subprocessors": "Authorized Sub-processors",
  "/sign-in": "Sign in",
  "/sign-up": "Create account",
  "/forgot-password": "Reset password",
  "/reset-password": "Set a new password",
  "/swipe-files": "Swipe Files",
  "/billing": "Billing & Usage",
  "/team": "Team Members",
  "/settings": "Profile & Settings",
  "/support": "Support & Feedback",
  "/knowledge": "Knowledge base",
  "/notifications": "Notifications & Announcements",
}

function DocumentTitle() {
  const { pathname } = useLocation()

  useEffect(() => {
    const adminItem = [...ADMIN_NAV_ITEMS]
      .sort((a, b) => b.path.length - a.path.length)
      .find((i) => pathname === i.path || pathname.startsWith(`${i.path}/`))
    const section = NAV_SECTIONS.find((s) => pathname.startsWith(s.path))
    const label = PUBLIC_TITLES[pathname] ?? adminItem?.label ?? section?.label
    document.title = label ? `${label} · Helix Intelligence` : "Helix Intelligence"
  }, [pathname])

  // SPA pageview and UTM referral attribution capture on every route change
  useEffect(() => {
    captureAttribution()
    trackPageview(pathname)
  }, [pathname])

  return null
}

function AuthenticatedShell() {
  return (
    <AppShell>
      {/* Region boundary: a page-level crash shows a contained error while
          the shell (sidebar, nav, status bar) stays alive. */}
      <ErrorBoundary variant="region" label="This page">
        <Outlet />
      </ErrorBoundary>
    </AppShell>
  )
}

function AdminShellLayout() {
  return (
    <AdminShell>
      <ErrorBoundary variant="region" label="This admin page">
        <Outlet />
      </ErrorBoundary>
    </AdminShell>
  )
}

function PageLoader() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#888', fontFamily: 'system-ui' }}>
      <div style={{ textAlign: 'center' }}>
        <img src="/brand/helix-mark.svg" alt="" width="28" height="28" style={{ margin: '0 auto 12px' }} />
        <div>Loading…</div>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <TelemetryProvider>
        <LanguageProvider>
          <AuthProvider>
            <SearchProvider>
              <DocumentTitle />
              <Suspense fallback={<PageLoader />}>
                <Routes>
                  {/* Public front door */}
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/pricing" element={<PricingPage />} />

                  <Route path="/sign-in" element={<SignInPage />} />
                  <Route path="/sign-up" element={<SignUpPage />} />
                  <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  <Route path="/reset-password" element={<ResetPasswordPage />} />
                  <Route path="/playbook/:publicId" element={<PublicPlaybookPage />} />
                  <Route path="/b/:token" element={<GuestBoardPage />} />
                  <Route path="/updates" element={<PublicUpdatesPage />} />
                  <Route path="/legal" element={<LegalPage />} />
                  <Route path="/legal/:section" element={<LegalPage />} />
                  <Route path="/privacy" element={<LegalPage />} />
                  <Route path="/terms" element={<LegalPage />} />
                  <Route path="/cookies" element={<LegalPage />} />

                  {/* Public documentation system */}
                  <Route path="/docs" element={<DocsHomePage />} />
                  <Route path="/docs/:section" element={<DocsDetailPage />} />
                  <Route path="/docs/:section/:slug" element={<DocsDetailPage />} />

                  {/* Admin console — admin role only */}
                  <Route element={<ProtectedRoute requireRole="admin" />}>
                    <Route element={<AdminShellLayout />}>
                      <Route path="/admin" element={<OverviewPage />} />
                      <Route path="/admin/organizations" element={<OrganizationsPage />} />
                      <Route path="/admin/access-requests" element={<AccessRequestsPage />} />
                      <Route path="/admin/usage" element={optionalPage(<UsagePage />)} />
                      <Route path="/admin/feature-flags" element={optionalPage(<FeatureFlagsPage />)} />
                      <Route path="/admin/users" element={<UsersPage />} />
                      <Route path="/admin/pricing" element={<PricingAdminPage />} />
                      <Route path="/admin/updates" element={<UpdatesPage />} />
                      <Route path="/admin/knowledge-base" element={<KnowledgeBasePage />} />
                      <Route path="/admin/support" element={<SupportAdminPage />} />
                      <Route path="/admin/data-sources" element={optionalPage(<DataSourcesPage />)} />
                      <Route path="/admin/scrape-jobs" element={optionalPage(<ScrapeJobsPage />)} />
                      <Route path="/admin/health" element={<SystemHealthPage />} />
                      <Route path="/admin/audit-log" element={<AuditLogPage />} />
                      {ADMIN_NAV_ITEMS.filter((i) => !i.built).map((item) => (
                        <Route
                          key={item.key}
                          path={item.path}
                          element={<AdminPendingPage itemKey={item.key} />}
                        />
                      ))}
                    </Route>
                  </Route>

                  {/* Customer authenticated app */}
                  <Route element={<ProtectedRoute />}>
                    <Route element={<AuthenticatedShell />}>
                      <Route path="/discover" element={<DiscoverPage />} />
                      <Route path="/monitors" element={<FeaturePage feature="monitors"><MonitorsPage /></FeaturePage>} />
                      <Route path="/monitors/:id" element={<FeaturePage feature="monitors"><MonitorDashboardPage /></FeaturePage>} />
                      <Route path="/advertisers/:brandId" element={<FeaturePage feature="discover"><AdvertiserPage /></FeaturePage>} />
                      <Route path="/agent" element={<FeaturePage feature="ask_helix"><AgentPage /></FeaturePage>} />
                      <Route path="/swipe-files" element={<FeaturePage feature="swipe_files"><SwipeFilesPage /></FeaturePage>} />
                      <Route path="/access" element={<BillingPage />} />
                      <Route path="/billing" element={<Navigate to="/access" replace />} />
                      <Route path="/team" element={optionalPage(<TeamPage />)} />
                      <Route path="/team/accept" element={optionalPage(<TeamAcceptPage />)} />
                      <Route path="/settings" element={<ProfileSettingsPage />} />
                      <Route path="/knowledge" element={<KnowledgePage />} />
                      <Route path="/support" element={<SupportPage />} />
                      <Route path="/notifications" element={<NotificationsPage />} />
                      {NAV_SECTIONS.filter((s) => s.status === "pending").map((section) => (
                        <Route
                          key={section.key}
                          path={section.path}
                          element={<PendingLoopPage sectionKey={section.key} />}
                        />
                      ))}
                      <Route path="*" element={<NotFoundPage />} />
                    </Route>
                  </Route>
                </Routes>
              </Suspense>
            </SearchProvider>
          </AuthProvider>
        </LanguageProvider>
      </TelemetryProvider>
    </ErrorBoundary>
  )
}
