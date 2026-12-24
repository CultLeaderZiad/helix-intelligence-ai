import { Link, useLocation } from "react-router-dom"
import { useAuth } from "@/context/AuthContext"
import { useLanguage } from "@/context/LanguageContext"
import { LanguageSwitcher } from "@/components/LanguageSwitcher"
import PillNav from "@/components/ui/PillNav"
import { useIsBelowLg } from "@/hooks/useMediaQuery"
import { UpdatesBanner } from "@/components/UpdatesBanner"
import { useW8Copy } from "@/i18n/w8Product"
import { usePricingCopy } from "@/i18n/pricing"

// Hash targets need the browser's own jump; the router does not scroll to them.
function NavLink({ href, ...props }) {
  return href.includes("#") ? <a href={href} {...props} /> : <Link to={href} {...props} />
}

// The component is plain JS with optional props the checker reads as required.
const PublicPillNav = /** @type {import("react").ComponentType<any>} */ (PillNav)

const NAV_COLORS = {
  "--pn-h": "54px",
  "--pn-inner": "44px",
  "--pn-tile": "var(--color-surface-2)",
  "--pn-tile-rim": "none",
  "--pn-shadow": "none",
  "--pn-pill-shadow": "none",
  "--pn-edge": "var(--color-border)",
  "--pn-rim": "transparent",
  "--pn-ring": "var(--color-accent)",
}

/** One bar for every public page: the pill nav, language, and one main action. */
export function PublicHeader() {
  const { isAuthenticated } = useAuth()
  const { t, lang, setLang } = useLanguage()
  const c = useW8Copy()
  const pricing = usePricingCopy()
  const { pathname } = useLocation()
  // Language and sign-in sit beside the bar only from lg; below it they live in the folded menu.
  const folded = useIsBelowLg()

  const product = pathname === "/" ? "#product" : "/#product"
  const items = [
    { label: t("productNav"), href: product },
    { label: pricing.nav, href: "/pricing" },
    { label: c.navDocs, href: "/docs" },
    { label: t("updatesNavigation"), href: "/updates" },
  ]
  const signIn = { label: t("signInNav"), href: "/sign-in" }
  const action = isAuthenticated
    ? { label: t("consoleNav"), href: "/discover" }
    : { label: t("marketingCreateAccount"), href: "/sign-up" }
  const menuItems = [
    ...(isAuthenticated ? [] : [signIn]),
    action,
    { label: lang === "ar" ? "English" : "العربية", onSelect: () => setLang(lang === "ar" ? "en" : "ar") },
  ]

  return (
    <>
      <UpdatesBanner />
      <header className="site sticky top-0 z-50 border-b border-border bg-bg">
        <div className="mx-auto flex h-[76px] max-w-7xl items-center gap-3 px-5 sm:px-8 lg:grid lg:grid-cols-[12.5rem_minmax(0,1fr)_12.5rem]">
          <div className="hidden items-center gap-4 lg:flex">
            <LanguageSwitcher />
            {isAuthenticated ? null : (
              <Link to={signIn.href} className="inline-flex min-h-11 items-center whitespace-nowrap text-[15px] text-text-muted hover:text-text">
                {signIn.label}
              </Link>
            )}
          </div>
          <div className="flex min-w-0 flex-1 justify-center">
            <PublicPillNav
              logo="/brand/helix-mark.svg"
              logoAlt={t("homeLink")}
              logoHref="/"
              items={items}
              menuItems={menuItems}
              activeHref={pathname === "/" ? product : pathname}
              linkComponent={NavLink}
              collapse={folded ? "always" : "auto"}
              size="lg"
              surface="solid"
              itemStyle="pill"
              hoverEffect="fill"
              indicator="dot"
              barColor="#173429"
              textColor="#eef5f1"
              highlightColor="#d7ff4f"
              highlightTextColor="#06251c"
              ariaLabel={t("primaryNavigation")}
              openLabel={t("openMenu")}
              closeLabel={t("closeMenu")}
              style={NAV_COLORS}
            />
          </div>
          <Link to={action.href} className="hidden h-[54px] items-center rounded-full bg-accent px-6 text-[15px] font-semibold text-black transition-colors duration-150 hover:bg-white sm:inline-flex lg:justify-self-end">
            {action.label}
          </Link>
        </div>
      </header>
    </>
  )
}

export default PublicHeader
