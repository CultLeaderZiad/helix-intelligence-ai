import { Link } from "react-router-dom"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

/** USD shown the same way in both languages ("$29"), so prices never reorder in RTL. */
export function formatPrice(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
  }).format(value)
}

/**
 * One plan as a flat card: badge, name, price, trial note, tagline, features, call to action.
 * @param {{
 *   badge: string, status?: string, name: string, price?: string,
 *   period?: string, tagline?: string, trialNote?: string, features: string[], cta: string, to: string,
 *   onSelect?: () => void, busy?: boolean, highlight?: boolean,
 *   secondary?: { label: string, to: string }, unavailable?: boolean,
 * }} props
 */
export function PlanCard({ badge, status, name, price, period, tagline, trialNote, features, cta, to, onSelect, busy = false, highlight, secondary, unavailable = false }) {
  const ctaClass = `inline-flex min-h-12 w-full items-center justify-center rounded px-4 in-[.site]:rounded-full text-sm font-semibold transition-colors duration-150 disabled:opacity-60 ${
    highlight ? "bg-accent text-black hover:bg-white" : "border border-border-strong text-text hover:bg-surface-3"
  }`
  return (
    <article className={cn("flex w-full max-w-[380px] flex-col gap-5 rounded border bg-surface p-6 text-start sm:w-[320px]", highlight ? "border-2 border-accent" : "border-border")}>
      <div>
        <div className="flex min-h-6 flex-wrap items-center justify-between gap-2 text-sm">
          {badge ? <span className="font-semibold text-accent" dir="auto">{badge}</span> : <span />}
          {status ? <span className="text-text-muted">{status}</span> : null}
        </div>
        <h2 className="mt-2 text-xl font-bold text-text" dir="auto">{name}</h2>
        {price ? (
          <p className="mt-2 flex items-baseline gap-1.5">
            <span className="tnum text-5xl font-extrabold text-text" dir="ltr">{price}</span>
            {period ? <span className="text-sm text-text-muted">{period}</span> : null}
          </p>
        ) : null}
        {trialNote ? <p className="mt-1 text-xs font-medium text-accent" dir="auto">{trialNote}</p> : null}
        {tagline ? <p className="mt-3 text-sm text-text-muted" dir="auto">{tagline}</p> : null}
      </div>

      <ul className="flex flex-1 flex-col gap-2 text-sm text-text">
        {features.map((feature) => (
          <li key={feature} className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span dir="auto">{feature}</span>
          </li>
        ))}
      </ul>

      <div className="mt-auto flex flex-col gap-2">
        {unavailable ? (
          <button type="button" disabled className={`${ctaClass} mt-0`}>{cta}</button>
        ) : onSelect ? (
          <button type="button" onClick={onSelect} disabled={busy} aria-busy={busy} className={`${ctaClass} mt-0`}>
            {cta}
          </button>
        ) : (
          <Link to={to} className={`${ctaClass} mt-0`}>
            {cta}
          </Link>
        )}
        {secondary ? (
          <Link to={secondary.to} className="inline-flex w-full items-center justify-center min-h-12 rounded border in-[.site]:rounded-full border-border-strong px-4 text-sm font-semibold text-text transition-colors duration-150 hover:bg-surface-3">
            {secondary.label}
          </Link>
        ) : null}
      </div>
    </article>
  )
}

export default PlanCard
