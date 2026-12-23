import { useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import {
  Eye,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Sparkles,
  PenLine,
  CircleSlash,
  Bookmark,
  CheckCircle2,
} from "lucide-react"

import { BreadcrumbBar } from "@/app/BreadcrumbBar"
import { Button } from "@/components/ui/Button"
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/ui/Panel"
import { Tag } from "@/components/ui/Tag"
import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui/States"
import { ConfirmDialog } from "@/components/ui/ConfirmDialog"
import { useMonitors } from "@/hooks/useMonitors"
import { useSearchContext } from "@/context/SearchContext"
import { SavedDraftsModal } from "@/components/SavedDraftsModal"
import { useW8Copy } from "@/i18n/w8Product"
import { useMonitorsCopy } from "@/i18n/monitors"

const CADENCES = ["every_6h", "every_12h", "daily", "weekly"]

const EVENT_META = {
  new_ad: { tone: "success", icon: Sparkles },
  copy_changed: { tone: "warning", icon: PenLine },
  killed_ad: { tone: "danger", icon: CircleSlash },
}

function formatWhen(value, c) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  const diffMs = date.getTime() - Date.now()
  const absMin = Math.round(Math.abs(diffMs) / 60000)
  if (absMin < 1) return c.now
  if (absMin < 60) return c.minutes(absMin, diffMs > 0)
  const hours = Math.round(absMin / 60)
  if (hours < 48) return c.hours(hours, diffMs > 0)
  return date.toLocaleDateString()
}

function RunSummary({ monitor }) {
  const c = useMonitorsCopy()
  const run = monitor.last_run
  if (!run) {
    return <span className="text-text-faint">{c.waiting}</span>
  }
  if (run.status === "running") {
    return <span className="text-accent">{c.running}</span>
  }
  if (run.status === "skipped") {
    return <span className="text-warning">{c.skipped}: {run.error || run.skipped_reason}</span>
  }
  if (run.status === "failed") {
    return <span className="text-danger">{c.failed}: {run.error}</span>
  }
  if (run.is_baseline) {
    return (
      <span className="text-text-muted">
        {c.baseline(run.creatives_seen)}
      </span>
    )
  }
  if (run.skipped_reason === "empty_result") {
    return (
      <span className="text-warning">
        {c.inconclusive}
      </span>
    )
  }
  const total = run.new_count + run.changed_count + run.killed_count
  if (total === 0) {
    return <span className="text-text-muted">{c.noChanges(run.creatives_seen)}</span>
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {run.new_count > 0 ? <Tag className="" tone="success">{c.newCount(run.new_count)}</Tag> : null}
      {run.changed_count > 0 ? <Tag className="" tone="warning">{c.changedCount(run.changed_count)}</Tag> : null}
      {run.killed_count > 0 ? <Tag className="" tone="danger">{c.stoppedCount(run.killed_count)}</Tag> : null}
      <span className="text-text-faint">{c.ofAds(run.creatives_seen)}</span>
    </span>
  )
}

