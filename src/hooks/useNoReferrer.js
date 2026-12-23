import { useLayoutEffect, useState } from "react"

const DEFAULT_POLICY = "strict-origin-when-cross-origin"

/**
 * Meta's video server refuses requests that say which site they come from, and
 * <video> has no referrerPolicy attribute, so the page's own policy is switched
 * while an ad video is open. Returns true once it is safe to load the video.
 */
export function useNoReferrer(active) {
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    if (!active) return undefined
    let meta = document.head.querySelector('meta[name="referrer"]')
    if (!meta) {
      meta = document.createElement("meta")
      meta.setAttribute("name", "referrer")
      document.head.append(meta)
    }
    meta.setAttribute("content", "no-referrer")
    setReady(true)
    return () => {
      // removing the tag would leave the old policy in force, so set it back instead
      meta.setAttribute("content", DEFAULT_POLICY)
      setReady(false)
    }
  }, [active])

  return active && ready
}
