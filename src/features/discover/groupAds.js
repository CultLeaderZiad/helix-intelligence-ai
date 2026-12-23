/**
 * An advertiser often runs one ad many times (other audiences, other media,
 * other landing pages). The API returns every ad and marks the ones sharing
 * copy with a `concept_id`; Discover shows each concept once, with its
 * versions inside. Nothing is dropped, only collapsed.
 */
function conceptKey(ad) {
  if (ad.concept_id) return `concept:${ad.concept_id}`
  // Searches stored before concept ids existed: same advertiser, same words.
  const copy = `${ad.headline ?? ""}\n${ad.body ?? ""}`.trim().toLowerCase()
  return copy ? `copy:${ad.page_id || ad.brand_name || ad.brand_id || ""}:${copy}` : `id:${ad.id}`
}

/**
 * @param {Array<any>} items
 * @returns {Array<{key: string, lead: any, ads: Array<any>}>} in first-seen order
 */
export function groupAds(items = []) {
  const groups = new Map()
  for (const ad of items) {
    const key = conceptKey(ad)
    const group = groups.get(key)
    if (group) group.ads.push(ad)
    else groups.set(key, { key, lead: ad, ads: [ad] })
  }
  return [...groups.values()]
}

/** Index of the group holding this ad, or -1. */
export function groupIndexOf(groups, adId) {
  return adId ? groups.findIndex((g) => g.ads.some((ad) => ad.id === adId)) : -1
}
