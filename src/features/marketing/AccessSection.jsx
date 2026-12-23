import { Link } from "react-router-dom"
import { useLanguage } from "@/context/LanguageContext"
import { usePublicPricing, useTrialDays } from "@/hooks/useTrialDays"
import { useLandingCopy } from "@/i18n/landing"
import { localized, usePricingCopy } from "@/i18n/pricing"
import { formatPrice } from "@/features/plans/PlanCard"
import { featureLines } from "@/features/plans/planDetails"

/** The listed plans, straight from the server, so this page can never disagree with /pricing. */
export function AccessSection() {
  const c = useLandingCopy()
  const pricing = usePricingCopy()
  const { lang } = useLanguage()
  const trialDays = useTrialDays()
  const plans = usePublicPricing()?.plans ?? []

  return (
    <section id="access" className="scroll-mt-16">
      <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 sm:py-28">
        <h2 className="text-4xl font-black leading-tight text-text sm:text-6xl rtl:leading-[1.4]">{c.plansTitle}</h2>
        <p className="mt-4 text-lg leading-8 text-text-muted">{c.plansBody}</p>

        {plans.length > 0 ? (
          <ul className="mt-12 grid border-t border-border md:auto-cols-fr md:grid-flow-col">
            {plans.map((plan) => (
              <li key={plan.id} className="border-b border-border py-8 md:border-b-0 md:border-s md:px-8 md:first:border-s-0 md:first:ps-0">
                <h3 className="text-lg font-semibold text-text"><bdi>{plan.name}</bdi></h3>
                {plan.price_monthly > 0 ? (
                  <p className="mt-2 flex items-baseline gap-2">
                    <bdi className="tnum text-5xl font-black text-text">{formatPrice(plan.price_monthly)}</bdi>
                    <span className="text-sm text-text-faint">{localized(plan.pricing?.period, lang) || c.perMonth}</span>
                  </p>
                ) : null}
                <p className="mt-3 text-base text-text-muted"><bdi>{localized(plan.pricing?.tagline, lang)}</bdi></p>
                <ul className="mt-5 space-y-2 text-base text-text-muted">
                  {featureLines(plan, lang, pricing).map((line) => <li key={line}><bdi>{line}</bdi></li>)}
                </ul>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link to="/sign-up" className="inline-flex min-h-14 items-center rounded-full bg-accent px-7 text-base font-bold text-black transition-colors duration-150 hover:bg-white">
            {trialDays > 0 ? c.startTrial(trialDays) : c.createAccount}
          </Link>
          <Link to="/pricing" className="inline-flex min-h-11 items-center text-base text-text-muted underline decoration-border-strong underline-offset-4 hover:text-text">
            {c.plansLink}
          </Link>
        </div>
      </div>
    </section>
  )
}

export default AccessSection
