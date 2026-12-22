import { useState } from "react"
import { cn } from "@/lib/utils"
import { useW8Copy } from "@/i18n/w8Product"
import { Tag } from "@/components/ui/Tag"
import { ScoreBar } from "@/components/ui/Metric"
import {
  formatCompact,
  formatDays,
  formatInt,
  formatPercent,
  formatSpendBand,
} from "@/lib/format"

const PLATFORM_LABEL = {
  meta: "Meta",
  tiktok: "TikTok",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  reddit: "Reddit",
}

/** Small ad image. Meta's image links expire, so a failed load falls back to the format. */
function AdThumb({ ad }) {
  const src = ad.thumbnail_url || (ad.format === "image" ? ad.media_url : null)
  const [failedSrc, setFailedSrc] = useState(null)
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-surface-3">
      {src && failedSrc !== src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="label-mono text-[9px]">{ad.format || "ad"}</span>
      )}
    </span>
  )
}

/**
 * Dense result table — the default view, because scanning 20 rows beats
 * scrolling 20 cards. Row selection is keyboard-navigable and the header
 * is sticky so the column meaning never scrolls away.
 */
export function ResultsTable({ items, selectedId, onSelect, footer = null }) {
  const w8 = useW8Copy()
  function handleKeyDown(event, index) {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      const next = items[Math.min(index + 1, items.length - 1)]
      if (next) onSelect(next.id)
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      const prev = items[Math.max(index - 1, 0)]
      if (prev) onSelect(prev.id)
    }
  }

  return (
    <div className="min-w-0 flex-1 overflow-x-auto lg:overflow-auto">
      <table className="w-full min-w-[720px] border-collapse text-left">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr className="border-b border-border-strong">
            <th scope="col" className="label-mono px-3 py-2 font-normal">
              Creative
            </th>
            <th scope="col" className="label-mono w-[136px] px-2 py-2 font-normal">
              Brand
            </th>
            <th scope="col" className="label-mono w-[72px] px-2 py-2 font-normal">
              Platform
            </th>
            <th scope="col" className="label-mono w-[112px] px-2 py-2 font-normal">
              Text rubric
            </th>
            <th scope="col" className="label-mono w-[80px] px-2 py-2 text-right font-normal" title="Upper bound of the impression range Meta reports. Shown only for ads from Meta's official Ad Library API.">
              Meta reach ≤
            </th>
            <th scope="col" className="label-mono w-[52px] px-2 py-2 text-right font-normal">
              ER
            </th>
            <th scope="col" className="label-mono w-[52px] px-2 py-2 text-right font-normal">
              Spend
            </th>
            <th scope="col" className="label-mono w-[60px] px-3 py-2 text-right font-normal">
              Active
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((c, i) => {
            const active = c.id === selectedId
            return (
              <tr
                key={c.id}
                tabIndex={0}
                onClick={() => onSelect(c.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onSelect(c.id)
                  handleKeyDown(e, i)
                }}
                aria-selected={active}
                className={cn(
                  "cursor-pointer border-b border-border transition-colors focus:outline-none",
                  active
                    ? "bg-surface-3"
                    : "hover:bg-surface-2 focus-visible:bg-surface-2",
                )}
              >
                <td className="max-w-0 px-3 py-2">
                  <div className="flex items-center gap-2">
                    {active ? (
                      <span className="h-3 w-0.5 shrink-0 bg-accent" aria-hidden="true" />
                    ) : null}
                    <AdThumb ad={c} />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-text">{c.headline}</p>
                      <p className="truncate text-[11px] text-text-faint">
                        {c.landing_domain ?? "no landing page"}
                        {c.variant_count > 1
                          ? ` · ${w8.sharedCopy(formatInt(c.variant_count))}`
                          : ""}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="px-2 py-2">
                  <span className="block truncate text-xs text-text-muted">
                    {c.brand_name || "Unknown"}
                  </span>
                  {c.match === "advertiser" || c.match === "mention" ? (
                    <span className="block truncate text-[10px] text-text-faint">
                      {c.match === "advertiser" ? w8.matchAdvertiser : w8.matchMention}
                    </span>
                  ) : null}
                </td>
                <td className="px-2 py-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <Tag>{PLATFORM_LABEL[c.platform] ?? c.platform}</Tag>
                    {c.source_type === "organic_content_proxy" ? (
                      <span className="rounded bg-amber-500/10 px-1 py-0.5 font-mono text-[9px] text-amber-400 font-medium" title="Organic Post/Reel Proxy Content">
                        Organic Proxy
                      </span>
                    ) : null}
                  </div>
                </td>
                <td className="px-2 py-2">
                  {c.scores?.composite === null || c.scores?.composite === undefined ? (
                    <span className="label-mono">unscored</span>
                  ) : (
                    <ScoreBar value={c.scores.composite} />
                  )}
                </td>
                <td className="tnum px-2 py-2 text-right font-mono text-[11px] text-text-muted">
                  {c.metrics?.impressions_est === null || c.metrics?.impressions_est === undefined
                    ? "—"
                    : `≤ ${formatCompact(c.metrics.impressions_est)}`}
                </td>
                <td className="tnum px-2 py-2 text-right font-mono text-[11px] text-text-muted">
                  {c.metrics?.engagement_rate === null ||
                  c.metrics?.engagement_rate === undefined
                    ? "—"
                    : formatPercent(c.metrics.engagement_rate)}
                </td>
                <td className="tnum px-2 py-2 text-right font-mono text-[11px] text-text-muted">
                  {formatSpendBand(c.metrics?.spend_band)}
                </td>
                <td className="tnum px-3 py-2 text-right font-mono text-[11px] text-text-faint">
                  {c.days_active != null ? formatDays(c.days_active) : w8.runLengthUnknown}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {footer}
    </div>
  )
}