function CreateMonitorForm({ onCreate, busy, initialQuery = "" }) {
  const c = useMonitorsCopy()
  const [query, setQuery] = useState(initialQuery || "")
  const [cadence, setCadence] = useState("daily")
  const [notifyEmail, setNotifyEmail] = useState(false)

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery)
    }
  }, [initialQuery])

  async function handleSubmit(e) {
    e.preventDefault()
    const clean = query.trim()
    if (!clean) return
    const ok = await onCreate({
      query: clean,
      name: clean,
      cadence,
      notify_in_app: true,
      notify_email: notifyEmail,
    })
    if (ok) setQuery("")
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={c.placeholder}
        aria-label={c.placeholder}
        className="h-8 min-w-[240px] flex-1 rounded-sm border border-border bg-surface-2 px-2.5 text-xs text-text placeholder:text-text-faint focus:border-border-strong focus:outline-none"
      />
      <select
        value={cadence}
        aria-label={c.cadenceLabel}
        onChange={(e) => setCadence(e.target.value)}
        className="h-8 rounded-sm border border-border bg-surface-2 px-2 text-xs text-text focus:outline-none"
      >
        {CADENCES.map((value) => (
          <option key={value} value={value}>
            {c.cadences[value]}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1.5 text-xs text-text-muted">
        <input
          type="checkbox"
          checked={notifyEmail}
          onChange={(e) => setNotifyEmail(e.target.checked)}
          className="accent-accent"
        />
        {c.emailMe}
      </label>
      <Button type="submit" size="sm" variant="primary" disabled={busy || !query.trim()}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        {c.add}
      </Button>
    </form>
  )
}

function MonitorRow({ monitor, onRun, onToggle, onDelete, focused }) {
  const c = useMonitorsCopy()
  const paused = monitor.status === "paused"
  const running = monitor.last_run?.status === "running"

  return (
    <div
      id={`monitor-${monitor.id}`}
      className={`flex flex-col gap-2 border-b border-border px-3 py-2.5 last:border-b-0 ${
        focused ? "bg-accent/5 ring-1 ring-accent/40" : ""
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/monitors/${monitor.id}`} className="text-[13px] font-medium text-text underline-offset-2 hover:underline" title={c.open}>{monitor.name}</Link>
        <Tag className="" tone={paused ? "default" : "accent"}>{paused ? c.paused : c.cadences[monitor.cadence] ?? monitor.cadence.replace("_", " ")}</Tag>
        {monitor.notify_email ? <Tag className="" tone="info">{c.email}</Tag> : null}
        <span className="ms-auto font-mono text-[11px] text-text-faint">
          {paused ? "—" : c.next(formatWhen(monitor.next_run_at, c))}
        </span>
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            title={c.run}
            aria-label={c.runFor(monitor.name)}
            disabled={running}
            onClick={() => onRun(monitor.id)}
          >
            <RefreshCw className={running ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title={paused ? c.resume : c.pause}
            aria-label={paused ? c.resumeFor(monitor.name) : c.pauseFor(monitor.name)}
            onClick={() => onToggle(monitor)}
          >
            {paused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title={c.remove}
            aria-label={c.removeFor(monitor.name)}
            onClick={() => onDelete(monitor)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono text-[11px] text-text-faint">"{monitor.query}"</span>
        <span className="text-text-faint">·</span>
        <RunSummary monitor={monitor} />
      </div>

      {paused && monitor.paused_reason ? (
        <p className="text-xs text-warning">{monitor.paused_reason}</p>
      ) : null}
    </div>
  )
}

function EventRow({ event }) {
  const c = useMonitorsCopy()
  const meta = EVENT_META[event.type] ?? { tone: "default", icon: Eye }
  const Icon = meta.icon
  const previous = event.previous

  return (
    <div className="flex gap-2.5 border-b border-border px-3 py-2.5 last:border-b-0">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-faint" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Tag className="" tone={meta.tone}>{c.events[event.type] ?? event.type}</Tag>
          <span className="font-mono text-[11px] text-text-faint">{formatWhen(event.created_at, c)}</span>
          {event.landing_domain ? (
            <span className="font-mono text-[11px] text-text-faint">{event.landing_domain}</span>
          ) : null}
        </div>
        <p className="truncate text-[13px] text-text">{event.headline || c.noHeadline}</p>
        {event.body ? (
          <p className="line-clamp-2 text-xs text-text-muted">{event.body}</p>
        ) : null}
        {event.type === "copy_changed" && previous ? (
          <div className="mt-0.5 flex flex-col gap-0.5 border-s-2 border-border ps-2">
            <p className="line-clamp-2 text-[11px] text-text-faint line-through">
              {previous.body || previous.headline || c.wasEmpty}
            </p>
            <p className="line-clamp-2 text-[11px] text-text-muted">{event.body || event.headline}</p>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function MonitorsPage() {
  const navigate = useNavigate()
  const w8 = useW8Copy()
  const c = useMonitorsCopy()
  const [searchParams] = useSearchParams()
  const focusId = searchParams.get("id")
  const { latestSearch } = useSearchContext()
  const {
    monitors,
    events,
    loading,
    error,
    actionError,
    refresh,
    createMonitor,
    updateMonitor,
    deleteMonitor,
    runNow,
  } = useMonitors()

  const [busy, setBusy] = useState(false)
  const [showDraftsModal, setShowDraftsModal] = useState(false)
  const [selectedQuery, setSelectedQuery] = useState(latestSearch?.query || "")
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [toast, setToast] = useState(null)

  const showToast = (msg) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  const activeCount = useMemo(
    () => monitors.filter((m) => m.status === "active").length,
    [monitors],
  )

  async function guard(fn) {
    setBusy(true)
    try {
      return await fn()
    } finally {
      setBusy(false)
    }
  }

  async function handleToggle(monitor) {
    const nextStatus = monitor.status === "paused" ? "active" : "paused"
    const ok = await guard(() =>
      updateMonitor(monitor.id, { status: nextStatus }),
    )
    if (ok) {
      showToast(nextStatus === "paused" ? c.pausedToast : c.resumedToast)
    }
  }

  function handleDelete(monitor) {
    setDeleteTarget(monitor)
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    const targetQuery = deleteTarget.query
    const ok = await guard(() => deleteMonitor(deleteTarget.id))
    if (ok) {
      showToast(c.deletedToast(targetQuery))
      setDeleteTarget(null)
    }
  }

  return (
    <div className="w-full flex-1 flex flex-col font-sans">
      <BreadcrumbBar
        trail={c.trail}
        meta={c.meta(activeCount, events.length)}
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() => setShowDraftsModal(true)}
              className="flex items-center gap-1 text-xs text-text hover:border-accent"
            >
              <Bookmark className="w-3.5 h-3.5 text-accent" />
              {c.drafts}
            </Button>
            <Button size="xs" variant="outline" onClick={() => refresh()}>
              {c.refresh}
            </Button>
          </div>
        }
      />

      <div className="flex flex-col gap-4 p-6">
        {latestSearch?.query ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-accent/40 bg-accent/5 px-4 py-2.5 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 rounded-full bg-accent animate-pulse" />
              <span className="text-xs font-mono text-text">
                {c.activeSearch} <strong className="text-accent font-bold">"{latestSearch.query}"</strong>
              </span>
            </div>
            <Button
              size="xs"
              variant="primary"
              onClick={async () => {
                const ok = await guard(() =>
                  createMonitor({
                    query: latestSearch.query,
                    name: latestSearch.query,
                    cadence: "daily",
                    notify_in_app: true,
                    notify_email: false,
                  })
                )
                if (ok) showToast(c.createdToast(latestSearch.query))
              }}
              disabled={busy}
              className="text-xs font-mono"
            >
              {c.watchDaily(latestSearch.query)}
            </Button>
          </div>
        ) : null}

        {toast && (
          <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-emerald-400 text-sm flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {toast}
          </div>
        )}

        <Panel>
          <PanelHeader>
            <PanelTitle>{c.newMonitor}</PanelTitle>
            <span className="font-mono text-[11px] text-text-faint">
              {c.cost}
            </span>
          </PanelHeader>
          <PanelBody>
            <CreateMonitorForm
              initialQuery={selectedQuery}
              onCreate={async (p) => {
                const ok = await guard(() => createMonitor(p))
                if (ok) showToast(c.createdToast(p.query))
                return ok
              }}
              busy={busy}
            />
            {actionError ? (
              <div className="mt-3 p-2.5 rounded bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
                {actionError?.response?.data?.detail || actionError.message || c.actionFailed}
              </div>
            ) : null}
          </PanelBody>
        </Panel>

        {error ? (
          <ErrorState className="" description={c.loadFailed} error={error} onRetry={() => refresh()} />
        ) : loading ? (
          <SkeletonRows rows={4} />
        ) : (
          <>
            <Panel>
              <PanelHeader>
                <PanelTitle>{c.list}</PanelTitle>
              </PanelHeader>
              {monitors.length > 0 ? (
                <p className="border-b border-border px-4 py-2 text-[11px] leading-relaxed text-text-faint">{w8.monitorsDigestNote}</p>
              ) : null}
              {monitors.length === 0 ? (
                <EmptyState
                  icon={Eye}
                  status={w8.monitorsEmptyStatus}
                  title={w8.monitorsEmptyTitle}
                  description={latestSearch?.query ? w8.monitorsEmptyBodyWithSearch : w8.monitorsEmptyBody}
                  action={
                    latestSearch?.query ? null : (
                      <Button size="sm" variant="primary" onClick={() => navigate("/discover")}>
                        {w8.monitorsEmptyCta}
                      </Button>
                    )
                  }
                />
              ) : (
                <div className="flex flex-col">
                  {monitors.map((m) => (
                    <MonitorRow
                      key={m.id}
                      monitor={m}
                      focused={m.id === focusId}
                      onRun={async (id) => {
                        const ok = await guard(() => runNow(id))
                        if (ok) showToast(c.scheduledToast(m.query))
                      }}
                      onToggle={handleToggle}
                      onDelete={handleDelete}
                    />
                  ))}
                </div>
              )}
            </Panel>

            <Panel>
              <PanelHeader>
                <PanelTitle>{c.feed}</PanelTitle>
                <span className="font-mono text-[11px] text-text-faint">{c.eventCount(events.length)}</span>
              </PanelHeader>
              {events.length === 0 ? (
                <EmptyState action={null}
                  icon={Sparkles}
                  status={c.feedEmptyStatus}
                  title={c.feedEmptyTitle}
                  description={c.feedEmptyBody}
                />
              ) : (
                <div className="flex flex-col">
                  {events.map((e) => (
                    <EventRow key={e.id} event={e} />
                  ))}
                </div>
              )}
            </Panel>
          </>
        )}
      </div>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title={c.deleteTitle}
        description={c.deleteBody(deleteTarget?.query)}
        confirmText={c.deleteTitle}
        variant="danger"
        isBusy={busy}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <SavedDraftsModal
        isOpen={showDraftsModal}
        onClose={() => setShowDraftsModal(false)}
        currentQuery={selectedQuery}
        onSelectSearch={(item) => setSelectedQuery(item.query)}
        onSelectDraft={(draft) => setSelectedQuery(draft.query || draft.title)}
      />
    </div>
  )
}

export default MonitorsPage
