import { useEffect, useState } from "react"
import { Globe } from "lucide-react"
import { adminService } from "@/services"
import { useLanguage } from "@/context/LanguageContext"
import { adminMessage } from "@/i18n/adminMessages"

/** One switch for everyone: social and web search inside Ask Helix. */
export function SocialSearchSwitch() {
  const { lang } = useLanguage()
  const [state, setState] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    adminService.getSocialSearch()
      .then((next) => { if (live) setState(next) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [])

  async function toggle() {
    setBusy(true)
    setFailed(false)
    try {
      setState(await adminService.setSocialSearch(!state.enabled))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const on = state?.enabled === true
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex min-w-0 items-start gap-3">
        <Globe className="mt-0.5 h-5 w-5 shrink-0 text-indigo-400" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100">{adminMessage(lang, "Social and web search in Ask Helix")}</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {adminMessage(lang, "Turn it on or off for every user. Set each user's daily number in the table below.")}
            {state ? ` ${adminMessage(lang, "Default: {count} a day per user.", { count: state.default_per_day })}` : ""}
          </p>
          {state && !state.available ? (
            <p className="mt-1 text-xs text-amber-300">{adminMessage(lang, "Not available yet: the search key is missing on the server.")}</p>
          ) : null}
          {failed ? <p role="alert" className="mt-1 text-xs text-rose-300">{adminMessage(lang, "Could not load or save this setting. Try again.")}</p> : null}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={adminMessage(lang, "Social and web search in Ask Helix")}
        disabled={!state || busy}
        onClick={toggle}
        className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-xs font-semibold transition disabled:opacity-50 ${
          on ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300" : "border-slate-700 bg-slate-800 text-slate-300"
        }`}
      >
        <span className={`h-2 w-2 rounded-full ${on ? "bg-emerald-400" : "bg-slate-500"}`} aria-hidden="true" />
        {adminMessage(lang, on ? "On for everyone" : "Off for everyone")}
      </button>
    </section>
  )
}

/** One user's searches a day. An empty box goes back to the default; 0 turns it off for this user.
 * @param {{ user: any, onSaved?: () => any }} props */
export function SocialLimitCell({ user, onSaved }) {
  const { lang } = useLanguage()
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const saved = user.social_limit ?? ""
  const value = draft ?? String(saved)
  const valid = value === "" || (/^\d{1,3}$/.test(value) && Number(value) <= 200)

  async function save(event) {
    event.preventDefault()
    if (!valid || draft === null) return
    setBusy(true)
    setFailed(false)
    try {
      await adminService.setUserSocialLimit(user.id, value === "" ? null : Number(value))
      await onSaved?.()
      setDraft(null)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          inputMode="numeric"
          dir="ltr"
          value={value}
          onChange={(event) => setDraft(event.target.value.trim())}
          aria-label={adminMessage(lang, "Searches a day for {email}", { email: user.email })}
          aria-invalid={!valid}
          className="w-14 rounded border border-slate-800 bg-slate-950 px-2 py-1 text-center font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none aria-[invalid=true]:border-rose-500"
        />
        {draft !== null && draft !== String(saved) ? (
          <button type="submit" disabled={busy || !valid} className="rounded bg-indigo-500 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50">
            {adminMessage(lang, "Save")}
          </button>
        ) : null}
      </div>
      <span className="whitespace-nowrap text-[11px] text-slate-500">
        {adminMessage(lang, "{count} used today", { count: user.social_used_today ?? 0 })} · {adminMessage(lang, user.social_limit_custom ? "Custom" : "Default")}
      </span>
      {!valid ? <span role="alert" className="text-[11px] text-rose-300">{adminMessage(lang, "Use a number from 0 to 200, or leave it empty for the default.")}</span> : null}
      {failed ? <span role="alert" className="text-[11px] text-rose-300">{adminMessage(lang, "Could not load or save this setting. Try again.")}</span> : null}
    </form>
  )
}
