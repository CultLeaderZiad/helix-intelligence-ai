import { useEffect, useMemo, useRef, useState } from "react"
import { Radar, SearchX, Clock, RotateCcw, MessageSquarePlus, LayoutGrid, List } from "lucide-react"
import { BreadcrumbBar } from "@/app/BreadcrumbBar"
import { useTelemetry } from "@/app/TelemetryContext"
import { SearchQueryBar } from "@/features/discover/SearchQueryBar"
import { FilterRail, countActiveFilters, searchFiltersDiffer } from "@/features/discover/FilterRail"
import { JobProgress } from "@/features/discover/JobProgress"
import { ResultSummary } from "@/features/discover/ResultSummary"
import { ResultsTable } from "@/features/discover/ResultsTable"
import { AdCardGrid } from "@/features/discover/AdCardGrid"
import { AdFocusView } from "@/features/discover/AdFocusView"
import { groupAds, groupIndexOf } from "@/features/discover/groupAds"
import { useSavedAds } from "@/features/discover/useSavedAds"
import { Button } from "@/components/ui/Button"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { AlsoSearched, PagePicker } from "@/features/discover/PagePicker"
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/States"
import { PHASE, isServiceRestart, useDiscoverySearch } from "@/hooks/useDiscoverySearch"
import { useIsBelowLg } from "@/hooks/useMediaQuery"
import { useAuth } from "@/context/AuthContext"
import { formatDuration, formatInt } from "@/lib/format"
import { OnboardingTour } from "@/app/OnboardingTour"
import { OnboardingWizardModal } from "@/components/OnboardingWizardModal"
import { SupportFeedbackModal } from "@/components/SupportFeedbackModal"
import { EntityDossierCard } from "@/features/discover/EntityDossierCard"
import { SavedDraftsModal } from "@/components/SavedDraftsModal"
import { CompanyCheckPanel } from "@/features/discover/CompanyCheckPanel"
import w5Discover from "@/i18n/w5Discover"
import { useW8Copy } from "@/i18n/w8Product"
import { useW9Copy } from "@/i18n/w9Product"
import { ArchiveSearch } from "@/features/archive/ArchiveSearch"
import { StoredResultsPrompt } from "@/features/archive/StoredResultsPrompt"
import { useRecordUsage } from "@/hooks/useRecordUsage"
import { discoverService } from "@/services"
import { useW92Copy } from "@/i18n/w9_2Product"
import { LoadedResultsFilters } from "@/features/discover/LoadedResultsFilters"
import { EMPTY_LOADED_FILTERS, applyLoadedFilters } from "@/features/discover/loadedFilters"
import { MonitorBrandButton } from "@/features/discover/MonitorBrandButton"
import { ShortcutHelp, useResultShortcuts } from "@/features/discover/resultShortcuts"

/* Search-time filters (country, status, format, dates, platform, language)
   are sent with the search; run length and the text-rubric minimum
   filter the stored results. Platform, format and spend-band controls were
   removed: every provider is Meta-only and none of them was ever applied. */
const EMPTY_FILTERS = {
  country: "ALL",
  min_score: 0,
  min_days_active: 0,
}

/**
 * ============================================================
 * DISCOVER — the only page wired to a live loop
 * ============================================================
 * This page is the composition root for the discovery flow. It owns the
 * *query intent* (text, staged filters, sort, selection) and delegates
 * every async concern to `useDiscoverySearch`, which is the sole route to
 * the service layer. No child here touches a service or a fixture.
 *
 * Filters are staged, not live: editing the rail does not fire a job, so
 * a half-built filter set can never trigger a scrape. `dirty` tells the
 * rail to say so out loud.
 * ============================================================
 */
import { useSearchContext } from "@/context/SearchContext"
import { useLanguage } from "@/context/LanguageContext"

import { Link, useSearchParams } from "react-router-dom"

/* D1: stored searches younger than this are offered before a paid run. */
const STORED_MAX_AGE_DAYS = 7

