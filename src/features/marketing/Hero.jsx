import { Link } from "react-router-dom"
import { useTrialDays } from "@/hooks/useTrialDays"
import { useLandingCopy } from "@/i18n/landing"
import { AdAnatomy } from "./AdAnatomy"
import { RunTimeline } from "./RunTimeline"

export function Hero() {
  const c = useLandingCopy()
  const trialDays = useTrialDays()

  return (
    <>
      <section className="grid items-center gap-x-14 gap-y-14 px-5 py-12 sm:px-10 sm:py-16 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <h1 className="text-balance text-[clamp(2.25rem,4.2vw,3.5rem)] font-bold leading-[1.12] text-text rtl:leading-[1.4]">
            <span className="block">{c.heroTitle}</span>
            <span className="block text-accent">{c.heroTitleAccent}</span>
          </h1>
          <p className="mt-6 max-w-xl text-pretty text-lg leading-8 text-text-muted">{c.heroBody}</p>
          <Link
            to="/sign-up"
            className="mt-8 inline-flex min-h-14 items-center rounded-full bg-accent px-7 text-base font-bold text-black transition-colors duration-150 hover:bg-white"
          >
            {trialDays > 0 ? c.startTrial(trialDays) : c.createAccount}
          </Link>
          {/* Unknown (loading or failed) or no trial: promise nothing. */}
          {trialDays > 0 ? <p className="mt-3 text-sm text-text-faint">{c.trialNote(trialDays)}</p> : null}
        </div>
        <AdAnatomy />
      </section>
      <section className="px-5 py-12 sm:px-10 sm:py-16">
        <RunTimeline />
      </section>
    </>
  )
}

export default Hero
