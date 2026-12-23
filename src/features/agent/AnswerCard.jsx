import { useEffect, useRef, useState } from "react"
import { BookOpen, Check, Copy, ExternalLink, Megaphone, Sparkles } from "lucide-react"
import { formatCompact } from "@/lib/format"
import { RichText } from "./RichText"

const CHANNELS = { tiktok: "TikTok", youtube: "YouTube", reddit: "Reddit", x: "X", web: "Web" }
const SHOWN = 4

/** One entry per thing cited: several parts of one guide count once, and only https links are followed. */
export function sourceCards(citations, c) {
  const seen = new Set()
  const cards = []
  for (const x of citations ?? []) {
    const url = /^https:\/\//.test(x.url || "") ? x.url : null
    const name = x.label || (x.type === "kb" ? c.sourceGuide : x.type === "ad" ? c.sourceAd : c.sourcePost)
    const key = x.type === "kb" ? `kb:${name}` : url || `${x.type}:${x.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const [channel, ...author] = x.type === "post" ? name.split(" · ") : []
    cards.push({
      key, url, name, type: x.type, excerpt: x.excerpt || "",
      kind: CHANNELS[channel] || (x.type === "kb" ? c.sourceGuide : x.type === "ad" ? c.sourceAd : c.sourcePost),
      title: CHANNELS[channel] ? author.join(" · ") || CHANNELS[channel] : name,
      stats: [[x.views, c.views], [x.likes, c.likes], [x.comments, c.comments]].filter(([n]) => typeof n === "number" && n > 0),
    })
  }
  return cards
}

function Source({ card }) {
  const Icon = card.type === "kb" ? BookOpen : card.type === "ad" ? Megaphone : ExternalLink
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-[11px] text-text-muted">
        <Icon className="size-3 shrink-0" aria-hidden="true" />
        <span className="shrink-0 font-semibold text-text">{card.kind}</span>
        {card.title !== card.kind ? <span className="min-w-0 truncate" dir="auto">{card.title}</span> : null}
      </span>
      {card.excerpt ? <span className="line-clamp-2 text-[13px] leading-5 text-text-muted" dir="auto">{card.excerpt}</span> : null}
      {card.stats.length ? (
        <span className="text-[11px] text-text-faint">{card.stats.map(([n, label]) => `${formatCompact(n)} ${label}`).join(" · ")}</span>
      ) : null}
    </>
  )
  const box = "flex h-full min-w-0 flex-col gap-1.5 rounded-xl bg-surface-2 px-3 py-2.5"
  return card.url ? (
    <a href={card.url} target="_blank" rel="noopener noreferrer nofollow" aria-label={card.name}
      className={`${box} outline-none transition hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-accent`}>{body}</a>
  ) : <div className={box}>{body}</div>
}

/** An assistant answer: the text, then its sources as cards, then anything to approve. `children` sits above the footer. */
export function AnswerCard({ answer, name, c, children }) {
  const [copied, setCopied] = useState(false)
  const [all, setAll] = useState(false)
  const timer = useRef(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const cards = sourceCards(answer.citations, c)

  async function copy() {
    try {
      await navigator.clipboard.writeText(answer.answer)
      setCopied(true)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    } catch { /* the browser refused; the text can still be selected */ }
  }

  return (
    <article className="flex min-w-0 flex-col gap-4">
      <RichText text={answer.answer} />
      {cards.length ? (
        <section aria-label={c.sources}>
          <h3 className="mb-2 text-xs font-medium text-text-muted">{c.sources}</h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {(all ? cards : cards.slice(0, SHOWN)).map((card) => <li key={card.key} className="min-w-0"><Source card={card} /></li>)}
          </ul>
          {cards.length > SHOWN && !all ? (
            <button type="button" onClick={() => setAll(true)} className="mt-2 text-xs text-text-muted underline hover:text-text">{c.moreSources(cards.length - SHOWN)}</button>
          ) : null}
        </section>
      ) : null}
      {children}
      <footer className="flex items-center gap-2 text-[11px] text-text-faint">
        <Sparkles className="size-3.5 text-accent" aria-hidden="true" />
        <span>{answer.assistant || name} · {c.label}</span>
        <button type="button" onClick={copy}
          className="ms-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs text-text-muted outline-none hover:bg-surface-2 hover:text-text focus-visible:ring-2 focus-visible:ring-accent">
          {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          <span aria-live="polite">{copied ? c.copied : c.copy}</span>
        </button>
      </footer>
    </article>
  )
}

export default AnswerCard
