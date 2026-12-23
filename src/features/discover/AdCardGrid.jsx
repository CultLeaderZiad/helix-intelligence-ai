import { Bookmark, Check, Image as ImageIcon, Layers, Play } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatInt, formatScore } from "@/lib/format"
import { scoreTextClass } from "@/lib/score"
import { useW8Copy } from "@/i18n/w8Product"
import { useW92Copy } from "@/i18n/w9_2Product"
import { AdImage, adStill } from "./AdImage"

const FORMAT_ICON = { video: Play, image: ImageIcon, carousel: Layers }

/**
 * Discover results as cards, one per ad concept (see groupAds). A card opens
 * the focus view; it shows only values the ad really has.
 * @param {{groups: Array<{key: string, lead: any, ads: any[]}>, selectedId: string|null, onSelect: (id: string) => void, savedIds?: Set<string>, canSave?: boolean, onToggleSave?: (ad: any) => void, footer?: import("react").ReactNode}} props
 */
export function AdCardGrid({ groups, selectedId, onSelect, savedIds = new Set(), canSave = false, onToggleSave = () => {}, footer = null }) {
  const w = useW92Copy()
  const w8 = useW8Copy()

  return (
    <div className="p-3 sm:p-4">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] gap-3 sm:gap-4">
        {groups.map(({ key, lead: ad, ads }) => {
          const Icon = FORMAT_ICON[ad.format] ?? ImageIcon
          const saved = savedIds.has(ad.id)
          const score = ad.scores?.composite
          const title = ad.headline || ad.body || w.untitledAd
          return (
            <li
              key={key}
              className={cn(
                "group relative flex flex-col overflow-hidden rounded-lg border bg-surface transition-colors focus-within:border-accent hover:border-border-strong",
                ads.some((a) => a.id === selectedId) ? "border-accent" : "border-border",
              )}
            >
              <button type="button" onClick={() => onSelect(ad.id)} className="flex flex-1 flex-col text-start focus:outline-none" aria-label={w.openAd(title)}>
                <span className="relative block aspect-[4/5] w-full overflow-hidden bg-surface-3">
                  <AdImage
                    src={adStill(ad)}
                    className="object-cover transition-transform duration-300 motion-safe:group-hover:scale-[1.03]"
                    fallback={
                      <span className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-text-faint">
                        <Icon className="h-6 w-6" aria-hidden="true" />
                        {w.noPreview}
                      </span>
                    }
                  />
                  {ad.format === "video" ? (
                    <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#000]/60 text-text">
                        <Play className="h-5 w-5 fill-current" />
                      </span>
                    </span>
                  ) : null}
                  {ads.length > 1 ? (
                    <span className="absolute bottom-2 start-2 flex items-center gap-1 rounded bg-[#000]/75 px-2 py-1 text-[11px] font-medium text-text">
                      <Layers className="h-3 w-3" aria-hidden="true" />
                      {w.versions(formatInt(ads.length))}
                    </span>
                  ) : null}
                </span>
                <span className="flex flex-1 flex-col gap-1.5 p-3">
                  <span className="truncate text-xs text-text-muted" dir="auto">{ad.brand_name || w.unknownBrand}</span>
                  <span className="line-clamp-2 text-sm font-medium leading-snug text-text" dir="auto">{title}</span>
                  {ad.match === "mention" ? <span className="text-[11px] text-warning">{w8.matchMention}</span> : null}
                  <span className="mt-auto flex items-center justify-between gap-2 pt-1.5 text-xs">
                    <span className="text-text-muted" title={w.runLength}>
                      {ad.days_active != null ? w.ranDays(formatInt(ad.days_active)) : null}
                    </span>
                    {score != null ? (
                      <span className="text-text-faint" title={w.textScoreHint}>
                        {w.textScore} <span className={cn("tnum font-mono", scoreTextClass(score))}>{formatScore(score)}</span>
                      </span>
                    ) : null}
                  </span>
                </span>
              </button>
              {canSave ? (
                <button
                  type="button"
                  onClick={() => onToggleSave(ad)}
                  aria-pressed={saved}
                  aria-label={saved ? w.unsaveAd : w.saveAd}
                  title={saved ? w.unsaveAd : w.saveAd}
                  className={cn("absolute end-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-[#000]/60 hover:bg-[#000]/80", saved ? "text-accent" : "text-text")}
                >
                  {saved ? <Check className="h-4 w-4" aria-hidden="true" /> : <Bookmark className="h-4 w-4" aria-hidden="true" />}
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
      {footer}
    </div>
  )
}

export default AdCardGrid
