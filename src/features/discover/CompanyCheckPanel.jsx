import { useEffect, useState } from "react"
import { ExternalLink } from "lucide-react"
import discoverService from "@/services/api/discoverService.api"
import { useLanguage } from "@/context/LanguageContext"

export const COMPANY_COPY = {
  en: {
    title: "About this company",
    hint: "Reads the company's own public site: who they are, whether they run ads, and whether the site is ready for Google and AI assistants.",
    run: "Check the company",
    loading: "Reading the site…",
    failed: "The check could not run.",
    adsFound: (n) => `Meta ads found for this search: ${n}`,
    noAds: "No Meta ads were found. The company may not advertise on Meta, or may use another name. The links below open the other ad libraries.",
    social: "Accounts on their site",
    seo: "Search (SEO)",
    geo: "AI assistants (GEO)",
    elsewhere: "Check other ad libraries",
    status: { ok: "Found", missing: "Missing", unknown: "Not checked" },
    fix: "What to do",
    cached: "Saved result, refreshed weekly",
    needsSite: "Paste the company's website into the search box to check its site.",
  },
  ar: {
    title: "عن هذه الشركة",
    hint: "يقرأ موقع الشركة العام: من هي، وهل تعلن، وهل موقعها جاهز لجوجل ومساعدي الذكاء الاصطناعي.",
    run: "افحص الشركة",
    loading: "جارٍ قراءة الموقع…",
    failed: "تعذّر تشغيل الفحص.",
    adsFound: (n) => `إعلانات ميتا التي وُجدت لهذا البحث: ${n}`,
    noAds: "لم نجد إعلانات على ميتا. قد لا تعلن الشركة على ميتا أو تستخدم اسماً آخر. الروابط التالية تفتح مكتبات الإعلانات الأخرى.",
    social: "حسابات على موقعهم",
    seo: "البحث (SEO)",
    geo: "مساعدو الذكاء الاصطناعي (GEO)",
    elsewhere: "افحص مكتبات إعلانات أخرى",
    status: { ok: "موجود", missing: "ناقص", unknown: "لم يُفحص" },
    fix: "ما العمل",
    cached: "نتيجة محفوظة، تتجدد أسبوعياً",
    needsSite: "ألصق موقع الشركة في مربع البحث لفحص موقعها.",
  },
}

const TONE = { ok: "text-emerald-300", missing: "text-amber-300", unknown: "text-text-faint" }

function Checklist({ title, items, c }) {
  if (!items?.length) return null
  const found = items.filter((i) => i.status === "ok").length
  return (
    <div className="min-w-0">
      <h3 className="text-xs font-semibold text-text">{title} <span className="font-normal text-text-muted">({found}/{items.length})</span></h3>
      <ul className="mt-2 flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.key} className="text-xs">
            <p><span className={`font-semibold ${TONE[item.status] || ""}`}>{c.status[item.status] || item.status}</span> <span className="text-text-muted" dir="auto">{item.detail}</span></p>
            {item.fix ? <p className="mt-0.5 text-text-faint" dir="auto">{c.fix}: {item.fix}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Side check for a Discover search. It loads only when the user asks, because it costs one of the day's lookups.
 * `adCount` is the number of Meta ads the search already found, so "does this company advertise" comes from it.
 * @param {{ query: string, adCount: number | null }} props
 */
export function CompanyCheckPanel({ query, adCount }) {
  const { lang } = useLanguage()
  const c = lang === "ar" ? COMPANY_COPY.ar : COMPANY_COPY.en
  const [state, setState] = useState({ status: "idle", data: null, message: "" })

  useEffect(() => { setState({ status: "idle", data: null, message: "" }) }, [query])

  async function run() {
    setState({ status: "loading", data: null, message: "" })
    try {
      setState({ status: "done", data: await discoverService.companyCheck(query), message: "" })
    } catch (err) {
      setState({ status: "error", data: null, message: err?.detail?.message || err?.message || c.failed })
    }
  }

  if (!query || !query.trim()) return null
  const d = state.data
  return (
    <section aria-label={c.title} className="mx-4 my-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-text">{c.title}</h2>
          {state.status === "idle" ? <p className="mt-1 max-w-2xl text-xs text-text-muted">{c.hint}</p> : null}
        </div>
        {state.status === "idle" || state.status === "error" ? (
          <button type="button" onClick={run} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text hover:bg-surface-2">{c.run}</button>
        ) : null}
      </div>
      {state.status === "loading" ? <p role="status" className="mt-2 text-xs text-text-muted">{c.loading}</p> : null}
      {state.status === "error" ? <p role="alert" className="mt-2 text-xs text-rose-300">{state.message}</p> : null}
      {d ? (
        <div className="mt-3 flex flex-col gap-4">
          {typeof adCount === "number" ? (
            <p className="text-xs text-text" dir="auto">
              {c.adsFound(adCount)}
              {adCount === 0 ? <span className="mt-1 block text-text-muted">{c.noAds}</span> : null}
            </p>
          ) : null}
          {d.status === "ok" ? (
            <div className="flex flex-col gap-1 text-xs">
              <p className="text-sm font-medium text-text" dir="auto">{d.site_name || d.title || d.domain}</p>
              {d.description ? <p className="text-text-muted" dir="auto">{d.description}</p> : null}
              <a href={d.url} target="_blank" rel="noopener noreferrer" dir="ltr" className="inline-flex items-center gap-1 text-text underline">{d.domain} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>
              {Object.keys(d.social || {}).length ? (
                <p className="text-text-muted">{c.social}: {Object.entries(d.social).map(([name, href]) => (
                  <a key={name} href={href} target="_blank" rel="noopener noreferrer" className="me-3 text-text underline">{name}</a>
                ))}</p>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-text-muted" dir="auto">{d.message || c.needsSite}</p>
          )}
          {d.status === "ok" ? (
            <div className="grid gap-5 sm:grid-cols-2">
              <Checklist title={c.seo} items={d.seo} c={c} />
              <Checklist title={c.geo} items={d.geo} c={c} />
            </div>
          ) : null}
          {d.links?.length ? (
            <p className="text-xs text-text-muted">{c.elsewhere}: {d.links.map((l) => (
              <a key={l.key} href={l.url} target="_blank" rel="noopener noreferrer" className="me-3 text-text underline">{l.label}</a>
            ))}</p>
          ) : null}
          {d.cached ? <p className="text-[11px] text-text-faint">{c.cached}</p> : null}
        </div>
      ) : null}
    </section>
  )
}

export default CompanyCheckPanel
