import { useState } from "react"
import { cn } from "@/lib/utils"

/** The still image of an ad, or null when the ad has none. */
export function adStill(ad) {
  return ad?.thumbnail_url || (ad?.format === "image" ? ad?.media_url : null) || null
}

/** Ad image. Meta's image links expire, so a failed load shows `fallback` instead. */
export function AdImage({ src, alt = "", className = "", fallback = null }) {
  const [failedSrc, setFailedSrc] = useState(null)
  if (!src || failedSrc === src) return fallback
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(src)}
      className={cn("h-full w-full", className)}
    />
  )
}
