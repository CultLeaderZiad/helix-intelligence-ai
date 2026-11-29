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

const CADENCES = [
  { value: "every_6h", label: "Every 6 hours" },
  { value: "every_12h", label: "Every 12 hours" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
]

const EVENT_META = {
  new_ad: { label: "New ad", tone: "success", icon: Sparkles },
  copy_changed: { label: "Copy changed", tone: "warning", icon: PenLine },
  killed_ad: { label: "Stopped", tone: "danger", icon: CircleSlash },
}

function formatWhen(value) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  const diffMs = date.getTime() - Date.now()
  const absMin = Math.round(Math.abs(diffMs) / 60000)
  if (absMin < 1) return "now"
  if (absMin < 60) return diffMs > 0 ? `in ${absMin}m` : `${absMin}m ago`
  const hours = Math.round(absMin / 60)
  if (hours < 48) return diffMs > 0 ? `in ${hours}h` : `${hours}h ago`
  return date.toLocaleDateString()
}

function RunSummary({ monitor }) {
  const run = monitor.last_run
  if (!run) {
    return <span className="text-text-faint">Waiting for its first run</span>
  }
  if (run.status === "running") {
    return <span className="text-accent">Running now…</span>
  }
  if (run.status === "skipped") {
    return <span className="text-warning">Skipped — {run.error || run.skipped_reason}</span>
  }
  if (run.status === "failed") {
    return <span className="text-danger">Last run failed — {run.error}</span>
  }
  if (run.is_baseline) {
    return (
      <span className="text-text-muted">
        Baseline recorded from {run.creatives_seen} ads. Changes are reported from the next run.
      </span>
    )
  }
  if (run.skipped_reason === "empty_result") {
    return (
      <span className="text-warning">
        Last run returned no ads, so nothing was compared. Reported as inconclusive rather than
        treating every ad as stopped.
      </span>
    )
  }
  const total = run.new_count + run.changed_count + run.killed_count
  if (total === 0) {
    return <span className="text-text-muted">No changes across {run.creatives_seen} ads</span>
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {run.new_count > 0 ? <Tag className="" tone="success">{run.new_count} new</Tag> : null}
      {run.changed_count > 0 ? <Tag className="" tone="warning">{run.changed_count} changed</Tag> : null}
      {run.killed_count > 0 ? <Tag className="" tone="danger">{run.killed_count} stopped</Tag> : null}
      <span className="text-text-faint">of {run.creatives_seen} ads</span>
    </span>
  )
}

function CreateMonitorForm({ onCreate, busy, initialQuery = "" }) {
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
        placeholder="Brand or keyword you want to watch"
        className="h-8 min-w-[240px] flex-1 rounded-sm border border-border bg-surface-2 px-2.5 text-xs text-text placeholder:text-text-faint focus:border-border-strong focus:outline-none"
      />
      <select
        value={cadence}
        aria-label="Monitoring check cadence"
        onChange={(e) => setCadence(e.target.value)}
        className="h-8 rounded-sm border border-border bg-surface-2 px-2 text-xs text-text focus:outline-none"
      >
        {CADENCES.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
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
        Email me
      </label>
      <Button type="submit" size="sm" variant="primary" disabled={busy || !query.trim()}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        Add monitor
      </Button>
    </form>
  )
}

