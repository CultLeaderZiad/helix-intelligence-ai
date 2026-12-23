import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Link } from "react-router-dom"
import { Bookmark, Check, ChevronLeft, ChevronRight, ExternalLink, Image as ImageIcon, X } from "lucide-react"
import { archiveService, creativeService } from "@/services"
import { useAsync } from "@/hooks/useAsync"
import { useLanguage } from "@/context/LanguageContext"
import { useW8Copy } from "@/i18n/w8Product"
import { useW92Copy } from "@/i18n/w9_2Product"
import { Button } from "@/components/ui/Button"
import { ScoreBar } from "@/components/ui/Metric"
import { MonitorBrandButton } from "@/features/discover/MonitorBrandButton"
import { TeardownPanel } from "@/features/discover/TeardownPanel"
import { cn } from "@/lib/utils"
import { formatCompact, formatDate, formatInt, formatPercent, formatPrevalence, formatSpendBand } from "@/lib/format"
import { useNoReferrer } from "@/hooks/useNoReferrer"
import { AdImage, adStill } from "./AdImage"

const NEW_TAB = { target: "_blank", rel: "noreferrer" }
const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), video[controls], [tabindex]:not([tabindex="-1"])'

/** The ad itself, whole and as large as fits, over a blurred copy of its still. */
function AdMedia({ ad }) {
  const w = useW92Copy()
  const [videoFailed, setVideoFailed] = useState(false)
  const still = adStill(ad)
  const playable = Boolean(ad.format === "video" && ad.media_url && !videoFailed)
  const canLoadVideo = useNoReferrer(playable)

  return (
    <div className="relative flex h-[46vh] shrink-0 items-center justify-center overflow-hidden bg-bg lg:h-auto lg:min-h-0 lg:flex-1">
      <div className="absolute inset-0 scale-110 opacity-40 blur-2xl" aria-hidden="true">
        <AdImage src={still} className="object-cover" />
      </div>
      <div className="relative flex h-full w-full items-center justify-center p-3 lg:p-6">
        {playable ? (
          <video
            src={canLoadVideo ? ad.media_url : undefined}
            poster={still || undefined}
            controls
            playsInline
            preload="metadata"
            onError={() => setVideoFailed(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <AdImage
            src={still || (ad.format === "video" ? null : ad.media_url)}
            alt={ad.headline || w.untitledAd}
            className="object-contain"
            fallback={
              <div className="flex flex-col items-center gap-2 text-center text-sm text-text-muted">
                <ImageIcon className="h-7 w-7 text-text-faint" aria-hidden="true" />
                <p>{w.noPreview}</p>
                {ad.permalink ? (
                  <a href={ad.permalink} target="_blank" rel="noreferrer" className="text-accent underline">{w.openInLibrary}</a>
                ) : null}
              </div>
            }
          />
        )}
      </div>
      {videoFailed && still ? (
        <p role="status" className="absolute inset-x-0 bottom-0 bg-[#000]/75 px-3 py-2 text-center text-xs text-text">{w.videoUnavailable}</p>
      ) : null}
    </div>
  )
}

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-5">
      <h3 className="text-sm font-semibold text-text">{title}</h3>
      {children}
    </section>
  )
}

function Fact({ label, value }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-text-faint">{label}</dt>
      <dd className="break-words text-sm text-text"><bdi>{value}</bdi></dd>
    </div>
  )
}

