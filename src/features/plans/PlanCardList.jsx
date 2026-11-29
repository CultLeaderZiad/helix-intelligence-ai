import { localized } from "@/i18n/pricing"
import { PlanCard, formatPrice } from "./PlanCard"
import { featureLines } from "./planDetails"

/**
 * The listed plans as short cards, shared by the public pricing page and the in-app
 * plans page. Every value comes from the plan row: price, trial length and its
 * own feature lines (kept short on purpose; exact limits live in the plan, not on the card).
 * - Subscribe: signed in, the server-created payment page. Signed out, sign-up first, then
 *   the plan is highlighted on the access page. No trial starts this way.
 * - Free trial (only plans that have one): sign-up with the plan, which starts its trial.
 * - There is no "contact us" button: a plan that cannot be bought yet shows a disabled Subscribe.
 */
/** @param {{ plans: any[], copy: any, lang: string, user: any, checkout: any, highlightId?: string }} props */
export function PlanCardList({ plans, copy: c, lang, user, checkout, highlightId }) {
  return plans.map((plan) => {
    const p = plan.pricing || {}
    const priced = typeof plan.price_monthly === "number" && plan.price_monthly > 0
    const trialDays = Number(plan.trial_days) > 0 ? Number(plan.trial_days) : 0
    const id = encodeURIComponent(plan.id)
    const signedIn = Boolean(user)
    let to
    let onSelect
    let unavailable = false
    if (signedIn) {
      if (plan.checkout) onSelect = () => checkout.subscribe(plan.id)
      else unavailable = true
      to = "/access"
    } else {
      to = `/sign-up?plan=${id}&pay=1`
    }
    const secondary = !signedIn && trialDays ? { label: c.tryFree(trialDays), to: `/sign-up?plan=${id}` } : undefined
    return (
      <PlanCard
        key={plan.id}
        badge={localized(p.badge, lang)}
        name={plan.name}
        price={priced ? formatPrice(plan.price_monthly) : ""}
        period={priced ? localized(p.period, lang) || c.perMonth : ""}
        tagline={localized(p.tagline, lang)}
        features={featureLines(plan, lang, c)}
        cta={checkout.busyId === plan.id ? c.openingCheckout : unavailable ? c.checkoutSoon : c.subscribe}
        to={to}
        onSelect={onSelect}
        unavailable={unavailable}
        secondary={secondary}
        busy={checkout.busyId === plan.id}
        highlight={plan.id === highlightId || (!highlightId && !!p.highlight)}
      />
    )
  })
}

export default PlanCardList
