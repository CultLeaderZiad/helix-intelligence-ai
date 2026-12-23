import { useCallback, useEffect, useState } from "react"
import { Link, useParams } from "react-router-dom"
import { ArrowLeft, MessageSquare } from "lucide-react"
import monitorService from "@/services/api/monitorService.api"
import { useAuth } from "@/context/AuthContext"
import { useLanguage } from "@/context/LanguageContext"

export const DASH_COPY = {
  en: {
    back: "Monitors",
    loading: "Loading…",
    failed: "This monitor could not be loaded.",
    scoreTitle: "Activity score",
    scoreNote: "How active and committed this competitor's Meta ad program looks in what this monitor has seen. It is not a forecast of results or a judgement of ad quality.",
    bands: { quiet: "Quiet", light: "Light", active: "Active", aggressive: "Aggressive" },
    outOf: "out of 100",
    how: "How each point is counted",
    points: "pts",
    unknown: "not measured",
    stateTitle: "Where they stand",
    noData: "No ads yet. Run this monitor once; it records a baseline, and the dashboard fills in from there.",
    baselineOnly: "Baseline recorded. New ads and stopped ads appear from the next run.",
    week: "This week",
    vsLast: "vs last week",
    newAds: "New ads",
    stopped: "Stopped",
    running: "Running now",
    median: "Median days seen",
    trend: "Last 12 weeks",
    trendNew: "New ads per week",
    topAds: "Longest-running ads",
    topNote: "Ads that keep running are usually the ones that work.",
    days: (n) => `${n} days`,
    landing: "Landing sites",
    adviceTitle: "What to do this week",
    adviceNote: "Rules applied to the ads this monitor has seen, with the ads behind each one.",
    evidence: "Ads behind this",
    signals: "Running ads mention",
    strategyTitle: "How to compete",
    strategyHint: "Ask Helix reads this dashboard, your recent searches and the knowledge base, and writes the moves to test.",
    strategyButton: "Write the strategy note",
    strategyBusy: "Writing…",
    strategyFailed: "The note could not be written right now.",
    strategyLocked: "Ask Helix is part of the Growth and Pro plans.",
    movesWhy: "Why",
    movesHow: "How",
    watch: "Check next week",
    basedOn: "Based on",
    kb: "Knowledge base",
    written: (d) => `Written ${d}`,
    askMore: "Ask Helix about this competitor",
    refresh: "Write again",
    weeklyHint: "A weekly summary of every monitor also arrives in Notifications.",
  },
  ar: {
    back: "المراقبة",
    loading: "جارٍ التحميل…",
    failed: "تعذّر تحميل هذه المراقبة.",
    scoreTitle: "درجة النشاط",
    scoreNote: "مدى نشاط والتزام برنامج إعلانات هذا المنافس على ميتا كما رآه هذا المراقب. ليست توقعاً للنتائج ولا حكماً على جودة الإعلان.",
    bands: { quiet: "هادئ", light: "خفيف", active: "نشط", aggressive: "مكثّف" },
    outOf: "من 100",
    how: "كيف تُحسب كل نقطة",
    points: "نقطة",
    unknown: "غير مقاس",
    stateTitle: "أين يقف",
    noData: "لا إعلانات بعد. شغّل هذا المراقب مرة، فيسجّل خط أساس وتمتلئ اللوحة بعدها.",
    baselineOnly: "تم تسجيل خط الأساس. تظهر الإعلانات الجديدة والمتوقفة من التشغيل القادم.",
    week: "هذا الأسبوع",
    vsLast: "مقابل الأسبوع الماضي",
    newAds: "إعلانات جديدة",
    stopped: "متوقفة",
    running: "تعمل الآن",
    median: "الوسيط بالأيام",
    trend: "آخر 12 أسبوعاً",
    trendNew: "إعلانات جديدة أسبوعياً",
    topAds: "الإعلانات الأطول تشغيلاً",
    topNote: "الإعلانات التي تستمر غالباً هي التي تنجح.",
    days: (n) => `${n} يوم`,
    landing: "مواقع الهبوط",
    adviceTitle: "ماذا تفعل هذا الأسبوع",
    adviceNote: "قواعد مطبّقة على الإعلانات التي رآها هذا المراقب، ومع كل توصية الإعلانات التي بُنيت عليها.",
    evidence: "الإعلانات وراء هذه التوصية",
    signals: "تذكر الإعلانات العاملة",
    strategyTitle: "كيف تنافسه",
    strategyHint: "يقرأ Ask Helix هذه اللوحة وبحوثك الأخيرة وقاعدة المعرفة، ويكتب الخطوات التي تجرّبها.",
    strategyButton: "اكتب مذكرة الاستراتيجية",
    strategyBusy: "جارٍ الكتابة…",
    strategyFailed: "تعذّرت كتابة المذكرة الآن.",
    strategyLocked: "Ask Helix ضمن باقتي Growth وPro.",
    movesWhy: "لماذا",
    movesHow: "كيف",
    watch: "راجع الأسبوع القادم",
    basedOn: "مبني على",
    kb: "قاعدة المعرفة",
    written: (d) => `كُتبت ${d}`,
    askMore: "اسأل Helix عن هذا المنافس",
    refresh: "اكتبها من جديد",
    weeklyHint: "يصلك أيضاً ملخص أسبوعي لكل المراقبات في الإشعارات.",
  },
}

