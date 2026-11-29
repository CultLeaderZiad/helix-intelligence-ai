import { useLanguage } from "@/context/LanguageContext"

export const CYREAX_URL = "https://www.cyreax.com"

const COPY = { en: "Powered by", ar: "بدعم من" }

/**
 * "Powered by Cyreax" with the animated logo. The whole mark is one link to cyreax.com.
 * The motion (a slow blue glow and a light sweep) stops for people who ask for reduced motion.
 */
export function PoweredByCyreax() {
  const { lang } = useLanguage()
  return (
    <div className="powered-by flex items-center gap-3">
      <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-text-faint">{COPY[lang === "ar" ? "ar" : "en"]}</span>
      <a
        href={CYREAX_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Cyreax (cyreax.com)"
        className="powered-by__logo relative block h-9 w-[92px] overflow-hidden rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60"
      >
        <img src="/brand/cyreax-logo.webp" alt="Cyreax" width="92" height="36" loading="lazy" className="h-full w-full object-contain" />
        <span aria-hidden="true" className="powered-by__sweep" />
      </a>
    </div>
  )
}

export default PoweredByCyreax
