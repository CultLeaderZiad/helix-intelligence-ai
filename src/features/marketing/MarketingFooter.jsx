import { Link } from "react-router-dom"
import { useLanguage } from "@/context/LanguageContext"
import { useW8Copy } from "@/i18n/w8Product"
import { usePricingCopy } from "@/i18n/pricing"
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/supportEmail"
import { PoweredByCyreax } from "./PoweredByCyreax"

/** @param {{ to: string, children: import("react").ReactNode }} props */
function FooterLink({ to, children }) {
  const cls = "inline-flex min-h-9 items-center text-text-muted transition-colors hover:text-white"
  // Anchors, files, and mailto leave the router. App routes stay in it.
  const external = /^(?:https?:|mailto:|tel:)/.test(to) || to.includes("#") || to.endsWith(".md")
  return external ? (
    <a href={to} className={cls}>{children}</a>
  ) : (
    <Link to={to} className={cls}>{children}</Link>
  )
}

/** @param {{ title: string, links: [string, string][], className: string }} props */
function Column({ title, links, className }) {
  return (
    <div className={`flex flex-col gap-3.5 ${className}`}>
      <span className="text-sm font-bold text-text">{title}</span>
      <ul className="flex flex-col gap-1 text-sm">
        {links.map(([label, to]) => (
          <li key={to}>
            <FooterLink to={to}>{label}</FooterLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Public footer. Links point only at pages that exist; legal pages are the draft disclosures. */
export function MarketingFooter() {
  const { t } = useLanguage()
  const c = useW8Copy()
  const pricing = usePricingCopy()

  return (
    <footer className="site border-t border-border bg-bg text-text-muted">
      <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20">
        <div className="grid grid-cols-2 gap-12 md:grid-cols-12">
          <div className="flex flex-col gap-4 col-span-2 md:col-span-5">
            <Link to="/" className="text-2xl font-bold text-text">
              Helix Intelligence
            </Link>
            <p className="max-w-sm text-base leading-7 text-text-muted">{c.footerTagline}</p>
          </div>

          <Column
            title={c.footerProduct}
            className="md:col-span-2"
            links={[
              [t("marketingDiscoverTitle"), "/discover"],
              [t("marketingCreativeTitle"), "/monitors"],
              [t("marketingWorkspaceTitle"), "/swipe-files"],
              [pricing.nav, "/pricing"],
              [c.footerChangelog, "/updates"],
            ]}
          />
          <Column
            title={c.footerCompany}
            className="md:col-span-2"
            links={[
              [c.footerAbout, "/#product"],
              [t("docsNavigation"), "/docs"],
              [c.footerApiReference, "/docs/api-reference/authentication"],
              [c.footerRequestAccess, "/#access"],
              [c.footerSupport, SUPPORT_MAILTO],
              [c.footerAgents, "/agents.md"],
            ]}
          />
          <Column
            title={c.footerLegalTitle}
            className="col-span-2 md:col-span-3"
            links={[
              [c.footerTerms, "/terms"],
              [c.footerPrivacy, "/privacy"],
              [c.footerSubprocessors, "/legal/subprocessors"],
              [c.footerCookies, "/cookies"],
            ]}
          />
        </div>

        <p className="mt-14 max-w-4xl text-sm leading-6 text-text-faint">
          {t("footerDisclosure")} {t("footerDraft")}{" "}
          <a href={SUPPORT_MAILTO} className="text-text-muted underline underline-offset-2 hover:text-white">{SUPPORT_EMAIL}</a>
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-border pt-6 text-sm text-text-faint">
          <span>{c.footerCopyright}</span>
          <span>{c.footerStatus}</span>
          <PoweredByCyreax />
        </div>
      </div>
    </footer>
  )
}

export default MarketingFooter
