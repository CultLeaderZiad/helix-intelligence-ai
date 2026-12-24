import { Link } from "react-router-dom"
import { useTrialDays } from "@/hooks/useTrialDays"
import { useLandingCopy } from "@/i18n/landing"
import { RunTimeline } from "./RunTimeline"

export function Hero() {
  const c = useLandingCopy()
  const trialDays = useTrialDays()

  return (
    <section className="px-5 py-14 sm:px-10 sm:py-20">
      <h1 className="text-[clamp(2.25rem,5vw,4rem)] font-bold leading-[1.12] text-text rtl:leading-[1.4]">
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
      <div className="mt-14">
        <RunTimeline />
      </div>
    </section>
  )
}

export default Hero
