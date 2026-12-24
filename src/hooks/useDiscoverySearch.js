import { useCallback, useEffect, useRef, useState } from "react"
import { discoverService } from "@/services"
import { getAccessToken } from "@/services/sessionStore"
import { JOB_POLL_INTERVAL_MS } from "@/services/config"
import { isJobTerminal } from "@/lib/constants"
import { pollDelay, useJobLifecycle } from "./useJobLifecycle"
import { clearActiveSearch, getPendingSubmit, readActiveSearch, saveActiveSearch, setPendingSubmit } from "./activeSearch"

export const PHASE = {
  IDLE: "idle",
  SUBMITTING: "submitting",
  RUNNING: "running",
  FETCHING_RESULTS: "fetching_results",
  READY: "ready",
  ERROR: "error",
  CANCELLING: "cancelling",
  CANCEL_ERROR: "cancel_error",
  CANCELLED: "cancelled",
  TIMED_OUT: "timed_out",
}

export function isServiceRestart(error) {
  return error?.kind === "service_restart"
}

const PAGE_SIZE = 20
const CANCELLING_STATUSES = new Set(["cancelling", "cancel_requested"])

function isTerminalStatus(status) {
  return isJobTerminal(status)
}

function isDocumentVisible() {
  return typeof document === "undefined" || document.visibilityState !== "hidden"
}

function jobFromResponse(response) {
  if (!response || typeof response !== "object") return null
  const job = response.job && typeof response.job === "object" ? response.job : response
  return typeof job.status === "string" ? job : null
}

/**
 * Result-view filters (longevity preset, text-rubric minimum) are applied by
 * the results endpoint to stored rows, unlike country which is search-time.
 * @param {{filters?: {min_days_active?: number, min_score?: number}} | null | undefined} params
 */
export function viewFilters(params) {
  return {
    min_days: Number(params?.filters?.min_days_active ?? 0) || 0,
    min_score: Number(params?.filters?.min_score ?? 0) || 0,
  }
}

