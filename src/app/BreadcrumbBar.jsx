import { ChevronRight, ChevronLeft } from "lucide-react"
import { cn } from "@/lib/utils"
import { LanguageSwitcher } from "@/components/LanguageSwitcher"
import { useLanguage } from "@/context/LanguageContext"

export function BreadcrumbBar({ trail = [], meta = null, actions = null, className = "" }) {
  const { t, isRtl } = useLanguage()

  const ChevronIcon = isRtl ? ChevronLeft : ChevronRight

  return (
    <div
      className={cn(
        "sticky top-11 min-[560px]:top-0 z-20 flex h-11 shrink-0 items-center gap-3 border-b border-border bg-surface/95 backdrop-blur-md px-3 sm:px-4 shadow-xs select-none",
        className,
      )}
    >
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2">
        {trail.map((segment, i) => {
          const last = i === trail.length - 1
          const translatedSegment = t(segment.toLowerCase(), segment)
          return (
            <span key={segment} className={cn("min-w-0 items-center gap-1.5", last ? "flex" : "hidden xl:flex")}>
              {i > 0 ? (
                <ChevronIcon
                  className="hidden h-3.5 w-3.5 shrink-0 text-text-faint xl:block"
                  aria-hidden="true"
                />
              ) : null}
              <span
                aria-current={last ? "page" : undefined}
                className={cn(
                  "truncate text-[13px] font-medium",
                  last ? "text-text font-bold" : "text-text-muted",
                )}
              >
                {translatedSegment}
              </span>
            </span>
          )
        })}
      </nav>

      {meta ? (
        <>
          <span className="hidden h-3 w-px shrink-0 bg-border xl:block" aria-hidden="true" />
          <span className="label-mono hidden truncate text-text-muted xl:block">{meta}</span>
        </>
      ) : null}

      <div className="ms-auto flex shrink-0 items-center gap-2.5">
        {actions ? <div className="flex items-center gap-1.5">{actions}</div> : null}
        <LanguageSwitcher compact />
      </div>
    </div>
  )
}

export default BreadcrumbBar
