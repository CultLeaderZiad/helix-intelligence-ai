import { Link } from "react-router-dom"
import { SUPPORT_EMAIL } from "@/lib/supportEmail"
import { PublicHeader } from "@/app/PublicHeader"
import { MarketingFooter } from "@/features/marketing/MarketingFooter"
import { SkipToContent } from "@/components/ui/SkipToContent"
import { PlanCard, formatPrice } from "@/features/plans/PlanCard"
import { PlanCardList } from "@/features/plans/PlanCardList"
import { usePlanCheckout } from "@/features/plans/usePlanCheckout"
import { pricingService } from "@/services"
import { useAuth } from "@/context/AuthContext"
import { useAsync } from "@/hooks/useAsync"
import { useLanguage } from "@/context/LanguageContext"
import { usePricingCopy } from "@/i18n/pricing"

// Kept as exports: other code and tests import them from here.
export { PlanCard, formatPrice }

export function PricingPage() {
  const c = usePricingCopy()
  const { lang } = useLanguage()
  const { data, loading, error } = useAsync(() => pricingService.getPricing(), [])
  const { user } = useAuth()
  const checkout = usePlanCheckout()

  // Only the server decides whether a trial exists (SIGNUP_TRIAL_DAYS, default 7; 0 = off).
  const trialDays = Number(data?.trial_days) > 0 ? Number(data.trial_days) : 0
  // The default trial card lists exactly what the server grants, nothing more.
  const trialFeatures = (data?.trial_features || []).map((key) => c.features[key]).filter(Boolean)
  const plans = data?.plans ?? []
  const planTrialDays = Math.max(0, ...plans.map((plan) => Number(plan.trial_days) || 0))

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <SkipToContent targetId="main-content" />
      <PublicHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        <section className="mx-auto max-w-6xl px-4 pb-20 pt-16 text-center sm:px-6">
          <p className="font-mono text-xs uppercase tracking-wider text-accent">{c.label}</p>
          <h1 className="mx-auto mt-4 max-w-2xl text-balance text-4xl font-bold tracking-tight text-white sm:text-5xl">{c.title}</h1>
          <p className="mx-auto mt-4 max-w-2xl text-pretty text-sm leading-6 text-text-muted">{loading || error ? null : c.bodyShort(planTrialDays)}</p>

          <div className="mt-12 flex flex-wrap items-stretch justify-center gap-8">
            {/* With listed plans, each plan card carries its own trial; the default card is for when there are none. */}
            {trialDays > 0 && plans.length === 0 ? (
              <PlanCard
                badge={c.trialBadge}
                status={c.trialStatus}
                statusColor="#22c55e"
                name={c.trialName(trialDays)}
                price={formatPrice(0)}
                period=""
                tagline={c.trialTagline}
                features={trialFeatures}
                cta={c.startTrial}
                to="/sign-up"
                highlight
              />
            ) : null}
            <PlanCardList plans={plans} copy={c} lang={lang} user={user} checkout={checkout} />
          </div>

          <p className="mt-8 text-xs text-text-faint" role={error || checkout.failed ? "alert" : undefined}>
            {checkout.failed ? c.checkoutFailed : loading ? c.loading : error ? c.failed : plans.length === 0 ? c.noPlans : c.footnote}
          </p>

          <div className="mx-auto mt-16 max-w-xl rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-8">
            <h2 className="text-xl font-semibold text-white">{c.questionsTitle}</h2>
            <p className="mt-2 text-sm leading-6 text-text-muted">{c.questionsBody}</p>
            <Link to={user ? "/support" : "/sign-up"} className="mt-5 inline-flex rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-black hover:brightness-110">
              {user ? c.questionsCtaIn : c.questionsCtaOut}
            </Link>
            <p className="mt-3 text-xs text-text-faint" dir="ltr">{SUPPORT_EMAIL}</p>
          </div>
        </section>
      </main>
      <MarketingFooter />
    </div>
  )
}

export default PricingPage
