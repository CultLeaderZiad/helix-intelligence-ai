import { useState } from "react"
import { cn } from "@/lib/utils"
import { useLandingCopy } from "@/i18n/landing"

function Pin({ n, active, className }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "tnum absolute flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold transition-colors duration-150",
        active ? "bg-[#11291f] text-accent" : "bg-[#fbf4ea] text-[#11291f]",
        className,
      )}
    >
      {n}
    </span>
  )
}

/** The part of the example ad a note points at. Selecting the note outlines it. */
function Part({ n, active, className = "", children }) {
  return (
    <span className={cn("relative block rounded-md outline-2 outline-offset-4 transition-[outline-color] duration-150", active ? "outline-[#11291f]" : "outline-transparent", className)}>
      {children}
      <Pin n={n} active={active} className="-top-3 -end-3" />
    </span>
  )
}

/** Last month's pack beside this month's: the offer, drawn. */
function Packs() {
  return (
    <svg viewBox="0 0 240 132" className="block w-full" aria-hidden="true">
      <path d="M0 114h240" stroke="#11291f" strokeWidth="2" />
      <g stroke="#11291f" strokeWidth="2" strokeLinejoin="round">
        <path d="M42 58h46v56H42z" fill="#e9cba6" />
        <path d="M42 58l6-10h34l6 10z" fill="#d7ab79" />
        <path d="M52 76h26v18H52z" fill="#fbf4ea" />
        <path d="M122 26h78v88h-78z" fill="#2f7d5e" />
        <path d="M122 26l9-14h60l9 14z" fill="#1f5c45" />
        <path d="M137 50h48v34h-48z" fill="#fbf4ea" />
      </g>
      <path d="M161 58v18M152 67h18" stroke="#11291f" strokeWidth="3" />
    </svg>
  )
}

/** One long-running ad taken apart: what Helix reads in it, next to where it is. */
export function AdAnatomy() {
  const c = useLandingCopy()
  const [active, setActive] = useState(0)

  return (
    <figure className="grid items-center gap-x-10 gap-y-9 sm:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
      {/* The two edges behind the ad are its other versions. */}
      <div className="relative mx-auto w-full max-w-[19rem] pb-5 text-[#11291f]">
        <span aria-hidden="true" className={cn("absolute inset-x-8 bottom-0 h-16 rounded-xl transition-colors duration-150", active === 2 ? "bg-accent" : "bg-border-strong")} />
        <span aria-hidden="true" className={cn("absolute inset-x-4 bottom-2.5 h-16 rounded-xl transition-colors duration-150", active === 2 ? "bg-[#c6d8cf]" : "bg-[#8fb8a5]")} />
        <div className="relative rounded-xl bg-[#f3dfc4] p-5">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{c.anatomyBrand}</span>
            <Part n={4} active={active === 3}><span className="tnum block pe-4 font-bold">{c.timelineDays(88)}</span></Part>
          </div>
          <Part n={1} active={active === 0} className="mt-6">
            <span className="block pe-3 text-2xl font-bold leading-tight rtl:leading-[1.5]">{c.ads[0]}</span>
          </Part>
          <div className="mt-5"><Packs /></div>
          <Part n={2} active={active === 1} className="mt-5">
            <span className="flex min-h-11 items-center justify-center rounded-md bg-[#11291f] px-4 text-sm font-bold text-[#fbf4ea]">{c.anatomyCta}</span>
          </Part>
        </div>
        <Pin n={3} active={active === 2} className="bottom-0 end-2" />
      </div>

      <figcaption>
        <p className="text-sm text-text-faint">{c.anatomyExample}</p>
        <ol className="mt-3 divide-y divide-border border-y border-border">
          {c.anatomyNotes.map(([label, note], i) => (
            <li key={label}>
              <button
                type="button"
                aria-pressed={active === i}
                onClick={() => setActive(i)}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                className="grid w-full cursor-pointer grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 py-3.5 text-start"
              >
                <span aria-hidden="true" className={cn("tnum mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold transition-colors duration-150", active === i ? "bg-accent text-black" : "bg-surface-3 text-text")}>
                  {i + 1}
                </span>
                <span>
                  <span className={cn("block text-base font-bold leading-7 transition-colors duration-150", active === i ? "text-accent" : "text-text")}>{label}</span>
                  <span className="block text-pretty text-sm leading-6 text-text-muted">{note}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </figcaption>
    </figure>
  )
}

export default AdAnatomy
