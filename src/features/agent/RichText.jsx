import { Fragment } from "react"

/**
 * Renders the few markdown shapes an assistant answer uses (paragraphs, numbered and bulleted lists, **bold**,
 * *italic*, `code`, http links) as React nodes. It never builds HTML from the text, so nothing in an answer can
 * inject markup or script.
 */
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)]+)/g

export function renderInline(text) {
  const parts = String(text ?? "").split(INLINE).filter((p) => p !== "")
  return parts.map((part, i) => {
    if (/^\*\*[^*\n]+\*\*$/.test(part)) return <strong key={i} className="font-semibold text-text">{part.slice(2, -2)}</strong>
    if (/^`[^`\n]+`$/.test(part)) return <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.85em]">{part.slice(1, -1)}</code>
    if (/^\*[^*\n]+\*$/.test(part)) return <em key={i}>{part.slice(1, -1)}</em>
    const link = part.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/)
    if (link) return <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer" className="underline">{link[1]}</a>
    if (/^https?:\/\/\S+$/.test(part)) return <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline" dir="ltr">{part}</a>
    return <Fragment key={i}>{part}</Fragment>
  })
}

/** @typedef {{ type: "p" | "ul" | "ol" | "h", text?: string, items?: string[], start?: number }} Block */

/**
 * Groups lines into blocks: { type: "p" | "ul" | "ol" | "h", items | text }. Pure, exported for tests.
 * @returns {Block[]}
 */
export function parseBlocks(text) {
  /** @type {Block[]} */
  const blocks = []
  /** @type {Block | null} */
  let list = null
  const flush = () => { if (list) { blocks.push(list); list = null } }
  for (const raw of String(text ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim()
    if (!line) { flush(); continue }
    const heading = line.match(/^#{1,4}\s+(.*)$/)
    const bullet = line.match(/^[-*•]\s+(.*)$/)
    const numbered = line.match(/^(\d+)[.)]\s+(.*)$/)
    if (heading) { flush(); blocks.push({ type: "h", text: heading[1] }) }
    else if (bullet) { if (!list || list.type !== "ul") { flush(); list = { type: "ul", items: [] } } list.items.push(bullet[1]) }
    else if (numbered) { if (!list || list.type !== "ol") { flush(); list = { type: "ol", start: Number(numbered[1]), items: [] } } list.items.push(numbered[2]) }
    else { flush(); const last = blocks[blocks.length - 1]; if (last && last.type === "p") last.text += " " + line; else blocks.push({ type: "p", text: line }) }
  }
  flush()
  return blocks
}

export function RichText({ text, className = "" }) {
  return (
    <div className={`flex flex-col gap-3 text-[15px] leading-7 text-text ${className}`} dir="auto">
      {parseBlocks(text).map((b, i) => {
        if (b.type === "h") return <h3 key={i} className="mt-3 text-base font-semibold leading-6 text-text first:mt-0">{renderInline(b.text)}</h3>
        if (b.type === "ul") return <ul key={i} className="ms-5 flex list-disc flex-col gap-2.5 marker:text-accent">{b.items.map((it, j) => <li key={j}>{renderInline(it)}</li>)}</ul>
        if (b.type === "ol") return <ol key={i} start={b.start} className="ms-5 flex list-decimal flex-col gap-2.5 marker:font-semibold marker:text-accent">{b.items.map((it, j) => <li key={j}>{renderInline(it)}</li>)}</ol>
        return <p key={i}>{renderInline(b.text)}</p>
      })}
    </div>
  )
}

export default RichText
