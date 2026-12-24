import { useState } from "react"
import { cn } from "@/lib/utils"
import { useLandingCopy } from "@/i18n/landing"

const WINDOW = 90
const PRESETS = [0, 30, 60]

// Days ago an example ad started and, when it stopped, ended. Longest run first, as in the product.
const RUNS = [
  { start: 88, end: 0, format: "video" },
  { start: 61, end: 0, format: "image" },
  { start: 84, end: 46, format: "video" },
  { start: 34, end: 0, format: "image" },
  { start: 12, end: 0, format: "video" },
  { start: 4, end: 0, format: "image" },
]

const pct = (days) => `${(days / WINDOW) * 100}%`

/** Helix's core idea as a picture: each bar is one ad, its length is how long it ran. */
export function RunTimeline() {
  const c = useLandingCopy()
  const [min, setMin] = useState(0)

  return (
    <figure className="corner-marks border border-border bg-surface px-5 py-5 sm:px-8 sm:py-7">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <span className="text-sm text-text">
          {c.timelineTitle}
          <span className="label-mono ms-3">{c.timelineExample}</span>
        </span>
        <span role="group" aria-label={c.timelineFilter} className="flex flex-wrap items-center gap-1">
          {PRESETS.map((days) => (
            <button
              key={days}
              type="button"
              aria-pressed={min === days}
              onClick={() => setMin(days)}
              className={cn(
                "min-h-11 cursor-pointer rounded px-3 text-sm transition-colors duration-150",
                min === days ? "bg-surface-3 text-text" : "text-text-muted hover:text-text",
              )}
            >
              {days ? c.timelineAtLeast(days) : c.timelineAll}
            </button>
          ))}
        </span>
      </figcaption>

      <ol className="mt-4">
        {RUNS.map((run, i) => {
          const days = run.start - run.end
          const stopped = run.end > 0
          const off = days < min
          return (
            <li
              key={run.start}
              aria-hidden={off || undefined}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 border-t border-border py-3 transition-opacity duration-200 md:grid-cols-[16rem_7rem_minmax(0,1fr)]",
                off && "opacity-20",
              )}
            >
              <span className="min-w-0 text-sm text-text">
                {c.ads[i]} <span className="text-text-faint">{c[run.format]}</span>
              </span>
              <span className="tnum text-sm text-text-muted md:text-end">
                {c.timelineDays(days)}
                {stopped ? <span className="block text-xs text-text-faint">{c.timelineStopped}</span> : null}
              </span>
              <span className="relative col-span-2 h-4 md:col-span-1 md:h-6" aria-hidden="true">
                <span
                  className={cn(
                    "run-bar absolute inset-y-0 rounded-sm",
                    stopped ? "border-2 border-border-strong" : i === 0 ? "bg-accent" : "bg-border-strong",
                  )}
                  style={{ insetInlineStart: pct(WINDOW - run.start), width: pct(days), animationDelay: `${i * 40}ms` }}
                />
              </span>
            </li>
          )
        })}
      </ol>
      <div className="flex justify-between border-t border-border pt-2 text-xs text-text-faint md:ms-[26rem]" aria-hidden="true">
        <span>{c.timelineAgo(90)}</span>
        <span>{c.timelineAgo(60)}</span>
        <span>{c.timelineAgo(30)}</span>
        <span>{c.timelineToday}</span>
      </div>
    </figure>
  )
}

export default RunTimeline
