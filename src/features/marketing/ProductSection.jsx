import { Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { useLandingCopy } from "@/i18n/landing"

/**
 * One job as a block of colour. The four blocks get shorter like the bars on the billboard.
 * @param {{ title: string, body: string, className: string, children: import("react").ReactNode }} props
 */
function Job({ title, body, className, children }) {
  return (
    <li className={cn("px-5 py-12 sm:px-8 sm:py-16", className)}>
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-2 xl:ps-[max(0px,calc((100vw-80rem)/2))]">
        <div>
        <h2 className="text-6xl font-black leading-none sm:text-8xl rtl:leading-[1.3]">{title}</h2>
        <p className="mt-5 max-w-md text-pretty text-base leading-7 text-text-muted">{body}</p>
        </div>
        <div className="min-w-0 self-center">{children}</div>
      </div>
    </li>
  )
}

/** What Helix does, job by job. Each picture shows a real behaviour with made-up ad text. */
export function ProductSection() {
  const c = useLandingCopy()

  return (
    <section id="product" className="on-light scroll-mt-16 bg-[var(--site-paper)]">
      <ol>
        <Job title={c.findTitle} body={c.findBody} className="on-ink text-white">
          <div className="flex min-h-14 items-center gap-3 rounded border border-accent bg-bg px-4 text-lg text-text">
            <Search className="h-5 w-5 shrink-0 text-text-faint" aria-hidden="true" />
            <bdi lang="ar">{c.findQuery}</bdi>
          </div>
          <p className="mt-3 text-sm text-text-faint">
            {c.findAlso} <bdi lang="en" className="ms-1 text-text">{c.findAlsoValue}</bdi>
          </p>
        </Job>

        <Job title={c.watchTitle} body={c.watchBody} className="bg-[var(--site-coral)] md:w-[90%]">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-4 text-base">
            <dt className="font-bold">{c.watchNew}</dt>
            <dd className="text-text">{c.watchNewLine}</dd>
            <dt className="font-bold">{c.watchStopped}</dt>
            <dd className="text-text">{c.watchStoppedLine}</dd>
            <dt className="font-bold">{c.watchRewritten}</dt>
            <dd className="text-text">
              <del className="block text-text-faint">{c.watchBefore}</del>
              <ins className="mt-1 block no-underline">{c.watchAfter}</ins>
            </dd>
          </dl>
        </Job>

        <Job title={c.keepTitle} body={c.keepBody} className="bg-white md:w-[80%]">
          <p className="text-lg text-text">{c.keepBoard}</p>
          <p className="mt-4 text-sm text-text-faint">{c.keepExpiry}</p>
          <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-base text-text">
            {c.keepExpiryOptions.map((option) => <li key={option}>{option}</li>)}
          </ul>
        </Job>

        <Job title={c.askTitle} body={c.askBody} className="bg-accent md:w-[70%]">
          <blockquote className="border-s-2 border-text ps-5 text-xl leading-8 text-text">{c.askQuestion}</blockquote>
          <p className="mt-5 text-sm text-text-faint">{c.askSources}</p>
          <ol className="mt-2 list-inside list-decimal space-y-1 text-base text-text-muted">
            <li>{c.askSourceAd}</li>
            <li>{c.askSourcePost}</li>
          </ol>
        </Job>

      </ol>
    </section>
  )
}

export default ProductSection