/** Everything below the media. Remounted per ad, so no state leaks between ads. */
function AdDetails({ ad, group, onSelectVersion, titleId }) {
  const w = useW92Copy()
  const w8 = useW8Copy()
  const { t } = useLanguage()

  /* The permanent copy is made in the background after a search; until it
     exists (404) nothing is shown rather than a promise. */
  const [archived, setArchived] = useState(null)
  useEffect(() => {
    let live = true
    archiveService.forCreative(ad.id).then((entry) => live && setArchived(entry)).catch(() => {})
    return () => { live = false }
  }, [ad.id])

  const m = ad.metrics ?? {}
  const measured = [
    m.impressions_est != null && [w.reach, `≤ ${formatCompact(m.impressions_est)}`],
    m.spend_band && [w.spend, formatSpendBand(m.spend_band)],
    m.engagement_rate != null && [w.engagement, formatPercent(m.engagement_rate)],
    m.ctr_est != null && [t("ctrLabel"), formatPercent(m.ctr_est, 2)],
  ].filter(Boolean)
  const scores = [
    [w.scoreOverall, ad.scores?.composite],
    [w.scoreHook, ad.scores?.hook],
    [w.scoreClarity, ad.scores?.clarity],
    [w.scoreRetention, ad.scores?.retention],
  ].filter(([, value]) => value != null)
  const brand = ad.brand_name || ad.brand?.name || w.unknownBrand

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-5">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          {ad.brand_id ? (
            <Link to={`/advertisers/${encodeURIComponent(ad.brand_id)}`} className="min-w-0 truncate text-sm font-medium text-text underline-offset-2 hover:underline" dir="auto">{brand}</Link>
          ) : (
            <span className="min-w-0 truncate text-sm font-medium text-text" dir="auto">{brand}</span>
          )}
          <MonitorBrandButton pageId={ad.page_id ?? null} brandName={ad.brand_name || ad.brand?.name || null} />
        </div>
        <h2 id={titleId} className="text-pretty text-xl font-semibold leading-snug text-text" dir="auto">{ad.headline || w.untitledAd}</h2>
        {ad.source_type === "organic_content_proxy" ? <p className="text-xs text-warning">{w.organicPost}</p> : null}
        {ad.match === "mention" ? <p className="text-xs text-warning">{w8.matchMention}</p> : null}
        {ad.body ? <p className="whitespace-pre-line text-pretty text-sm leading-relaxed text-text-muted" dir="auto">{ad.body}</p> : null}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Fact label={w.runLength} value={ad.days_active != null ? w.days(formatInt(ad.days_active)) : w8.runLengthUnknown} />
        <Fact label={w.firstSeen} value={formatDate(ad.first_seen)} />
        {ad.last_seen ? <Fact label={w.lastSeen} value={formatDate(ad.last_seen)} /> : null}
        {ad.cta ? <Fact label={w.cta} value={ad.cta} /> : null}
        {ad.landing_domain ? <Fact label={w.landingDomain} value={ad.landing_domain} /> : null}
      </dl>

      {group.ads.length > 1 ? (
        <Section title={w.versions(formatInt(group.ads.length))}>
          <p className="text-xs text-text-faint">{w.versionsHint}</p>
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {group.ads.map((version, i) => (
              <li key={version.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectVersion(version.id)}
                  aria-current={version.id === ad.id ? "true" : undefined}
                  aria-label={w.versionN(formatInt(i + 1))}
                  className={cn("flex h-16 w-16 items-center justify-center overflow-hidden rounded border-2 bg-surface-3 text-xs text-text-muted", version.id === ad.id ? "border-accent" : "border-border hover:border-border-strong")}
                >
                  <AdImage src={adStill(version)} className="object-cover" fallback={<span>{formatInt(i + 1)}</span>} />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {ad.copy_variants?.length > 1 ? (
        <Section title={w8.copyVariants(ad.copy_variants.length)}>
          <p className="text-xs text-text-faint">{w8.copyVariantsHint}</p>
          <ol className="flex flex-col gap-3">
            {ad.copy_variants.map((v, i) => (
              <li key={i} className="text-pretty text-sm leading-relaxed text-text-muted" dir="auto">
                {v.title ? <span className="block text-text">{v.title}</span> : null}
                {v.body}
                {v.description ? <span className="block text-text-faint">{v.description}</span> : null}
              </li>
            ))}
          </ol>
        </Section>
      ) : null}

      <Section title={t("heuristicScores")}>
        <p className="text-xs leading-relaxed text-text-faint">{t("heuristicNote")}</p>
        {scores.length ? scores.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-text-muted">{label}</span>
            <ScoreBar value={value} width="w-32" />
          </div>
        )) : <p className="text-sm text-text-muted">{t("notScored")}</p>}
      </Section>

      <Section title={w.aiAnalysis}>
        <TeardownPanel creativeId={ad.id} />
      </Section>

      {ad.patterns?.length ? (
        <Section title={w.patterns}>
          <ul className="flex flex-col gap-2">
            {ad.patterns.map((p) => (
              <li key={p.id} className="text-sm text-text">
                {p.label}
                <span className="block text-xs text-text-muted">{t("foundInSupplied")} {formatPrevalence(p.prevalence)} {t("ofSuppliedAds")}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title={w.performance}>
        {measured.length ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {measured.map(([label, value]) => <Fact key={label} label={label} value={value} />)}
          </dl>
        ) : <p className="text-sm text-text-muted">{w.noPerformance}</p>}
      </Section>

      <Section title={t("provenanceLabel")}>
        <div className="flex flex-col gap-1 text-xs text-text-muted">
          <span>{t("sourceAd")}: <bdi>{ad.source_ad_id || t("unavailable")}</bdi></span>
          <span>{t("fetchedAt")}: {ad.fetched_at ? formatDate(ad.fetched_at) : t("unavailable")}</span>
          {archived ? <span role="note">{(archived.media_status === "stored" ? w8.archivedWithMedia : w8.archivedTextOnly)(formatDate(archived.archived_at))}</span> : null}
        </div>
      </Section>
    </div>
  )
}

/**
 * One ad in focus: a dialog over the blurred results, media on one side and
 * the scrolling details on the other, with save and previous/next always in
 * reach. It opens from the list row at once; the detail request only adds to it.
 * @param {{ad: any, group: {ads: any[]}, position: number, total: number, onClose: () => void, onPrev?: (() => void)|null, onNext?: (() => void)|null, onSelectVersion: (id: string) => void, canSave?: boolean, saved?: boolean, saving?: boolean, saveError?: string|null, onToggleSave?: (ad: any) => void}} props
 */
export function AdFocusView({ ad: row, group, position, total, onClose, onPrev = null, onNext = null, onSelectVersion, canSave = false, saved = false, saving = false, saveError = null, onToggleSave = () => {} }) {
  const w = useW92Copy()
  const { lang } = useLanguage()
  const titleId = useId()
  const dialogRef = useRef(null)
  const scrollRef = useRef(null)
  const latest = useRef({ onClose, onPrev, onNext })
  latest.current = { onClose, onPrev, onNext }

  const { data } = useAsync(() => creativeService.getCreativeById(row.id), [row.id])
  const ad = data?.id === row.id ? { ...row, ...data } : row

  useEffect(() => {
    const opener = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    dialogRef.current?.focus()

    function onKey(event) {
      const dialog = dialogRef.current
      if (!dialog || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === "Escape") {
        event.preventDefault()
        latest.current.onClose()
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        // Leave the arrows to the video scrubber and form fields.
        if (event.target instanceof Element && event.target.closest("video, input, select, textarea")) return
        const forward = (event.key === "ArrowRight") !== (document.documentElement.dir === "rtl")
        const go = forward ? latest.current.onNext : latest.current.onPrev
        if (go) {
          event.preventDefault()
          go()
        }
      } else if (event.key === "Tab") {
        const nodes = dialog.querySelectorAll(FOCUSABLE)
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        const current = document.activeElement
        const outside = !dialog.contains(current)
        if (event.shiftKey && (outside || current === first || current === dialog)) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && (outside || current === last)) {
          event.preventDefault()
          first?.focus()
        }
      }
    }
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.body.style.overflow = overflow
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    // A prev/next button that just became disabled drops focus to the page.
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus()
  }, [row.id])

  const Back = lang === "ar" ? ChevronRight : ChevronLeft
  const Forward = lang === "ar" ? ChevronLeft : ChevronRight

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center sm:p-6" dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="absolute inset-0 bg-[#000]/60 backdrop-blur-md" onClick={onClose} aria-hidden="true" data-testid="focus-backdrop" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative flex h-full w-full max-w-6xl flex-col overflow-hidden border-border bg-surface shadow-2xl focus:outline-none sm:h-[min(90vh,860px)] sm:rounded-xl sm:border"
      >
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-3">
          <Button variant="ghost" size="icon" onClick={() => onPrev?.()} disabled={!onPrev} aria-label={w.previousAd} title={w.previousAd}>
            <Back className="h-5 w-5" aria-hidden="true" />
          </Button>
          <span className="tnum px-1 text-xs text-text-muted" aria-live="polite">{w.adPosition(formatInt(position), formatInt(total))}</span>
          <Button variant="ghost" size="icon" onClick={() => onNext?.()} disabled={!onNext} aria-label={w.nextAd} title={w.nextAd}>
            <Forward className="h-5 w-5" aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" onClick={onClose} className="ms-auto" aria-label={w.closeAd} title={w.closeAd}>
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </header>

        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          <AdMedia key={`media-${row.id}`} ad={ad} />
          <div key={`details-${row.id}`} className="lg:w-[420px] lg:shrink-0 lg:overflow-y-auto lg:border-s lg:border-border">
            <AdDetails ad={ad} group={group} onSelectVersion={onSelectVersion} titleId={titleId} />
          </div>
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
          {saveError ? <p role="alert" className="me-auto text-xs text-danger">{saveError}</p> : null}
          {ad.permalink ? (
            <Button as="a" href={ad.permalink} {...NEW_TAB} variant="outline" size="lg">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              {w.openInLibrary}
            </Button>
          ) : null}
          {canSave ? (
            <Button variant={saved ? "outline" : "primary"} size="lg" onClick={() => onToggleSave(ad)} disabled={saving} aria-pressed={saved}>
              {saved ? <Check className="h-4 w-4" aria-hidden="true" /> : <Bookmark className="h-4 w-4" aria-hidden="true" />}
              {saved ? w.savedAd : w.saveAd}
            </Button>
          ) : null}
        </footer>
      </div>
    </div>,
    document.body,
  )
}

export default AdFocusView
