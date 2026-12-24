import { Link } from "react-router-dom"
import { useTrialDays } from "@/hooks/useTrialDays"
import { useLandingCopy } from "@/i18n/landing"
import { RunTimeline } from "./RunTimeline"

export function Hero() {
  const c = useLandingCopy()
  const trialDays = useTrialDays()

  return (
    <section className="mx-auto max-w-7xl px-5 pt-12 sm:px-8 sm:pt-16">
      <h1 className="text-[clamp(2.5rem,7.4vw,6.25rem)] font-black leading-[1.08] text-text rtl:text-[clamp(2.5rem,5.8vw,5rem)] rtl:leading-[1.35]">
        <span className="block">{c.heroTitle}</span>
        <span className="block text-accent">{c.heroTitleAccent}</span>
      </h1>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-x-12 gap-y-7">
        <p className="max-w-xl text-pretty text-lg leading-8 text-text-muted">{c.heroBody}</p>
        <div>
          <Link
            to="/sign-up"
            className="inline-flex min-h-14 items-center rounded-full bg-accent px-7 text-base font-bold text-black transition-colors duration-150 hover:bg-white"
          >
            {trialDays > 0 ? c.startTrial(trialDays) : c.createAccount}
          </Link>
          {/* Unknown (loading or failed) or no trial: promise nothing. */}
          {trialDays > 0 ? <p className="mt-3 text-sm text-text-faint">{c.trialNote(trialDays)}</p> : null}
        </div>
      </div>
      {/* The billboard: the board, then its two legs standing on the next section. */}
      <div className="mt-12 lg:mx-14">
        <RunTimeline />
        <div className="flex justify-between px-[18%]" aria-hidden="true">
          <span className="on-ink h-16 w-4 sm:h-24 sm:w-6" />
          <span className="on-ink h-16 w-4 sm:h-24 sm:w-6" />
        </div>
      </div>
    </section>
  )
}

export default Hero
