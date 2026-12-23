import { useLandingCopy } from "@/i18n/landing"

const MCP_TOOLS = ["search_ads", "get_board", "list_monitor_changes", "get_ad"]

/** The limits of the data, stated where a buyer can see them, and the way in for AI agents. */
export function RulesSection() {
  const c = useLandingCopy()
  return (
    <section className="on-light bg-[var(--site-paper)]">
      <div className="mx-auto max-w-7xl px-5 py-20 sm:px-8 sm:py-28">
        <h2 className="text-4xl font-black leading-tight sm:text-6xl rtl:leading-[1.4]">{c.rulesTitle}</h2>
        <dl className="mt-10 grid gap-x-12 gap-y-9 md:grid-cols-3">
          {c.rules.map(([term, meaning]) => (
            <div key={term}>
              <dt className="text-xl font-extrabold">{term}</dt>
              <dd className="mt-2 text-pretty text-base leading-7 text-text-muted">{meaning}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-16 grid gap-x-12 gap-y-6 border-t border-border-strong pt-8 md:grid-cols-3">
          <div className="md:col-span-2">
            <h3 className="text-xl font-extrabold">{c.agentsTitle}</h3>
            <p className="mt-2 max-w-xl text-pretty text-base leading-7 text-text-muted">{c.agentsBody}</p>
          </div>
          <ul dir="ltr" className="space-y-1 text-start font-mono text-sm">
            {MCP_TOOLS.map((tool) => <li key={tool}>{tool}</li>)}
          </ul>
        </div>
      </div>
    </section>
  )
}

export default RulesSection
