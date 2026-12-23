import { useCallback, useEffect, useRef, useState } from "react"
import { creativeService } from "@/services"

/**
 * Which ads this user has saved, shared by the cards, the focus view and the
 * `s` shortcut so they never disagree. Starts from the newest saved ads on the
 * server; saving again an ad older than that page is harmless.
 */
export function useSavedAds({ enabled }) {
  const [savedIds, setSavedIds] = useState(() => new Set())
  const [savingId, setSavingId] = useState(null)
  const [failedId, setFailedId] = useState(null)
  const savedRef = useRef(savedIds)
  savedRef.current = savedIds
  const busy = useRef(false)
  /* Ads toggled here win over a saved list that was still loading. */
  const touched = useRef(new Set())

  useEffect(() => {
    if (!enabled) return undefined
    let live = true
    creativeService.getSavedCreatives({ page_size: 50 })
      .then((res) => {
        if (!live) return
        setSavedIds((prev) => {
          const next = new Set(prev)
          for (const ad of res?.items ?? []) if (!touched.current.has(ad.id)) next.add(ad.id)
          return next
        })
      })
      .catch(() => {})
    return () => { live = false }
  }, [enabled])

  /** @returns {Promise<"saved"|"removed"|"failed"|null>} null while another save is running */
  const toggleSave = useCallback(async (ad) => {
    if (busy.current) return null
    busy.current = true
    const wasSaved = savedRef.current.has(ad.id)
    setSavingId(ad.id)
    setFailedId(null)
    try {
      if (wasSaved) await creativeService.unsaveCreative(ad.id)
      else await creativeService.saveCreative(ad.id)
      touched.current.add(ad.id)
      setSavedIds((prev) => {
        const next = new Set(prev)
        if (wasSaved) next.delete(ad.id)
        else next.add(ad.id)
        return next
      })
      return wasSaved ? "removed" : "saved"
    } catch {
      setFailedId(ad.id)
      return "failed"
    } finally {
      busy.current = false
      setSavingId(null)
    }
  }, [])

  return { savedIds, savingId, failedId, toggleSave }
}
