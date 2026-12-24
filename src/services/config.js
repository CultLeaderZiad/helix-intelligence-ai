/**
 * API location and client polling limits.
 *
 * Local development uses the same-origin Vite proxy (/api -> 127.0.0.1:8000).
 * Deployed builds (Vercel production and previews) call the Render API by its
 * absolute HTTPS URL from .env.production or the Vercel env. Unclassified
 * production-mode builds use production origin rules. There is no mock data
 * source: every service talks to the FastAPI backend.
 */

import { resolveApiBaseUrl } from "./origin.js"

const env = import.meta.env

export const API_BASE_URL = resolveApiBaseUrl(
  env.VITE_API_BASE_URL,
  env.VITE_ENVIRONMENT,
  env.PROD === true
)

/** How often the client polls a running job. */
export const JOB_POLL_INTERVAL_MS = 400

/**
 * Ceiling on how long the client polls one job before treating it as stalled.
 *
 * Reaching it cancels the job, so it must stay above the server's own limit
 * (DISCOVER_JOB_DEADLINE_S, 10 minutes). Otherwise the page would stop a slow
 * search that the server is still willing to finish.
 */
export const JOB_POLL_TIMEOUT_MS = 660000
