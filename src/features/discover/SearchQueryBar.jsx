import { useRef } from "react"
import { Search, SlidersHorizontal, Bookmark } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Select } from "@/components/ui/Field"
import { KeyHint } from "@/components/ui/KeyHint"
import { formatInt } from "@/lib/format"
import { useLanguage } from "@/context/LanguageContext"

export function SearchQueryBar({
  query,
  onQueryChange,
  sort,
  onSortChange,
  onSubmit,
  onToggleFilters,
  filtersOpen,
  activeFilterCount,
  isBusy,
  canSort,
  queryLanguage = "en",
  onQueryLanguageChange,
  onOpenDrafts,
}) {
  const { t, isRtl } = useLanguage()
  // Synchronous double-submit guard: bridges the gap between the click and
  // the isBusy re-render, so two rapid clicks cannot both dispatch. The
  // timeout releases it if the submit never engages the busy state.
  const submitLockRef = useRef(false)

  function handleSubmit() {
    if (submitLockRef.current || isBusy) return
    submitLockRef.current = true
    window.setTimeout(() => {
      submitLockRef.current = false
    }, 400)
    onSubmit()
  }

  function handleKeyDown(event) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Enter") {
      event.preventDefault()
      if (query.trim()) handleSubmit()
    }
  }

  const sortOptions = [
    { value: "best_match", label: t("sortBestMatch", "Best match") },
    { value: "days_active_desc", label: t("sortDays", "Days active") },
    { value: "first_seen_desc", label: t("sortNewest", "Newest") },
    { value: "composite_desc", label: t("sortComposite", "Text rubric (0–10)") },
    { value: "hook_desc", label: t("sortHook", "Hook rubric (0–10)") },
    { value: "impressions_desc", label: t("sortImpr", "Meta reach (upper bound)") },
  ]

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2">
      <div className="relative flex h-8 min-w-0 flex-1 basis-[240px] items-center">
        <Search
          className={`pointer-events-none absolute h-3.5 w-3.5 text-text-faint ${isRtl ? "right-2.5" : "left-2.5"}`}
          aria-hidden="true"
        />
        <input
          id="tour-search-input"
          value={query}
          maxLength={300}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t("searchPlaceholder", 'Search ad copy, brand, domain — "quoted phrases" supported')}
          aria-label="Discovery query"
          className={`h-8 w-full rounded-sm border border-border bg-surface-2 pr-3 text-[13px] text-text placeholder:text-text-faint transition-colors focus:border-border-strong focus:outline-none ${isRtl ? "pr-8 pl-3" : "pl-8 pr-3"}`}
        />
      </div>

      <Button
        variant={filtersOpen ? "default" : "outline"}
        size="md"
        onClick={onToggleFilters}
        aria-expanded={filtersOpen}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        {t("filters", "Filters")}
        {activeFilterCount > 0 ? (
          <span className="tnum ml-0.5 font-mono text-[10px] text-text-muted">
            {formatInt(activeFilterCount)}
          </span>
        ) : null}
      </Button>

      <div className="w-[170px]">
        <Select
          className=""
          value={sort}
          onChange={(e) => onSortChange(e.target.value)}
          options={sortOptions}
          aria-label="Sort results"
          disabled={!canSort}
        />
      </div>

      <div className="flex h-8 items-center rounded-sm border border-border bg-surface-2 p-0.5" role="group" aria-label={t("searchLanguage", "Search language")}>
        <button
          type="button"
          onClick={() => onQueryLanguageChange?.("en")}
          className={`h-7 rounded-sm px-2 text-[11px] font-mono ${
            queryLanguage === "en" ? "bg-accent text-bg" : "text-text-muted hover:text-text"
          }`}
        >
          {t("langEnglish", "English")}
        </button>
        <button
          type="button"
          onClick={() => onQueryLanguageChange?.("ar")}
          className={`h-7 rounded-sm px-2 text-[11px] font-mono ${
            queryLanguage === "ar" ? "bg-accent text-bg" : "text-text-muted hover:text-text"
          }`}
        >
          {t("langArabic", "Arabic")}
        </button>
      </div>

      {onOpenDrafts && (
        <Button
          variant="outline"
          size="md"
          onClick={onOpenDrafts}
          title={t("searchHistoryAndSavedDrafts", "Search history and saved drafts")}
          className="flex items-center gap-1.5"
        >
          <Bookmark className="h-3.5 w-3.5 text-accent" />
          <span className="hidden sm:inline">{t("draftsHistory", "Drafts & history")}</span>
        </Button>
      )}

      <Button variant="primary" size="md" onClick={handleSubmit} disabled={isBusy || !query.trim()} className="font-bold">
        {isBusy ? t("running", "Running...") : t("runDiscovery", "Run discovery")}
        {!isBusy && query.trim() ? <KeyHint tone="on-accent">↵</KeyHint> : null}
      </Button>
    </div>
  )
}