export function DiscoverPage() {
  const [searchParams] = useSearchParams()
  const { latestSearch, saveCompletedSearch, selectActiveCreative, openSearchSession } = useSearchContext()
  const persistCompletedSearch = /** @type {(search: Record<string, unknown>) => void} */ (saveCompletedSearch)
  const setActiveCreative = /** @type {(creative: object) => void} */ (selectActiveCreative)
  const { t, lang } = useLanguage()
  const copy = w5Discover[lang] ?? w5Discover.en
  const w8 = useW8Copy()
  const w9 = useW9Copy()
  const w92 = useW92Copy()
  /* W9-2: in-memory filters on loaded results (0 records), shortcut help, toast. */
  const [loadedFilters, setLoadedFilters] = useState(EMPTY_LOADED_FILTERS)
  const [helpOpen, setHelpOpen] = useState(false)
  const [shortcutToast, setShortcutToast] = useState(null)
  const sentinelRef = useRef(null)
  const { usage: recordUsage, refresh: refreshRecordUsage } = useRecordUsage()
  /* D1: a recent stored search for this query, offered before a paid run. */
  const [storedOffer, setStoredOffer] = useState(null)
  const [query, setQuery] = useState(() => searchParams.get("q") || latestSearch?.query || "")
  const queryRef = useRef(query)
  queryRef.current = query
  const [queryLanguage, setQueryLanguage] = useState(() => {
    try {
      return localStorage.getItem("helix_search_lang") === "ar" ? "ar" : "en"
    } catch {
      return "en"
    }
  })
  const [sort, setSort] = useState("best_match")
  const [appliedFilters, setAppliedFilters] = useState(EMPTY_FILTERS)
  const [draftFilters, setDraftFilters] = useState(EMPTY_FILTERS)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [resultsView, setResultsView] = useState(() => {
    try {
      return localStorage.getItem("helix_results_view") === "list" ? "list" : "cards"
    } catch {
      return "cards"
    }
  })
  const [showOnboardingModal, setShowOnboardingModal] = useState(false)
  const [tourEnabled, setTourEnabled] = useState(false)
  const [onboardingSaveError, setOnboardingSaveError] = useState(false)
  const [showSupportModal, setShowSupportModal] = useState(false)
  const [showDraftsModal, setShowDraftsModal] = useState(false)

  const isBelowLg = useIsBelowLg()
  const { report } = useTelemetry()
  const { user, completeOnboarding } = useAuth()
  const {
    phase,
    job,
    results,
    error,
    cancelError,
    submit,
    clearResults,
    refine,
    loadMore,
    loadingMore,
    loadMoreError,
    cancel,
    retry,
    isBusy,
    isCancelling,
    lastParams,
  } =
    useDiscoverySearch()

  /* Back on the page while a search is still running: show what it is for. */
  const resumedQuery = lastParams?.query
  useEffect(() => {
    if (resumedQuery && !searchParams.get("q")) setQuery((current) => (isBusy ? resumedQuery : current))
  }, [resumedQuery])

  useEffect(() => {
    try {
      localStorage.setItem("helix_search_lang", queryLanguage)
    } catch {
      /* ignore */
    }
  }, [queryLanguage])

  /* Search-time filters need a re-run to apply. */
  const dirty = searchFiltersDiffer(draftFilters, appliedFilters)

  const activeFilterCount = useMemo(() => countActiveFilters(draftFilters), [draftFilters])

  /* Sync completed search results with SearchContext across tabs */
  useEffect(() => {
    if (phase === PHASE.READY && results && lastParams?.query) {
      persistCompletedSearch({
        query: lastParams.query,
        jobId: job?.job_id,
        total: results.total,
        items: results.items,
        tookMs: results.took_ms,
      })
    }
  }, [phase, results, lastParams?.query, job?.job_id, persistCompletedSearch])

  /* Sync active creative */
  useEffect(() => {
    if (selectedId && results?.items) {
      const active = results.items.find((i) => i.id === selectedId)
      if (active) setActiveCreative(active)
    }
  }, [selectedId, results?.items, selectActiveCreative])

  /* Publish measured values into the shell's instrument strip. */
  useEffect(() => {
    if (phase === PHASE.SUBMITTING || phase === PHASE.RUNNING) {
      report({
        state: "running",
        lastJobId: job?.job_id ?? null,
        records: job?.records_found ?? null,
      })
    } else if (phase === PHASE.READY && results) {
      report({
        state: "ready",
        records: results.total,
        tookMs: results.took_ms ?? null,
        countRequest: true,
      })
    } else if (phase === PHASE.ERROR) {
      report({ state: "error" })
    }
  }, [phase, job?.job_id, job?.records_found, results, report])

  useEffect(() => {
    if (user && user.has_completed_onboarding === false) {
      setShowOnboardingModal(true)
      setTourEnabled(false)
    }
  }, [user])

  const handleCloseOnboarding = (searchBrand) => {
    setShowOnboardingModal(false)
    if (searchBrand) {
      setQuery(searchBrand)
      submit({
        query: searchBrand,
        filters: appliedFilters,
        sort,
        query_language: queryLanguage,
      })
    }
    // Start the tour guide right after questionnaire finishes
    setTimeout(() => {
      setTourEnabled(true)
    }, 200)
  }

  async function finishOnboarding() {
    setTourEnabled(false)
    try {
      await completeOnboarding()
      setOnboardingSaveError(false)
    } catch {
      setOnboardingSaveError(true)
    }
  }

  function handleDismissOnboarding() {
    setShowOnboardingModal(false)
    void finishOnboarding()
  }

  function runFresh() {
    setStoredOffer(null)
    setSelectedId(null)
    setLoadedFilters(EMPTY_LOADED_FILTERS)
    setAppliedFilters(draftFilters)
    submit({ query: query.trim(), filters: draftFilters, sort, query_language: queryLanguage })
    // The meter moves once the job reserves its records.
    setTimeout(refreshRecordUsage, 5000)
  }

  async function runDiscovery() {
    if (!query.trim()) return
    // Stored results ignore search-time filters, so only offer them for an
    // unfiltered search. 404 (nothing recent) or any error: run as before.
    if (countActiveFilters(draftFilters) === 0) {
      const asked = query.trim()
      try {
        const stored = await discoverService.getStoredResults(asked, { maxAgeDays: STORED_MAX_AGE_DAYS })
        // The query may have been edited while the lookup ran: never offer
        // (or open) results for a different query.
        if (queryRef.current.trim() !== asked) return
        if (stored?.job_id && (stored.total ?? 0) > 0) {
          setStoredOffer({ ...stored, query: asked })
          return
        }
      } catch {
        /* no stored search: fall through */
      }
    }
    runFresh()
  }

  async function viewStored() {
    const stored = storedOffer
    if (!stored || stored.query !== query.trim()) {
      setStoredOffer(null)
      return
    }
    setStoredOffer(null)
    setSelectedId(null)
    const opened = await openSearchSession({
      query: stored.query,
      job_id: stored.job_id,
      status: "succeeded",
      items: stored.items,
      total: stored.total,
    }).catch(() => false)
    // A failed free read must never turn into a paid search: show the error
    // and let the user choose "Run fresh search" themselves.
    if (opened) clearResults()
    else setStoredOffer({ ...stored, openFailed: true })
  }

  function handleSortChange(next) {
    setSort(next)
    if (phase === PHASE.READY) refine({ page: 1, sort: next })
  }

  /* Run length and rubric minimum apply instantly to stored results. */
  function handleFiltersChange(next) {
    setDraftFilters(next)
    const viewChanged =
      (next.min_days_active ?? 0) !== (appliedFilters.min_days_active ?? 0) ||
      (next.min_score ?? 0) !== (appliedFilters.min_score ?? 0)
    if (!viewChanged) return
    setAppliedFilters((prev) => ({ ...prev, min_days_active: next.min_days_active ?? 0, min_score: next.min_score ?? 0 }))
    if (phase === PHASE.READY) {
      setSelectedId(null)
      refine({ page: 1, view: { min_days: next.min_days_active ?? 0, min_score: next.min_score ?? 0 } })
    }
  }

  function clearFilters() {
    handleFiltersChange(EMPTY_FILTERS)
  }

  const displayResults = results || (phase === PHASE.IDLE && latestSearch?.items?.length ? {
    total: latestSearch.total || latestSearch.items.length,
    items: latestSearch.items,
    took_ms: latestSearch.tookMs || 0,
    page: 1,
  } : null)
  const elapsedMs = results?.took_ms || job?.elapsed_ms || null
  const displayJob = job || (phase === PHASE.IDLE && latestSearch?.entity_profile ? {
    job_id: latestSearch.jobId,
    entity_profile: latestSearch.entity_profile,
    stage_label: "Saved Search Session",
    stage: "complete",
    records_found: latestSearch.total || latestSearch.items?.length || 0,
  } : job)

  /* What the shown job or results were searched for. The box above may already hold the next query. */
  const shownQuery = (job || results || isBusy ? lastParams?.query : latestSearch?.query) || query

  const items = displayResults?.items ?? []
  /* Zero-result honesty: the results endpoint never applies the filter
     rail, so an empty set almost always means the scrape itself found
     nothing — the backend's zero_results stage_label says exactly why. */
  const scrapedNothing =
    phase === PHASE.READY && items.length === 0 && (job?.records_found ?? 0) === 0
  const filtersWereApplied = countActiveFilters(appliedFilters) > 0
  const showProgress = Boolean(job) && phase !== PHASE.READY && phase !== PHASE.IDLE

  /* W9-2 (D3): filter only what is loaded; never a new query. */
  const shownItems = useMemo(() => applyLoadedFilters(items, loadedFilters), [items, loadedFilters])
  /* One card per ad concept; its repeats are versions inside it. */
  const groups = useMemo(() => groupAds(shownItems), [shownItems])
  const groupIndex = groupIndexOf(groups, selectedId)
  const openGroup = groupIndex >= 0 ? groups[groupIndex] : null
  const openAd = openGroup?.ads.find((ad) => ad.id === selectedId) ?? null
  /* What j/k/s/o act on: one ad per group, the open version for the open group. */
  const shortcutItems = useMemo(() => groups.map((g) => g.ads.find((ad) => ad.id === selectedId) ?? g.lead), [groups, selectedId])
  const canLoadMore = phase === PHASE.READY && Boolean(displayResults?.has_more)
  /* One brand across the loaded results: offer "Monitor this brand" in the header. */
  const singleBrand = useMemo(() => {
    const names = new Set(items.map((i) => i.brand_name).filter(Boolean))
    const pages = new Set(items.map((i) => i.page_id).filter(Boolean))
    if (names.size !== 1 && pages.size !== 1) return null
    return { brandName: names.size === 1 ? [...names][0] : null, pageId: pages.size === 1 ? [...pages][0] : null }
  }, [items])

  /* W9-2 (D9): infinite scroll reads the next stored page (0 records). */
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !canLoadMore || loadingMore || loadMoreError || typeof IntersectionObserver === "undefined") return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore()
    }, { rootMargin: "200px" })
    observer.observe(node)
    return () => observer.disconnect()
  }, [canLoadMore, loadingMore, loadMoreError, loadMore, shownItems.length])

  /* Reaching the last loaded ad in the focus view reads the next stored page. */
  const atLastGroup = groupIndex >= 0 && groupIndex === groups.length - 1
  useEffect(() => {
    if (atLastGroup && canLoadMore && !loadingMore && !loadMoreError) void loadMore()
  }, [atLastGroup, canLoadMore, loadingMore, loadMoreError, loadMore])

  const canSave = user?.feature_flags?.swipe_files === true
  const { savedIds, savingId, failedId, toggleSave } = useSavedAds({ enabled: canSave && items.length > 0 })

  function changeResultsView(next) {
    setResultsView(next)
    try {
      localStorage.setItem("helix_results_view", next)
    } catch {
      /* ignore */
    }
  }

  async function handleToggleSave(ad) {
    const outcome = await toggleSave(ad)
    if (outcome) flash({ saved: w92.savedToast, removed: w92.unsavedToast, failed: w92.saveFailed }[outcome])
  }

  function flash(message) {
    setShortcutToast(message)
    setTimeout(() => setShortcutToast(null), 2500)
  }

  useResultShortcuts({
    enabled: shownItems.length > 0 && !showOnboardingModal && !showDraftsModal && !showSupportModal,
    items: shortcutItems,
    selectedId,
    onSelect: setSelectedId,
    onSave: (item) => {
      if (canSave) void handleToggleSave(item)
    },
    onOpen: (item) => {
      if (item.permalink) window.open(item.permalink, "_blank", "noopener,noreferrer")
    },
    onToggleHelp: () => setHelpOpen((v) => !v),
  })

  const sentinel = canLoadMore ? <div ref={sentinelRef} aria-hidden="true" className="h-1" data-testid="results-sentinel" /> : null

  return (
    <div className="flex flex-col lg:min-h-0 lg:flex-1">
      <OnboardingTour 
        user={user} 
        enabled={tourEnabled} 
        onComplete={finishOnboarding}
      />
      {onboardingSaveError && <div role="alert" className="flex items-center gap-3 border-b border-border bg-surface p-3 text-sm"><span>{t("onboardingSaveFailed")}</span><Button onClick={finishOnboarding}>{t("retry")}</Button></div>}
      <BreadcrumbBar
        className=""
        trail={[copy.discovery, copy.liveSearch, shownQuery ? `"${shownQuery}"` : null].filter(Boolean)}
        meta={
          phase === PHASE.READY && results
            ? `${formatInt(results?.total ?? 0)} records${elapsedMs ? ` · ${formatDuration(elapsedMs)}` : ""}`
            : displayResults && phase === PHASE.IDLE
            ? `${formatInt(displayResults.total)} records (saved)`
            : null
        }
        actions={
              <Button
            size="xs"
            variant="ghost"
            onClick={() => setShowSupportModal(true)}
            className="flex items-center gap-1 text-xs text-text-muted hover:text-text"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-teal-400" />
            {t("reportIssue", copy.reportIssue)}
          </Button>
        }
      />

      <SearchQueryBar
        query={query}
        onQueryChange={setQuery}
        sort={sort}
        onSortChange={handleSortChange}
        onSubmit={runDiscovery}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
        filtersOpen={filtersOpen}
        activeFilterCount={activeFilterCount}
        isBusy={isBusy}
        canSort={phase === PHASE.READY || phase === PHASE.IDLE}
        queryLanguage={queryLanguage}
        onQueryLanguageChange={setQueryLanguage}
        onOpenDrafts={() => setShowDraftsModal(true)}
      />
      {recordUsage ? (
        <p className={`px-4 py-1 text-xs ${recordUsage.warning ? "text-warning" : "text-text-faint"}`} data-testid="search-record-estimate">
          {w9.searchEstimate(recordUsage.estimates?.discover_search, recordUsage.remaining)}
        </p>
      ) : null}
      <StoredResultsPrompt
        stored={storedOffer && storedOffer.query === query.trim() ? storedOffer : null}
        estimate={recordUsage?.estimates?.discover_search}
        onView={viewStored}
        onFresh={runFresh}
        onCancel={() => setStoredOffer(null)}
      />
      <ArchiveSearch defaultOpen={false} />

      {showProgress ? (
        <JobProgress
          job={job}
          query={shownQuery}
          onCancel={cancel}
          onRetry={retry}
          cancelError={cancelError}
          isCancelling={isCancelling}
          showRetry={phase === PHASE.TIMED_OUT}
        />
      ) : (
        <div id="tour-job-progress" className="w-full h-0" />
      )}

      {(phase === PHASE.READY || (phase === PHASE.IDLE && displayResults)) && displayResults ? (
        <ResultSummary
          query={shownQuery}
          results={displayResults}
          sort={sort}
          filterCount={activeFilterCount}
          hiddenUnknown={displayResults?.hidden_unknown_run_length ?? null}
        />
      ) : null}

      {(phase === PHASE.READY || (phase === PHASE.IDLE && displayResults)) && displayResults ? (
        <CompanyCheckPanel
          query={shownQuery}
          adCount={Number.isFinite(displayResults?.total) ? displayResults.total : (items?.length ?? null)}
        />
      ) : null}

      {phase === PHASE.READY ? (
        <AlsoSearched text={job?.also_searched} />
      ) : null}
      {phase === PHASE.READY ? (
        <PagePicker
          pages={job?.page_candidates}
          disabled={isBusy}
          onPick={(page) => {
            setQuery(page.page_id)
            setAppliedFilters(draftFilters)
            submit({ query: page.page_id, filters: draftFilters, sort, query_language: queryLanguage })
          }}
        />
      ) : null}

      <div className="flex lg:min-h-0 lg:flex-1">
        {/* Below lg the rail is an overlay so the table keeps full width. */}
        {filtersOpen && !isBelowLg ? (
          <FilterRail
            filters={draftFilters}
            onChange={handleFiltersChange}
            onClear={clearFilters}
            dirty={dirty}
          />
        ) : null}

        {filtersOpen && isBelowLg ? (
          <div className="fixed inset-0 z-40 flex">
            <button
              type="button"
              className="absolute inset-0 bg-[#000]/70"
              onClick={() => setFiltersOpen(false)}
              aria-label="Close filters"
            />
            <div className="relative ml-auto flex h-full">
              <FilterRail
                filters={draftFilters}
                onChange={handleFiltersChange}
                onClear={clearFilters}
                dirty={dirty}
              />
            </div>
          </div>
        ) : null}

          <section
            id="tour-results-area"
            className="flex min-w-0 flex-1 flex-col overflow-x-hidden lg:overflow-y-auto"
            aria-label={t("discoveryResults")}
          >
            {phase === PHASE.IDLE && items.length === 0 && !displayJob?.entity_profile && latestSearch?.query ? (
              <EmptyState
                icon={SearchX}
                size="lg"
                status={w8.discoverLastEmptyStatus}
                title={w8.discoverLastEmptyTitle(latestSearch.query)}
                description={w8.discoverLastEmptyBody}
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const again = query.trim() || latestSearch.query
                      setQuery(again)
                      setAppliedFilters(draftFilters)
                      submit({ query: again, filters: draftFilters, sort, query_language: queryLanguage })
                    }}
                  >
                    {w8.discoverLastEmptyCta}
                  </Button>
                }
              />
            ) : null}

            {phase === PHASE.IDLE && items.length === 0 && !displayJob?.entity_profile && !latestSearch?.query ? (
              <EmptyState
                icon={Radar}
                size="lg"
                status={w8.discoverEmptyStatus}
                title={w8.discoverEmptyTitle}
                description={w8.discoverEmptyBody}
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => (query.trim() ? runDiscovery() : document.getElementById("tour-search-input")?.focus())}
                    className="">
                    {w8.discoverEmptyCta}
                  </Button>
                }
               className=""/>
            ) : null}

            {phase === PHASE.IDLE && items.length === 0 && displayJob?.entity_profile ? (
              <div className="flex flex-1 flex-col overflow-y-auto">
                <EntityDossierCard profile={displayJob.entity_profile} query={shownQuery} isZeroResults={true} />
              </div>
            ) : null}

            {phase === PHASE.SUBMITTING ||
            phase === PHASE.RUNNING ||
            phase === PHASE.FETCHING_RESULTS ? (
              <SkeletonRows rows={10}  className=""/>
            ) : null}

            {phase === PHASE.ERROR && isServiceRestart(error) ? (
              <EmptyState
                icon={RotateCcw}
                status="interrupted"
                title={copy.serviceRestarted}
                description={copy.serviceRestartedDescription}
                action={
                  <Button size="sm" variant="primary" onClick={retry} className="">
                    {copy.runSearchAgain}
                  </Button>
                }
               className=""/>
            ) : null}

            {phase === PHASE.ERROR && !isServiceRestart(error) ? (
              <ErrorState
                error={error}
                onRetry={error?.status === 402 || error?.status === 403 || error?.code === "CREDIT_LIMIT_REACHED" || error?.code === "workspace_record_budget_reached" ? undefined : retry}
                description={
                  error?.status === 402 || error?.status === 403 || error?.code === "CREDIT_LIMIT_REACHED"
                    ? t("discoverNeedsAccess")
                    : error?.code === "discover_paused"
                      ? w8.discoverPaused
                      : error?.code === "query_too_long"
                        ? w8.discoverQueryTooLong
                        : error?.code === "daily_search_cap_reached"
                          ? w8.discoverSearchCap
                          : error?.code === "workspace_record_budget_reached"
                            ? w8.recordsMeterFull
                            : error?.code === "platform_record_budget_reached"
                              ? w8.recordsPlatformPaused
                              : error?.code === "rate_limited"
                                ? w8.rateLimited(error?.retryAfter || 60)
                                : undefined
                }
                action={error?.status === 402 || error?.status === 403 || error?.code === "CREDIT_LIMIT_REACHED" || error?.code === "workspace_record_budget_reached" ? (
                  <Button as={Link} to="/access" size="sm" variant="primary">{w8.discoverOpenAccess}</Button>
                ) : undefined}
                className=""
              />
            ) : null}

            {phase === PHASE.TIMED_OUT && !job ? (
              <EmptyState
                icon={Clock}
                size="lg"
                status={t("stalled")}
                title={t("takingLonger")}
                description={cancelError ? copy.timeoutNoJob : t("takingLongerDesc")}
                action={
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="primary" onClick={retry} className="">
                      {copy.retrySearch}
                    </Button>
                  </div>
                }
               className=""/>
            ) : null}

            {phase === PHASE.READY && items.length === 0 ? (
              displayJob?.entity_profile ? (
                <div className="flex flex-1 flex-col overflow-y-auto">
                  <EntityDossierCard profile={displayJob.entity_profile} query={shownQuery} isZeroResults={true} />
                  <div className="flex flex-col items-center justify-center p-8 text-center">
                    <p className="max-w-md text-xs leading-relaxed text-text-muted">
                      {displayJob?.stage_label && displayJob.stage_label !== "complete"
                        ? displayJob.stage_label
                        : t("noMetaAdsNotice")}
                    </p>
                    {filtersWereApplied ? (
                      <Button size="sm" variant="outline" onClick={clearFilters} className="mt-3">
                        {t("clearFilters")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon={SearchX}
                  size="lg"
                status={scrapedNothing ? copy.statusZeroResults : copy.statusNoMatches}
                  title={
                    scrapedNothing
                      ? t("zeroResultsTitle")
                      : t("noMatchesTitle")
                  }
                  description={
                    scrapedNothing
                      ? displayJob?.stage === "zero_results"
                        ? w8.noAdsFound(displayJob.query || shownQuery)
                        : displayJob?.stage_label && displayJob?.stage !== "complete"
                        ? displayJob.stage_label
                        : "The ad libraries had no active ads for this query. Try the company domain or a broader keyword, then run the search again."
                      : t("noMatchesDesc")
                  }
                  action={
                    filtersWereApplied ? (
                      <Button size="sm" variant="outline" onClick={clearFilters} className="">
                        {t("clearFilters")}
                      </Button>
                    ) : null
                  }
                 className=""/>
              )
            ) : null}

            {(phase === PHASE.READY || (phase === PHASE.IDLE && items.length > 0)) && items.length > 0 ? (
              <>
                {displayJob?.entity_profile ? (
                  <EntityDossierCard profile={displayJob.entity_profile} query={shownQuery} isZeroResults={false} />
                ) : null}
                <div className="flex flex-wrap items-stretch bg-surface">
                  <div className="min-w-0 flex-1">
                    <LoadedResultsFilters items={items} filters={loadedFilters} onChange={setLoadedFilters} shown={shownItems.length} />
                  </div>
                  <div role="group" aria-label={w92.viewLabel} className="flex items-center gap-1 border-b border-border px-3 py-1.5">
                    <Button size="xs" variant={resultsView === "cards" ? "default" : "ghost"} aria-pressed={resultsView === "cards"} onClick={() => changeResultsView("cards")}>
                      <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                      {w92.viewCards}
                    </Button>
                    <Button size="xs" variant={resultsView === "list" ? "default" : "ghost"} aria-pressed={resultsView === "list"} onClick={() => changeResultsView("list")}>
                      <List className="h-3.5 w-3.5" aria-hidden="true" />
                      {w92.viewList}
                    </Button>
                  </div>
                  {singleBrand ? (
                    <div className="border-b border-border px-3 py-1.5">
                      <MonitorBrandButton pageId={singleBrand.pageId} brandName={singleBrand.brandName} />
                    </div>
                  ) : null}
                </div>
                {shortcutToast ? <p role="status" className="bg-accent/10 px-3 py-1 text-xs text-accent">{shortcutToast}</p> : null}
                {shownItems.length === 0 ? (
                  <p role="status" className="px-3 py-6 text-center text-xs text-text-muted">{w92.noLoadedMatches}</p>
                ) : null}
                <ErrorBoundary variant="compact" label="The results table">
                  {resultsView === "list" ? (
                    <ResultsTable groups={groups} selectedId={selectedId} onSelect={setSelectedId} footer={sentinel} />
                  ) : (
                    <AdCardGrid
                      groups={groups}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      savedIds={savedIds}
                      canSave={canSave}
                      onToggleSave={handleToggleSave}
                      footer={sentinel}
                    />
                  )}
                </ErrorBoundary>
                <div className="sticky bottom-0 z-10 mt-auto flex h-8 shrink-0 items-center gap-3 border-t border-border bg-surface px-3">
                  <span className="label-mono">
                    {w92.loadedOf(formatInt(items.length), formatInt(displayResults?.total || items.length))}
                    {groups.length < shownItems.length ? ` · ${w92.differentAds(formatInt(groups.length))}` : null}
                    {phase === PHASE.IDLE && (
                      <span className="ms-2 text-accent font-mono text-[10px]">(Saved Session)</span>
                    )}
                  </span>
                  <div className="ms-auto flex items-center gap-1.5">
                    {loadMoreError ? <span role="alert" className="text-xs text-danger">{w92.loadMoreFailed}</span> : null}
                    {canLoadMore ? (
                      <Button size="xs" variant="outline" disabled={loadingMore} onClick={() => loadMore()}>
                        {loadingMore ? w92.loadingMore : w92.loadMore}
                      </Button>
                    ) : phase === PHASE.READY ? (
                      <span className="text-[11px] text-text-faint">{w92.allLoaded}</span>
                    ) : null}
                    <ShortcutHelp open={helpOpen} onToggle={() => setHelpOpen((v) => !v)} />
                  </div>
                </div>
              </>
            ) : null}
          </section>

        {openAd ? (
          <ErrorBoundary variant="compact" label="The ad view">
            <AdFocusView
              ad={openAd}
              group={openGroup}
              position={groupIndex + 1}
              total={groups.length}
              onClose={() => setSelectedId(null)}
              onPrev={groupIndex > 0 ? () => setSelectedId(groups[groupIndex - 1].lead.id) : null}
              onNext={groupIndex < groups.length - 1 ? () => setSelectedId(groups[groupIndex + 1].lead.id) : null}
              onSelectVersion={setSelectedId}
              canSave={canSave}
              saved={savedIds.has(openAd.id)}
              saving={savingId === openAd.id}
              saveError={failedId === openAd.id ? w92.saveFailed : null}
              onToggleSave={handleToggleSave}
            />
          </ErrorBoundary>
        ) : null}
      </div>

      <OnboardingWizardModal
        isOpen={showOnboardingModal}
        onClose={handleCloseOnboarding}
        onDismiss={handleDismissOnboarding}
        onSearchSelect={(searchBrand) => setQuery(searchBrand)}
      />

      <SupportFeedbackModal
        isOpen={showSupportModal}
        onClose={() => setShowSupportModal(false)}
        initialContext={{ page: "Discover", query, tag: "discover" }}
        onSuccess={() => setShowSupportModal(false)}
      />

      <SavedDraftsModal
        isOpen={showDraftsModal}
        onClose={() => setShowDraftsModal(false)}
        currentQuery={query}
        currentFilters={draftFilters}
        onSelectSearch={async (item) => {
          setQuery(item.query)
          setSelectedId(null)
          const opened = await openSearchSession(item).catch(() => false)
          // Nothing stored to show (failed or empty): run it again.
          if (opened) clearResults()
          else {
            setAppliedFilters(draftFilters)
            submit({ query: item.query, filters: draftFilters, sort, query_language: queryLanguage })
          }
        }}
        onSelectDraft={(draft) => {
          setQuery(draft.query || draft.title)
          const next = { ...EMPTY_FILTERS, ...(draft.filters || {}) }
          setDraftFilters(next)
          setAppliedFilters(next)
        }}
      />
    </div>
  )
}

export default DiscoverPage
