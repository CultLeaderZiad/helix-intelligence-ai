import { cn } from "@/lib/utils"
import { useW8Copy } from "@/i18n/w8Product"
import { useW92Copy } from "@/i18n/w9_2Product"
import { ScoreBar } from "@/components/ui/Metric"
import { formatInt } from "@/lib/format"
import { AdImage, adStill } from "./AdImage"

/**
 * Compact list of the same ad groups the card grid shows, for scanning many
 * ads by brand, score and run length. Arrow keys move between rows; Enter
 * opens the ad.
 */
export function ResultsTable({ groups, selectedId, onSelect, footer = null }) {
  const w8 = useW8Copy()
  const w = useW92Copy()

  function handleKeyDown(event, id) {
    if (event.key === "Enter") {
      event.preventDefault()
      onSelect(id)
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      const row = event.currentTarget
      const next = event.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling
      next?.focus()
    }
  }

  const head = "px-3 py-2 text-start text-xs font-normal text-text-faint"
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[620px] border-collapse">
        <thead className="bg-surface">
          <tr className="border-b border-border-strong">
            <th scope="col" className={head}>{w.columnAd}</th>
            <th scope="col" className={cn(head, "w-[170px]")}>{w.columnBrand}</th>
            <th scope="col" className={cn(head, "w-[130px]")} title={w.textScoreHint}>{w.textScore}</th>
            <th scope="col" className={cn(head, "w-[100px]")}>{w.runLength}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(({ key, lead: c, ads }) => {
            const active = ads.some((ad) => ad.id === selectedId)
            return (
              <tr
                key={key}
                tabIndex={0}
                onClick={() => onSelect(c.id)}
                onKeyDown={(e) => handleKeyDown(e, c.id)}
                aria-selected={active}
                className={cn(
                  "cursor-pointer border-b border-border transition-colors focus:outline-none",
                  active ? "bg-surface-3" : "hover:bg-surface-2 focus-visible:bg-surface-2",
                )}
              >
                <td className="max-w-0 px-3 py-2">
                  <div className="flex items-center gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-surface-3 text-[10px] text-text-faint">
                      <AdImage src={adStill(c)} className="object-cover" fallback={<span>{c.format}</span>} />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-text" dir="auto">{c.headline || c.body || w.untitledAd}</p>
                      <p className="truncate text-[11px] text-text-faint">
                        {[c.landing_domain, ads.length > 1 ? w.versions(formatInt(ads.length)) : null].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2">
                  <span className="block truncate text-xs text-text-muted" dir="auto">{c.brand_name || w.unknownBrand}</span>
                  {c.match === "mention" ? <span className="block text-[11px] text-warning">{w8.matchMention}</span> : null}
                </td>
                <td className="px-3 py-2">
                  {c.scores?.composite == null ? <span className="text-xs text-text-faint">—</span> : <ScoreBar value={c.scores.composite} />}
                </td>
                <td className="px-3 py-2 text-xs text-text-muted">
                  {c.days_active != null ? w.days(formatInt(c.days_active)) : w8.runLengthUnknown}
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
