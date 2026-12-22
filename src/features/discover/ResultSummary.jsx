import { useMemo } from "react"
import { formatDuration, formatInt } from "@/lib/format"
import { SORT_OPTIONS } from "@/lib/constants"
import { useLanguage } from "@/context/LanguageContext"
import { useW8Copy } from "@/i18n/w8Product"

/**
 * Result-set readout. A completed query is a research artefact, so its
 * parameters are stated in full: query, corpus size, recency, filters,
 * sort, selection. Every value comes from the result payload or from
 * page state — nothing is estimated.
 */

const ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

function Cell({ label, children }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="label-mono">{label}</span>
      <span className="tnum font-mono text-[11px] text-text">{children}</span>
    </span>
  )
}

export function ResultSummary({ query, results, sort, filterCount, hiddenUnknown = null, selectedId }) {
  const { t } = useLanguage()
  const w8 = useW8Copy()
  const sortLabel =
    SORT_OPTIONS.find((o) => o.value === sort)?.label?.toLowerCase() ?? sort

  /* Recency is computed per page — the only rows actually in memory. */
  const activeOnPage = useMemo(() => {
    const cutoff = Date.now() - ACTIVE_WINDOW_MS
    return (results?.items ?? []).filter(
      (c) => c.last_seen && new Date(c.last_seen).getTime() >= cutoff,
    ).length
  }, [results?.items])

  if (!results) return null

  return (
    <div className="flex shrink-0 flex-wrap items-baseline gap-x-5 gap-y-1 border-b border-border bg-surface px-3 py-2">
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="label-mono">{t("queryLabel", "query")}</span>
        <span className="truncate font-mono text-[11px] text-text">
          &quot;{query?.trim() || "*"}&quot;
        </span>
      </span>
      <Cell label={t("creativesLabel", "creatives")}>{formatInt(results.total)}</Cell>
      <Cell label={t("active7dLabel", "active ≤7d")}>
        {formatInt(activeOnPage)}
        <span className="text-text-faint">/page</span>
      </Cell>
      <Cell label={t("filtersLabel", "filters")}>{formatInt(filterCount)}</Cell>
      <Cell label={t("sortLabel", "sort")}>{sortLabel}</Cell>
      {hiddenUnknown ? (
        <span className="font-mono text-[11px] text-text-muted" role="note">
          {w8.hiddenUnknown(hiddenUnknown)}
        </span>
      ) : null}
      {selectedId ? (
        <span className="flex items-baseline gap-1.5">
          <span className="label-mono">selected</span>
          <span className="tnum font-mono text-[11px] text-text">{selectedId}</span>
        </span>
      ) : null}
      {results.took_ms ? (
        <span className="tnum ml-auto font-mono text-[10px] text-text-faint">
          {formatDuration(results.took_ms)}
        </span>
      ) : null}
    </div>
  )
}

export default ResultSummary
