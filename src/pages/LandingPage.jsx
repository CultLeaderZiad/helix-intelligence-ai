import { useEffect } from "react"
import { PublicHeader } from "@/app/PublicHeader"
import { Hero } from "@/features/marketing/Hero"
import { ProductSection } from "@/features/marketing/ProductSection"
import { RulesSection } from "@/features/marketing/RulesSection"
import { AccessSection } from "@/features/marketing/AccessSection"
import { MarketingFooter } from "@/features/marketing/MarketingFooter"
import { ScrollToTopButton } from "@/components/ui/ScrollToTopButton"
import { SkipToContent } from "@/components/ui/SkipToContent"

/**
 * ============================================================
 * LANDING — the public front door at "/"
 * ============================================================
 * The site's only fully public surface. It shares the pre-auth chrome
 * (PublicHeader / footer) with the auth pages, and its sections carry the
 * ids the header nav already points at (#product, #access) so those
 * links finally resolve. Nothing here is gated: visitors reach the auth
 * pages only by choosing Sign in / Get started.
 * ============================================================
 */
export function LandingPage() {
  // The page loads after the browser has already tried the hash, so jump again.
  useEffect(() => {
    if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView?.()
  }, [])

  return (
    <div className="site flex min-h-dvh flex-col bg-bg">
      {/* Skip to Content for keyboard accessibility */}
      <SkipToContent targetId="main-content" />

      <PublicHeader />
      <main id="main-content" tabIndex={-1} className="grid-backdrop flex-1 focus:outline-none">
        {/* One framed sheet: every section shares its edges, colours and hairlines. */}
        <div className="mx-auto max-w-7xl divide-y divide-border border-border bg-bg xl:border-x">
          <Hero />
          <ProductSection />
          <RulesSection />
          <AccessSection />
        </div>
      </main>
      <MarketingFooter />

      {/* Floating Scroll to Top button */}
      <ScrollToTopButton />
    </div>
  )
}

export default LandingPage