const BAND_TONE = { quiet: "text-text-muted", light: "text-sky-300", active: "text-amber-300", aggressive: "text-rose-300" }

export function dayLabel(iso) {
  return iso ? String(iso).slice(0, 10) : ""
}

function Delta({ row, c }) {
  const sign = row.change > 0 ? "+" : ""
  return (
    <div className="rounded-lg border border-border bg-surface p-3">
      <p className="text-xs text-text-muted">{row.label}</p>
      <p className="mt-1 text-2xl font-semibold text-text tabular-nums">{row.this_week}</p>
      <p className="text-xs text-text-faint tabular-nums">{row.last_week} {c.vsLast} ({sign}{row.change})</p>
    </div>
  )
}

function Trend({ weekly, c }) {
  const max = Math.max(1, ...weekly.map((w) => w.launches))
  return (
    <div>
      <p className="text-xs text-text-muted">{c.trendNew}</p>
      <div className="mt-2 flex h-24 items-end gap-1" role="img" aria-label={`${c.trend}: ${weekly.map((w) => w.launches).join(", ")}`}>
        {weekly.map((w) => (
          <div key={w.week_start} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${w.week_start}: ${w.launches}`}>
            <div className="w-full rounded-sm bg-accent/70" style={{ height: `${Math.max(w.launches ? 6 : 2, (w.launches / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-text-faint tabular-nums"><span>{weekly[0]?.week_start?.slice(5)}</span><span>{weekly[weekly.length - 1]?.week_start?.slice(5)}</span></div>
    </div>
  )
}

export function MonitorDashboardPage() {
  const { id } = useParams()
  const { lang } = useLanguage()
  const { user } = useAuth()
  const c = lang === "ar" ? DASH_COPY.ar : DASH_COPY.en
  const [state, setState] = useState({ status: "loading", data: null })
  const [strategy, setStrategy] = useState({ busy: false, error: "", note: null })

  const load = useCallback(async () => {
    try {
      const data = await monitorService.getDashboard(id)
      setState({ status: "ready", data })
      setStrategy((s) => ({ ...s, note: data.strategy }))
    } catch {
      setState({ status: "error", data: null })
    }
  }, [id])

  useEffect(() => { load() }, [load])

  async function writeStrategy() {
    setStrategy((s) => ({ ...s, busy: true, error: "" }))
    try {
      const note = await monitorService.writeStrategy(id, lang === "ar" ? "ar" : "en")
      setStrategy({ busy: false, error: "", note })
    } catch (err) {
      setStrategy((s) => ({ ...s, busy: false, error: err?.detail?.message || c.strategyFailed }))
    }
  }

  if (state.status === "loading") return <p role="status" className="p-6 text-sm text-text-muted">{c.loading}</p>
  if (state.status === "error" || !state.data) return <p role="alert" className="p-6 text-sm text-text-muted">{c.failed}</p>

  const d = state.data
  const sc = d.score
  const snap = d.snapshot
  const note = strategy.note
  const askHref = `/agent?monitor=${encodeURIComponent(d.monitor.id)}&name=${encodeURIComponent(d.monitor.name)}`
  const canAsk = d.can_generate_strategy || user?.feature_flags?.ask_helix === true

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-6 p-4 sm:p-6">
      <header className="flex flex-col gap-2">
        <Link to="/monitors" className="inline-flex w-fit items-center gap-1 text-xs text-text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {c.back}</Link>
        <h1 className="text-2xl font-semibold text-text" dir="auto">{d.monitor.name}</h1>
        <p className="text-xs text-text-muted" dir="auto">"{d.monitor.query}" · {d.monitor.cadence.replace("_", " ")}{d.monitor.status === "paused" ? " · paused" : ""}</p>
      </header>

      {d.state === "no_data" ? <p role="status" className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">{c.noData}</p> : null}
      {d.state === "baseline_only" ? <p role="status" className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">{c.baselineOnly}</p> : null}

      <section aria-label={c.scoreTitle} className="grid gap-5 rounded-xl border border-border bg-surface p-4 sm:p-5 md:grid-cols-[220px,1fr]">
        <div className="flex flex-col items-start gap-1">
          <p className="text-xs uppercase tracking-wide text-text-muted">{c.scoreTitle}</p>
          <p className="flex items-baseline gap-2"><span className="text-6xl font-semibold tabular-nums text-text" data-testid="score-total">{sc.total}</span><span className="text-sm text-text-muted">{c.outOf}</span></p>
          <p className={`text-sm font-semibold ${BAND_TONE[sc.band] || ""}`}>{c.bands[sc.band] || sc.band}</p>
          <p className="mt-2 text-xs leading-5 text-text-faint">{c.scoreNote}</p>
        </div>
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-text">{c.how}</h2>
          <ul className="mt-3 flex flex-col gap-3">
            {sc.parts.map((p) => (
              <li key={p.key} className="min-w-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm text-text">{p.label}</span>
                  <span className="text-sm tabular-nums text-text"><strong className="font-semibold">{p.points}</strong><span className="text-text-faint">/{p.max} {c.points}</span></span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent" style={{ width: `${(p.points / p.max) * 100}%` }} /></div>
                <p className="mt-1 text-[11px] leading-4 text-text-faint">{p.known ? `${p.value} ${p.unit}` : c.unknown} · {p.rule}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-label={c.stateTitle} className="grid gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-text">{c.stateTitle}</h2>
          <ul className="flex flex-col gap-2 text-sm leading-6 text-text-muted" dir="auto">{d.read_out.map((line) => <li key={line}>{line}</li>)}</ul>
          {snap.landing_domains?.length ? <p className="text-xs text-text-faint" dir="ltr">{c.landing}: {snap.landing_domains.map((x) => `${x.domain} (${x.ads})`).join(", ")}</p> : null}
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-text">{c.week}</h2>
          <div className="grid grid-cols-2 gap-3">
            <Delta row={{ ...d.week.launches, label: c.newAds }} c={c} />
            <Delta row={{ ...d.week.stopped, label: c.stopped }} c={c} />
          </div>
          <p className="text-xs text-text-faint">{c.weeklyHint}</p>
        </div>
      </section>

      {d.recommendations?.length ? (
        <section aria-label={c.adviceTitle} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-text">{c.adviceTitle}</h2>
          <p className="text-xs text-text-faint">{c.adviceNote}</p>
          <ol className="grid gap-3 md:grid-cols-2">
            {d.recommendations.map((r) => (
              <li key={r.key} className="min-w-0 rounded-lg border border-border bg-surface p-4">
                <p className="text-sm font-semibold text-text">{r.title[lang] || r.title.en}</p>
                <p className="mt-1 text-xs leading-5 text-text-muted">{r.why[lang] || r.why.en}</p>
                <p className="mt-3 text-[11px] text-text-faint">{c.evidence}</p>
                <ul className="mt-1 flex flex-col gap-1">
                  {r.ads.map((a, i) => (
                    <li key={a.creative_id || i} className="flex justify-between gap-3 text-xs text-text">
                      <span className="min-w-0 truncate" dir="auto">{a.text || "—"}</span>
                      {a.days_seen != null ? <span className="shrink-0 text-text-faint">{c.days(a.days_seen)}</span> : null}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          {d.local_signals?.length ? (
            <p className="text-xs text-text-muted">{c.signals}: {d.local_signals.map((s) => `${s.label[lang] || s.label.en} (${s.ads}/${s.of})`).join(" · ")}</p>
          ) : null}
        </section>
      ) : null}

      <section aria-label={c.trend} className="rounded-xl border border-border bg-surface p-4"><Trend weekly={d.weekly} c={c} /></section>

      {d.top_ads.length ? (
        <section aria-label={c.topAds} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-text">{c.topAds}</h2>
          <p className="text-xs text-text-faint">{c.topNote}</p>
          <ul className="flex flex-col gap-2">
            {d.top_ads.map((a, i) => (
              <li key={i} className="rounded-lg border border-border p-3">
                <p className="text-sm font-medium text-text" dir="auto">{a.headline || a.body || "—"}</p>
                {a.headline && a.body ? <p className="mt-1 line-clamp-2 text-xs text-text-muted" dir="auto">{a.body}</p> : null}
                <p className="mt-1 text-[11px] text-text-faint">{c.days(a.days_seen)} · {a.format || "—"}{a.cta ? ` · ${a.cta}` : ""}{a.landing_domain ? ` · ${a.landing_domain}` : ""}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-label={c.strategyTitle} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-text">{c.strategyTitle}</h2>
          {canAsk ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link to={askHref} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-text hover:bg-surface-2"><MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> {c.askMore}</Link>
              <button type="button" onClick={writeStrategy} disabled={strategy.busy || d.state === "no_data"} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-60">
                {strategy.busy ? c.strategyBusy : note ? c.refresh : c.strategyButton}
              </button>
            </div>
          ) : null}
        </div>
        {!canAsk ? <p className="text-xs text-text-muted">{c.strategyLocked}</p> : !note ? <p className="text-xs text-text-muted">{c.strategyHint}</p> : null}
        {strategy.error ? <p role="alert" className="text-xs text-rose-300">{strategy.error}</p> : null}
        {note ? (
          <div className="flex flex-col gap-4" dir="auto">
            <p className="text-[15px] leading-7 text-text">{note.position}</p>
            <ol className="flex flex-col gap-3">
              {note.moves.map((m, i) => (
                <li key={i} className="rounded-lg border border-border p-3">
                  <p className="text-sm font-semibold text-text">{i + 1}. {m.title}</p>
                  {m.why ? <p className="mt-1 text-xs leading-5 text-text-muted"><strong className="font-medium text-text">{c.movesWhy}:</strong> {m.why}</p> : null}
                  {m.how ? <p className="mt-1 text-xs leading-5 text-text-muted"><strong className="font-medium text-text">{c.movesHow}:</strong> {m.how}</p> : null}
                </li>
              ))}
            </ol>
            {note.watch?.length ? <p className="text-xs text-text-muted"><strong className="font-medium text-text">{c.watch}:</strong> {note.watch.join(" · ")}</p> : null}
            <p className="text-[11px] text-text-faint">
              {note.based_on?.query ? `${c.basedOn}: "${note.based_on.query}"` : ""}
              {note.based_on?.recent_searches?.length ? ` · ${note.based_on.recent_searches.map((q) => `@${q}`).join(" ")}` : ""}
              {note.based_on?.kb?.length ? ` · ${c.kb}: ${note.based_on.kb.map((k) => k.title).join(", ")}` : ""}
              {note.created_at ? ` · ${c.written(dayLabel(note.created_at))}` : ""}
            </p>
          </div>
        ) : null}
      </section>
    </div>
  )
}

export default MonitorDashboardPage
