/**
 * The search the user started and has not seen the result of yet.
 *
 * It outlives the Discover page, so leaving (or reloading) neither stops the
 * search nor loses it: the page picks it up again when it opens. `pending` is
 * the submit request itself, for someone who leaves before the job ID arrives.
 */
const KEY = "helix_active_search"

/** @type {{ promise: Promise<any>, params: object, sessionToken: string | null, abort: () => void } | null} */
let pending = null

export function readActiveSearch() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) || "null")
    return saved?.jobId ? saved : null
  } catch {
    return null
  }
}

export function saveActiveSearch(jobId, params) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ jobId, params }))
  } catch {
    /* storage can be blocked: the search still runs on the server */
  }
}

/** Forget one job, or whatever is stored when no ID is given. */
export function clearActiveSearch(jobId) {
  if (jobId && readActiveSearch()?.jobId !== jobId) return
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    /* nothing stored */
  }
}

export const getPendingSubmit = () => pending
export function setPendingSubmit(next) {
  pending = next
}

if (typeof window !== "undefined") {
  window.addEventListener("helix:session-clearing", () => {
    pending = null
    clearActiveSearch()
  })
}