/** The hook owns submission, sequential polling and result/refinement state. */
export function useDiscoverySearch() {
  const [phase, setPhase] = useState(PHASE.IDLE)
  const [job, setJob] = useState(null)
  const [results, setResults] = useState(null)
  const [error, setError] = useState(null)
  const [cancelError, setCancelError] = useState(null)
  const [lastParams, setLastParams] = useState(null)
  const activeJobId = useRef(null)
  const activeJobRef = useRef(null)
  const operationRef = useRef(0)
  const pollStateRef = useRef(null)
  const pollJobRef = useRef(null)
  const cancelRequestsRef = useRef(new Map())
  const lifecycle = useJobLifecycle()
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState(null)
  const loadingMoreRef = useRef(false)

  /**
   * @param {{signal: AbortSignal}} run
   * @param {string} jobId
   * @param {{page?: number, sort?: string, view?: {min_days?: number, min_score?: number}}} [options]
   */
  const fetchResults = useCallback(async (run, jobId, options = {}) => {
    const { page = 1, sort, view = {} } = options
    if (!lifecycle.isCurrent(run)) return
    setPhase(PHASE.FETCHING_RESULTS)
    try {
      const payload = await discoverService.getJobResults(jobId, {
        page, page_size: PAGE_SIZE, sort,
        min_days: view.min_days ?? 0, min_score: view.min_score ?? 0,
      }, { signal: run.signal })
      if (!lifecycle.isCurrent(run)) return
      setResults(payload)
      setPhase(PHASE.READY)
      clearActiveSearch(jobId)
    } catch (err) {
      if (!lifecycle.isCurrent(run)) return
      setError(err)
      setPhase(PHASE.ERROR)
    } finally {
      lifecycle.finish(run)
    }
  }, [lifecycle])

  function isCurrentContext(context) {
    const active = activeJobRef.current
    return Boolean(
      context && active &&
      active.jobId === context.jobId &&
      active.operationId === context.operationId &&
      operationRef.current === context.operationId
    )
  }

  function callServerCancel(context) {
    let sessionRequests = cancelRequestsRef.current.get(context.sessionToken)
    if (!sessionRequests) {
      sessionRequests = new Map()
      cancelRequestsRef.current.set(context.sessionToken, sessionRequests)
    }
    const pending = sessionRequests.get(context.jobId)
    if (pending) return pending
    if (typeof discoverService.cancelJob !== "function") {
      return Promise.reject(new Error("Server cancellation is unavailable"))
    }

    // Deliberately omit the search AbortSignal: aborting that request must not
    // abort the request that asks the worker to stop.
    let request
    try {
      request = Promise.resolve(discoverService.cancelJob(context.jobId))
    } catch (err) {
      request = Promise.reject(err)
    }
    const tracked = request.finally(() => {
      if (sessionRequests.get(context.jobId) === tracked) {
        sessionRequests.delete(context.jobId)
        if (sessionRequests.size === 0) {
          cancelRequestsRef.current.delete(context.sessionToken)
        }
      }
    })
    sessionRequests.set(context.jobId, tracked)
    return tracked
  }

  function finishTerminal(run, context, next, params) {
    context.status = next.status
    context.cancelRequested = false
    context.cancelFailed = false
    setJob(next)
    setCancelError(null)
    setError(null)

    if (next.status === "succeeded") {
      void fetchResults(run, context.jobId, { page: 1, sort: params.sort, view: viewFilters(params) })
      return
    }

    lifecycle.finish(run)
    pollStateRef.current = null
    clearActiveSearch(context.jobId)
    if (next.status === "failed") {
      setError(new Error(next.error ?? "Discovery job failed"))
      setPhase(PHASE.ERROR)
    } else if (next.status === "timed_out") {
      activeJobId.current = null
      setPhase(PHASE.TIMED_OUT)
    } else {
      activeJobId.current = null
      setPhase(PHASE.CANCELLED)
    }
  }

  function schedulePoll(state, delay) {
    lifecycle.schedule(state.run, () => {
      if (!isCurrentContext(state.context) || !lifecycle.isCurrent(state.run)) return
      if (!isDocumentVisible()) {
        state.waitingForVisible = true
        return
      }
      pollJobRef.current?.(state)
    }, delay)
  }

  function startPolling(run, context, params, delay = 0) {
    const state = {
      run,
      context,
      params,
      attempt: 0,
      inFlight: false,
      waitingForVisible: false,
    }
    pollStateRef.current = state
    if (delay > 0) schedulePoll(state, delay)
    else pollJobRef.current?.(state)
  }

  function startOperation(context, onTimeout) {
    const operationId = ++operationRef.current
    const nextContext = { ...context, operationId }
    activeJobRef.current = nextContext
    setLoadMoreError(null)
    const run = lifecycle.begin(() => onTimeout(nextContext))
    return run ? { run, context: nextContext } : null
  }

  function markCancellationUnconfirmed(context) {
    if (!isCurrentContext(context)) return
    context.cancelFailed = true
    setCancelError(new Error("The server has not confirmed a terminal outcome."))
    setPhase(PHASE.CANCEL_ERROR)
    pollStateRef.current = null
  }

  function requestCancellation(context, reason) {
    if (!isCurrentContext(context)) return
    if (getAccessToken() !== context.sessionToken) {
      const next = startOperation(context, markCancellationUnconfirmed)
      if (!next) return
      lifecycle.finish(next.run)
      pollStateRef.current = null
      setCancelError(new Error("The session that started this search is no longer active."))
      setPhase(PHASE.CANCEL_ERROR)
      return
    }

    const operation = startOperation(
      { ...context, cancelRequested: true, cancelFailed: false, cancelReason: reason },
      markCancellationUnconfirmed,
    )
    if (!operation) return
    const { run, context: current } = operation
    pollStateRef.current = null
    setCancelError(null)
    setError(null)
    setPhase(PHASE.CANCELLING)

    void (async () => {
      try {
        const response = await callServerCancel(current)
        if (!isCurrentContext(current) || !lifecycle.isCurrent(run)) return
        const returnedJob = jobFromResponse(response)
        if (returnedJob) {
          const next = {
            ...job,
            ...returnedJob,
            job_id: returnedJob.job_id ?? current.jobId,
          }
          setJob(next)
          current.status = next.status
          if (isTerminalStatus(next.status)) {
            finishTerminal(run, current, next, current.params)
            return
          }
          if (CANCELLING_STATUSES.has(next.status)) current.cancelRequested = true
        }
        current.cancelFailed = false
        setPhase(PHASE.CANCELLING)
        startPolling(run, current, current.params)
      } catch (err) {
        if (!isCurrentContext(current) || !lifecycle.isCurrent(run)) return
        current.cancelRequested = false
        current.cancelFailed = true
        setCancelError(err)
        setPhase(PHASE.CANCEL_ERROR)
        startPolling(run, current, current.params)
      }
    })()
  }

  function onJobDeadline(operationId) {
    if (operationRef.current !== operationId) return
    const context = activeJobRef.current
    if (context?.operationId === operationId) {
      if (isTerminalStatus(context.status)) {
        setCancelError(null)
        setPhase(PHASE.TIMED_OUT)
      } else if (context.cancelRequested) {
        markCancellationUnconfirmed(context)
      } else {
        requestCancellation(context, "client_timeout")
      }
      return
    }

    setCancelError(new Error("The request timed out before a job ID was received."))
    setPhase(PHASE.TIMED_OUT)
  }

  function pollJob(state) {
    if (
      state.inFlight ||
      !isCurrentContext(state.context) ||
      !lifecycle.isCurrent(state.run)
    ) return
    if (!isDocumentVisible()) {
      state.waitingForVisible = true
      return
    }
    if (getAccessToken() !== state.context.sessionToken) {
      markCancellationUnconfirmed(state.context)
      lifecycle.finish(state.run)
      return
    }

    state.waitingForVisible = false
    state.inFlight = true
    void (async () => {
      try {
        const next = await discoverService.getJobStatus(state.context.jobId, {
          signal: state.run.signal,
        })
        if (!isCurrentContext(state.context) || !lifecycle.isCurrent(state.run)) return
        state.context.status = next.status
        if (CANCELLING_STATUSES.has(next.status)) state.context.cancelRequested = true
        setJob(next)
        if (isTerminalStatus(next.status)) {
          finishTerminal(state.run, state.context, next, state.params)
          return
        }

        setPhase(
          state.context.cancelFailed
            ? PHASE.CANCEL_ERROR
            : state.context.cancelRequested
              ? PHASE.CANCELLING
            : PHASE.RUNNING,
        )
        state.attempt += 1
        schedulePoll(state, pollDelay(state.attempt, JOB_POLL_INTERVAL_MS))
      } catch (err) {
        if (!isCurrentContext(state.context) || !lifecycle.isCurrent(state.run)) return
        if (state.context.cancelRequested) {
          state.context.cancelFailed = true
          setCancelError(err)
          setPhase(PHASE.CANCEL_ERROR)
        } else {
          setError(err)
          setPhase(PHASE.ERROR)
        }
        lifecycle.finish(state.run)
        pollStateRef.current = null
      } finally {
        state.inFlight = false
      }
    })()
  }
  pollJobRef.current = pollJob

  useEffect(() => {
    function onVisibilityChange() {
      if (!isDocumentVisible()) return
      const state = pollStateRef.current
      if (state?.waitingForVisible && !state.inFlight) {
        state.waitingForVisible = false
        pollJobRef.current?.(state)
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => document.removeEventListener("visibilitychange", onVisibilityChange)
  }, [])

  // Leaving the page only stops the polling. The job keeps running on the
  // server, and opening the page again follows it from where it is.
  useEffect(() => {
    const submitting = getPendingSubmit()
    if (submitting && submitting.sessionToken === getAccessToken()) {
      followSubmit(submitting)
      return
    }
    const saved = readActiveSearch()
    if (saved) void resume(saved)
  }, [])

  async function resume({ jobId, params }) {
    const operationId = ++operationRef.current
    const sessionToken = getAccessToken()
    const run = lifecycle.begin(() => onJobDeadline(operationId))
    if (!run) return
    setLastParams(params)
    setPhase(PHASE.RUNNING)
    try {
      const next = await discoverService.getJobStatus(jobId, { signal: run.signal })
      if (!lifecycle.isCurrent(run)) return
      follow(run, operationId, sessionToken, params, { ...next, job_id: next.job_id ?? jobId })
    } catch (err) {
      if (!lifecycle.isCurrent(run)) return
      lifecycle.finish(run)
      // Gone, or another account's job: forget it. Anything else may pass, so keep it for next time.
      if (err?.status === 404 || err?.status === 403) {
        clearActiveSearch(jobId)
        setPhase(PHASE.IDLE)
        return
      }
      const context = { jobId, sessionToken, operationId, status: "running", params, cancelRequested: false, cancelFailed: false, cancelReason: null }
      activeJobRef.current = context
      activeJobId.current = jobId
      setError(err)
      setPhase(PHASE.ERROR)
    }
  }

  function follow(run, operationId, sessionToken, params, created) {
    const context = {
      jobId: created.job_id,
      sessionToken,
      operationId,
      status: created.status ?? "queued",
      params,
      cancelRequested: CANCELLING_STATUSES.has(created.status),
      cancelFailed: false,
      cancelReason: null,
    }
    activeJobRef.current = context
    activeJobId.current = created.job_id
    setJob(created)
    if (isTerminalStatus(context.status)) {
      finishTerminal(run, context, created, params)
      return
    }
    setPhase(context.cancelRequested ? PHASE.CANCELLING : PHASE.RUNNING)
    startPolling(run, context, params, JOB_POLL_INTERVAL_MS)
  }

  function submit(params = {}) {
    const previous = activeJobRef.current
    if (previous && !isTerminalStatus(previous.status)) {
      requestCancellation(previous, "superseded")
      return
    }

    // The request has its own signal: leaving the page must not drop it.
    const controller = new AbortController()
    const sessionToken = getAccessToken()
    const submitting = {
      params,
      sessionToken,
      abort: () => controller.abort(),
      promise: null,
    }
    submitting.promise = discoverService.search(params, { signal: controller.signal })
      .then((created) => {
        if (controller.signal.aborted) {
          // Stopped while the server was creating it: stop the job as well.
          if (created?.job_id && getAccessToken() === sessionToken) {
            void callServerCancel({ jobId: created.job_id, sessionToken }).catch(() => {})
          }
        } else if (created?.job_id && getAccessToken() === sessionToken) {
          saveActiveSearch(created.job_id, params)
        }
        return created
      })
      .finally(() => {
        if (getPendingSubmit() === submitting) setPendingSubmit(null)
      })
    getPendingSubmit()?.abort()
    clearActiveSearch()
    setPendingSubmit(submitting)
    followSubmit(submitting)
  }

  function followSubmit(submitting) {
    const { params, sessionToken } = submitting
    const operationId = ++operationRef.current
    const run = lifecycle.begin(() => {
      submitting.abort()
      onJobDeadline(operationId)
    })
    if (!run) return
    activeJobRef.current = null
    activeJobId.current = null
    pollStateRef.current = null
    setError(null)
    setCancelError(null)
    setResults(null)
    setJob(null)
    setPhase(PHASE.SUBMITTING)
    setLastParams(params)

    submitting.promise.then((created) => {
      if (!lifecycle.isCurrent(run)) return
      follow(run, operationId, sessionToken, params, created)
    }, (err) => {
      if (!lifecycle.isCurrent(run)) return
      setError(err)
      setPhase(PHASE.ERROR)
      lifecycle.finish(run)
    })
  }

  /**
   * Re-read stored results with a new page, sort or view filter. Never
   * starts a new search, so it never spends credits.
   * @param {{page?: number, sort?: string, view?: {min_days?: number, min_score?: number}}} options
   */
  function refine({ page, sort, view }) {
    const jobId = activeJobId.current
    if (!jobId) return
    const context = activeJobRef.current
    if (!context || context.status !== "succeeded") return
    const run = lifecycle.begin(() => onJobDeadline(context.operationId))
    if (!run) return
    const base = lastParams ?? {}
    const nextParams = {
      ...base,
      sort: sort ?? base.sort,
      filters: view
        ? { ...(base.filters ?? {}), min_days_active: view.min_days ?? 0, min_score: view.min_score ?? 0 }
        : base.filters,
    }
    setLastParams(nextParams)
    setError(null)
    void fetchResults(run, jobId, { page, sort: nextParams.sort, view: viewFilters(nextParams) })
  }

  /**
   * W9-2 (D9): append the next page of stored results for infinite scroll.
   * Reads GET /discovery/jobs/{id}/results only, so it never starts a search
   * and never spends Metapi records. A refine or new search in the meantime
   * wins: the appended page is dropped if the results it extends changed.
   */
  async function loadMore() {
    const jobId = activeJobId.current
    const context = activeJobRef.current
    const base = results
    if (!jobId || !context || context.status !== "succeeded" || !base?.has_more || loadingMoreRef.current) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    setLoadMoreError(null)
    const params = lastParams ?? {}
    const view = viewFilters(params)
    try {
      const payload = await discoverService.getJobResults(jobId, {
        page: (base.page || 1) + 1, page_size: PAGE_SIZE, sort: params.sort,
        min_days: view.min_days, min_score: view.min_score,
      })
      if (activeJobId.current !== jobId) return
      setResults((prev) => {
        if (prev !== base) return prev
        const seen = new Set(prev.items.map((i) => i.id))
        return { ...payload, items: [...prev.items, ...(payload.items || []).filter((i) => !seen.has(i.id))] }
      })
    } catch (err) {
      // A failure for a job that is no longer shown must not block the new one.
      if (activeJobId.current === jobId) setLoadMoreError(err)
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }

  function cancel() {
    const context = activeJobRef.current
    if (context && !isTerminalStatus(context.status)) {
      requestCancellation(context, "user")
      return
    }

    if (context?.status === "succeeded" && phase === PHASE.FETCHING_RESULTS) {
      clearActiveSearch(context.jobId)
      operationRef.current += 1
      lifecycle.invalidate()
      pollStateRef.current = null
      activeJobRef.current = null
      activeJobId.current = null
      setPhase(PHASE.IDLE)
      setJob(null)
      setResults(null)
      setError(null)
      setCancelError(null)
      return
    }

    if (phase === PHASE.SUBMITTING) {
      getPendingSubmit()?.abort()
      setPendingSubmit(null)
      operationRef.current += 1
      lifecycle.invalidate()
      pollStateRef.current = null
      setPhase(PHASE.IDLE)
      setJob(null)
      setResults(null)
      setError(null)
      setCancelError(null)
    }
  }

  /** Put finished results away so the page can show a saved search. A running search is left alone. */
  function clearResults() {
    const context = activeJobRef.current
    // The refs also catch a search that started after this function was created.
    if (isBusy || getPendingSubmit() || (context && !isTerminalStatus(context.status))) return
    operationRef.current += 1
    lifecycle.invalidate()
    pollStateRef.current = null
    activeJobRef.current = null
    activeJobId.current = null
    setPhase(PHASE.IDLE)
    setJob(null)
    setResults(null)
    setError(null)
    setCancelError(null)
  }

  function retry() {
    const context = activeJobRef.current
    // The search itself worked: read its results again, never buy a second one.
    if (
      context?.status === "succeeded" &&
      (phase === PHASE.TIMED_OUT || phase === PHASE.ERROR) &&
      activeJobId.current
    ) {
      const run = lifecycle.begin(() => onJobDeadline(context.operationId))
      if (!run) return
      setCancelError(null)
      setError(null)
      void fetchResults(run, activeJobId.current, {
        page: 1,
        sort: lastParams?.sort,
        view: viewFilters(lastParams),
      })
      return
    }
    if (context && !isTerminalStatus(context.status)) {
      const operation = startOperation(context, nextContext => onJobDeadline(nextContext.operationId))
      if (!operation) return
      setError(null)
      if (operation.context.cancelFailed) {
        setPhase(PHASE.CANCEL_ERROR)
      } else if (operation.context.cancelRequested) {
        setPhase(PHASE.CANCELLING)
      } else {
        setPhase(PHASE.RUNNING)
      }
      startPolling(operation.run, operation.context, operation.context.params)
      return
    }
    if (lastParams) submit(lastParams)
  }

  const isBusy = [
    PHASE.SUBMITTING,
    PHASE.RUNNING,
    PHASE.FETCHING_RESULTS,
    PHASE.CANCELLING,
    PHASE.CANCEL_ERROR,
  ].includes(phase)

  return {
    phase,
    job,
    results,
    error,
    cancelError,
    lastParams,
    submit,
    clearResults,
    refine,
    loadMore,
    loadingMore,
    loadMoreError,
    cancel,
    retry,
    isBusy,
    isCancelling: phase === PHASE.CANCELLING,
    timedOut: phase === PHASE.TIMED_OUT,
  }
}