function MonitorRow({ monitor, onRun, onToggle, onDelete, focused }) {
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
        <Link to={`/monitors/${monitor.id}`} className="text-[13px] font-medium text-text underline-offset-2 hover:underline" title="Open the competitor dashboard">{monitor.name}</Link>
        <Tag className="" tone={paused ? "default" : "accent"}>{paused ? "Paused" : monitor.cadence.replace("_", " ")}</Tag>
        {monitor.notify_email ? <Tag className="" tone="info">Email</Tag> : null}
        <span className="ml-auto font-mono text-[11px] text-text-faint">
          {paused ? "—" : `Next ${formatWhen(monitor.next_run_at)}`}
        </span>
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            title="Run now"
            aria-label={`Run monitor for ${monitor.name} now`}
            disabled={running}
            onClick={() => onRun(monitor.id)}
          >
            <RefreshCw className={running ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title={paused ? "Resume" : "Pause"}
            aria-label={paused ? `Resume monitor for ${monitor.name}` : `Pause monitor for ${monitor.name}`}
            onClick={() => onToggle(monitor)}
          >
            {paused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title="Delete"
            aria-label={`Delete monitor for ${monitor.name}`}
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
  const meta = EVENT_META[event.type] ?? { label: event.type, tone: "default", icon: Eye }
  const Icon = meta.icon
  const previous = event.previous

  return (
    <div className="flex gap-2.5 border-b border-border px-3 py-2.5 last:border-b-0">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-faint" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Tag className="" tone={meta.tone}>{meta.label}</Tag>
          <span className="font-mono text-[11px] text-text-faint">{formatWhen(event.created_at)}</span>
          {event.landing_domain ? (
            <span className="font-mono text-[11px] text-text-faint">{event.landing_domain}</span>
          ) : null}
        </div>
        <p className="truncate text-[13px] text-text">{event.headline || "(no headline)"}</p>
        {event.body ? (
          <p className="line-clamp-2 text-xs text-text-muted">{event.body}</p>
        ) : null}
        {event.type === "copy_changed" && previous ? (
          <div className="mt-0.5 flex flex-col gap-0.5 border-l-2 border-border pl-2">
            <p className="line-clamp-2 text-[11px] text-text-faint line-through">
              {previous.body || previous.headline || "(was empty)"}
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
      showToast(`Monitor ${nextStatus === "paused" ? "paused" : "resumed"}`)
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
      showToast(`Monitor for "${targetQuery}" deleted successfully`)
      setDeleteTarget(null)
    }
  }

  return (
    <div className="w-full flex-1 flex flex-col font-sans">
      <BreadcrumbBar
        trail={["Helix", "Monitors", "Scheduled Competitor Watches"]}
        meta={`${activeCount} active · ${events.length} recent changes`}
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() => setShowDraftsModal(true)}
              className="flex items-center gap-1 text-xs text-text hover:border-accent"
            >
              <Bookmark className="w-3.5 h-3.5 text-accent" />
              Saved Drafts & Searches
            </Button>
            <Button size="xs" variant="outline" onClick={() => refresh()}>
              Refresh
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
                Active search from Discover: <strong className="text-accent font-bold">"{latestSearch.query}"</strong>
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
                if (ok) showToast(`Monitor for "${latestSearch.query}" created successfully`)
              }}
              disabled={busy}
              className="text-xs font-mono"
            >
              + Watch "{latestSearch.query}" Daily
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
            <PanelTitle>New monitor</PanelTitle>
            <span className="font-mono text-[11px] text-text-faint">
              Each run costs the same as one Discover search
            </span>
          </PanelHeader>
          <PanelBody>
            <CreateMonitorForm
              initialQuery={selectedQuery}
              onCreate={async (p) => {
                const ok = await guard(() => createMonitor(p))
                if (ok) showToast(`Monitor for "${p.query}" created successfully`)
                return ok
              }}
              busy={busy}
            />
            {actionError ? (
              <div className="mt-3 p-2.5 rounded bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
                {actionError?.response?.data?.detail || actionError.message || "That action could not be completed."}
              </div>
            ) : null}
          </PanelBody>
        </Panel>

        {error ? (
          <ErrorState className="" description="Monitor data could not be loaded. Retry to reload the monitors." error={error} onRetry={() => refresh()} />
        ) : loading ? (
          <SkeletonRows rows={4} />
        ) : (
          <>
            <Panel>
              <PanelHeader>
                <PanelTitle>Monitors</PanelTitle>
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
                        if (ok) showToast(`Run scheduled for "${m.query}"`)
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
                <PanelTitle>Change feed</PanelTitle>
                <span className="font-mono text-[11px] text-text-faint">{events.length} events</span>
              </PanelHeader>
              {events.length === 0 ? (
                <EmptyState action={null}
                  icon={Sparkles}
                  status="no changes yet"
                  title="Nothing has changed yet"
                  description="The first run of a monitor records a baseline and reports nothing. From the second run onward, anything that differs shows up here."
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
        title="Delete Monitor"
        description={`Are you sure you want to delete the competitor monitor for "${deleteTarget?.query}"? All change history and baseline snapshots will be permanently removed.`}
        confirmText="Delete Monitor"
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
