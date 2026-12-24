import { Search } from "lucide-react"
import { useLandingCopy } from "@/i18n/landing"

/**
 * One job: a small readout from the product, then what it does.
 * @param {{ title: string, body: string, children: import("react").ReactNode }} props
 */
function Job({ title, body, children }) {
  return (
    <li className="flex flex-col bg-bg px-5 py-10 sm:px-10 sm:py-12">
      <div className="flex min-h-52 flex-col justify-center border border-border bg-surface p-5 sm:p-7">{children}</div>
      <h2 className="mt-7 text-2xl font-bold leading-tight text-text rtl:leading-[1.5]">{title}</h2>
      <p className="mt-2 max-w-lg text-pretty text-base leading-7 text-text-muted">{body}</p>
    </li>
  )
}

/** What Helix does, job by job. Each readout shows a real behaviour with made-up ad text. */
export function ProductSection() {
  const c = useLandingCopy()

  return (
    <section id="product" className="scroll-mt-[76px]">
      {/* The 1px gaps show the border colour, so the four cells share hairlines. */}
      <ol className="grid gap-px bg-border md:grid-cols-2">
        <Job title={c.findTitle} body={c.findBody}>
          <div className="flex min-h-12 items-center gap-3 border border-border-strong bg-bg px-4 text-base text-text">
            <Search className="h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
            <bdi lang="ar">{c.findQuery}</bdi>
          </div>
          <p className="mt-4 text-sm text-text-faint">
            {c.findAlso} <bdi lang="en" className="ms-1 font-mono text-text">{c.findAlsoValue}</bdi>
          </p>
        </Job>

        <Job title={c.watchTitle} body={c.watchBody}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 text-sm leading-6">
            <dt className="text-text-faint">{c.watchNew}</dt>
            <dd className="text-text">{c.watchNewLine}</dd>
            <dt className="text-text-faint">{c.watchStopped}</dt>
            <dd className="text-text">{c.watchStoppedLine}</dd>
            <dt className="text-text-faint">{c.watchRewritten}</dt>
            <dd className="text-text">
              <del className="block text-text-faint">{c.watchBefore}</del>
              <ins className="block no-underline">{c.watchAfter}</ins>
            </dd>
          </dl>
        </Job>

        <Job title={c.keepTitle} body={c.keepBody}>
          <p className="text-base font-medium text-text">{c.keepBoard}</p>
          <p className="mt-5 text-sm text-text-faint">{c.keepExpiry}</p>
          <ul className="mt-2 flex flex-wrap gap-2 text-sm text-text">
            {c.keepExpiryOptions.map((option) => <li key={option} className="border border-border px-3 py-1.5">{option}</li>)}
          </ul>
        </Job>

        <Job title={c.askTitle} body={c.askBody}>
          <p className="text-pretty text-base font-medium leading-7 text-text">{c.askQuestion}</p>
          <p className="mt-5 text-sm text-text-faint">{c.askSources}</p>
          <ol className="mt-1 list-inside list-decimal space-y-1 text-sm leading-6 text-text-muted">
            <li>{c.askSourceAd}</li>
            <li>{c.askSourcePost}</li>
          </ol>
        </Job>
      </ol>
    </section>
  )
}

export default ProductSection
