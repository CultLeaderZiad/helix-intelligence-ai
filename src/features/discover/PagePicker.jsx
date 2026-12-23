import { useW8Copy } from "@/i18n/w8Product"
import { useLanguage } from "@/context/LanguageContext"
import { Button } from "@/components/ui/Button"

/** Says that an Arabic search also ran in English, and with which words. */
export function AlsoSearched({ text }) {
  const { lang } = useLanguage()
  if (!text) return null
  return (
    <p role="status" className="border-b border-border px-4 py-2 text-xs text-text-muted">
      {lang === "ar" ? "بحثنا أيضاً بالإنجليزية عن" : "Also searched in English for"} <bdi className="font-semibold text-text">{text}</bdi>
    </p>
  )
}

/** The advertiser pages seen in the results. Picking one searches exactly that page. */
export function PagePicker({ pages, disabled = false, onPick }) {
  const w8 = useW8Copy()
  if (!pages?.length) return null
  return (
    <div className="border-b border-border px-4 py-2" role="group" aria-label={w8.pagePickerTitle} data-testid="page-picker">
      <p className="text-xs text-text-muted">{w8.pagePickerTitle}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {pages.map((page) => (
          <Button key={page.page_id} size="xs" variant="outline" disabled={disabled} onClick={() => onPick(page)}>
            <bdi>{page.name}</bdi>
            <span className="text-text-faint">{w8.pagePickerAds(page.ads)}</span>
          </Button>
        ))}
      </div>
    </div>
  )
}
