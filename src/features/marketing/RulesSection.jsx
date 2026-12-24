import { useLandingCopy } from "@/i18n/landing"

const MCP_TOOLS = ["search_ads", "get_board", "list_monitor_changes", "get_ad"]

/** The limits of the data, stated where a buyer can see them, and the way in for AI agents. */
export function RulesSection() {
  const c = useLandingCopy()
  return (
    <section aria-labelledby="rules-title">
      <div className="px-5 py-16 sm:px-10 sm:py-20">
        <h2 id="rules-title" className="text-3xl font-bold leading-tight sm:text-4xl rtl:leading-[1.5]">{c.rulesTitle}</h2>
        <dl className="mt-10 grid gap-x-12 gap-y-9 md:grid-cols-3">
          {c.rules.map(([term, meaning]) => (
            <div key={term}>
              <dt className="text-lg font-semibold">{term}</dt>
              <dd className="mt-2 text-pretty text-base leading-7 text-text-muted">{meaning}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-16 grid gap-x-12 gap-y-6 border-t border-border pt-10 md:grid-cols-3">
          <div className="md:col-span-2">
            <h3 className="text-lg font-semibold">{c.agentsTitle}</h3>
            <p className="mt-2 max-w-xl text-pretty text-base leading-7 text-text-muted">{c.agentsBody}</p>
          </div>
          <ul dir="ltr" className="space-y-1 border border-border bg-surface p-4 text-start font-mono text-sm text-text-muted">
            {MCP_TOOLS.map((tool) => <li key={tool}>{tool}</li>)}
          </ul>
        </div>
      </div>
    </section>
  )
}

export default RulesSection
