# Free worker: the jobs loop inside the API process

Searches (Discover jobs) and monitor runs take 30–150 s, so the API queues
them in `work_items` and a jobs worker runs them. Render's free plan has no
background workers, so W8 can run the same loop **inside the API process**.

## How to turn it on

Pause the overdue monitors first (`docs/w8/pause-monitors.sql`). The scheduler
calls `tick()` as soon as this loop starts, and the live branch has 3 active
daily monitors that are already due. `HELIX_DISPATCH_INLINE` is not read by
the code on `main` at `5b45806` (the name does not occur in that commit), so
setting it does not change the process that is running today. W8 still requires
it false in production.

1. API service environment, on the same **Save, rebuild and deploy** as the new commit (`docs/w8/release-plan.md`):
   - `EMBEDDED_WORKER_ENABLED=true`
   - `HELIX_DISPATCH_INLINE=false` (required in production anyway; not a deploy-moment key, because `5b45806` ignores it)
2. Database, as the owner, once:
   `GRANT helix_worker TO helix_api_login;`
   - The worker claim policies admit members of `helix_worker` only while the
     loop has set `helix.worker_claim` for its transaction. API request
     handlers never set it.
   - Tenant rows stay under the normal per-workspace RLS.
3. Do not also run the standalone worker against the same database unless you
   want two loops. Two loops are safe, because claims use `SKIP LOCKED` and
   leases are fenced, but they're unnecessary.

Code:
- `app/services/job_runner.py`: the shared loop.
- `app/services/embedded_worker.py`: start/stop from the API lifespan.
- `workers/jobs/worker.py`: the unchanged standalone entry point.

## What is proven

| Behaviour | Proof |
|---|---|
| Job completion | `tests/test_w8_embedded_worker.py`; live on `w8-rehearsal` with the restricted API login and no separate worker: search claimed and finalized |
| Retry after an error | Test: first attempt raises, item requeued with backoff (`attempt_count` 1 → 2), then succeeds |
| Process dies mid-job | Test: loop killed while a job runs; row keeps `running` with the old lease; after the lease expires it is requeued, a new loop finishes it (attempt 2); stale completions from the old lease are fenced |
| API restarted with a queued job | Live: search submitted, API killed, restarted API finished it |
| Monitor scheduling | Test: scheduler ticks inside the loop; live: a new monitor ran within 10 s and got its next run time |

## Limits on a free host (read before relying on it)

Render's free web service **spins down after about 15 minutes without HTTP
traffic** and cold-starts (about 30–60 s) on the next request. The embedded
loop sleeps with it.

- **Queued searches wait while the service sleeps.** In practice a user is on
  the site when they search, so the service is awake. A search queued just
  before spin-down runs when the next request wakes it.
- **Scheduled monitors only run while the service is awake.** A missed monitor
  runs once at the next tick after wake-up. Missed periods are not backfilled.
- **A cron "wake-up" ping does not guarantee execution.**
  - The ping can fail or arrive late.
  - The cold start can exceed the pinger's timeout.
  - The service can spin down again before a long job finishes.
  - Render can restart free instances at any time.

  A ping (Cloudflare Workers cron trigger or cron-job.org hitting
  `/api/health` or `/api/monitors/tick` with `X-Cron-Secret`) only makes
  wake-ups likely.
- **Spin-down mid-job.** The job keeps its lease. After `WORK_LEASE_S` (120 s)
  the next awake loop requeues and reruns it, so provider records for that
  attempt are spent twice. If the job's own deadline passes while asleep,
  reconciliation marks it `timed_out` and refunds the user's credits.
- **Free instance hours.** About 750/month per workspace covers one always-on
  service, not two.

When there are paying users, move the loop to an always-on process: a paid
Render worker, or a small always-free VM. Run the standalone
`workers/jobs/worker.py` there and set `EMBEDDED_WORKER_ENABLED=false`. No
code changes are needed.

## Idle backoff and scale-to-zero (Nov 2026)

Neon's free plan has 100 CU-hours a month and suspends a compute after 5 minutes
with no queries. A worker that polls every 2 s, a reconciler every 60 s and a
platform health probe every 5 s kept the compute awake 24/7 (about 180 CU-hours
a month at 0.25 CU), which would exhaust the quota mid-month.

What the code does now:

| Piece | Behaviour | Setting (default) |
|---|---|---|
| Worker poll | Doubles after every empty poll: 2 s, 4 s, 8 s … up to the cap. Any claimed item resets it to 2 s. | `WORKER_IDLE_MAX_S` (1800) |
| Recently busy | For a while after the last claimed item the cap is short, so retries and follow-up items start quickly. | `WORKER_ACTIVE_MAX_S` (15), `WORKER_ACTIVE_WINDOW_S` (600) |
| New work | `enqueue_work_item` calls `job_runner.wake()`: an idle embedded loop polls at once, so a Discover search still starts within about a second. | – |
| Reconciler and monitor scheduler | While the worker is idle they wait for its next poll (`align_with_worker`), so an idle process touches the database in one short burst per poll instead of on three separate timers. Monitors (daily or weekly) can therefore start up to `WORKER_IDLE_MAX_S` late. | `MONITOR_SCHEDULER_INTERVAL_S` (300, still the minimum) |
| `/api/health` | Reuses a successful database check for `HEALTH_DB_CACHE_S`; failures are never cached and `X-Admin-Secret` diagnostic requests always check for real. The response shape is unchanged. After a manual migration the reported revision can lag by up to that long (or until the next deploy). | `HEALTH_DB_CACHE_S` (900) |
| `/api/health/live` | No database at all. Use it for the platform health check and any external pinger. Both health routes answer `HEAD`. | – |

`worker.last_poll_seconds_ago` in `/api/health` can now be as large as
`WORKER_IDLE_MAX_S` on an idle service; that is expected, not a stuck worker.

Limits: `wake()` is in-process. A standalone worker (`workers/jobs/worker.py`)
only sees new work on its next poll, so set `WORKER_IDLE_MAX_S` low (e.g. 10)
for that deployment. The database only idles if nothing else queries it: point
Render's health check and every external pinger at `/api/health/live`.
