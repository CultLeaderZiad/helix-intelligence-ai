# API contracts

The frontend talks only to the FastAPI backend through `src/services/api/*.api.js`
and `request()` in `src/services/http.js`, which throws a normalized
`ServiceError`. JSDoc shapes live in `src/services/contracts.js`. The live,
authoritative schema is `GET /api/openapi.json`.

All authenticated routes take `Authorization: Bearer <session token>`. There is
no API-key or third-party-token login (W8).

## 1. Access model

- Every new account without a paid plan gets a 7-day free trial: sign-up
  writes a time-limited access grant for `SIGNUP_TRIAL_FEATURES` that expires
  server-side after `SIGNUP_TRIAL_DAYS` (default 7; `0` turns the trial off).
  `GET /public/pricing` reports `trial_days`; the landing and pricing pages
  only promise a trial when it is above 0.
- Paid plans (Whop, off until `WHOP_*` is set): `POST /api/account/billing/checkout`
  `{plan_id}` (workspace owner only) returns `{checkout_url}`, a Whop checkout
  for the caller's workspace. `POST /api/webhooks/billing/whop` (no session;
  Standard Webhooks signature with `WHOP_WEBHOOK_SECRET`) turns membership
  events into an access grant that ends at the paid period end plus
  `WHOP_GRACE_HOURS`, and revokes it on `canceled`/`expired`.
  `GET /public/pricing` marks plans that can be bought with `checkout: true`.
- Otherwise, and after the trial ends, a workspace is **pending**: every
  feature flag is off until an administrator grants access.
- Grantable flags: `discover`, `swipe_files` (boards and share links),
  `monitors`, `team_accounts`.
- Credit and daily limits are enforced server-side by `assert_can_spend`.

| Status | `detail.code` | Meaning |
|---|---|---|
| 403 | `feature_disabled` | The workspace has no grant for that feature |
| 402 | `insufficient_credits` | Not enough credits; ask a workspace administrator |
| 429 | `daily_limit_reached` | Daily credit limit reached; resets 00:00 UTC |
| 429 | `rate_limited` | Too many requests from this client |
| 429 | `too_many_sign_in_attempts` | Sign-in for this email is locked after repeated wrong passwords (`Retry-After` set). Unknown emails get the same answer on the same attempt. A password reset ends the lock |
| 503 | `auth_rate_limiter_unavailable` | Auth limiter fault; auth fails closed |
| 503 | `discover_paused` | `DISCOVER_ENABLED=false`: new searches and monitor runs are refused; no credit is used |
| 422 | `query_too_long` | Discover search text over 300 characters |
| 429 | `daily_search_cap_reached` | The workspace started `DISCOVER_MAX_SEARCHES_PER_WORKSPACE_PER_DAY` searches today (cache hits and refunds do not change the count) |

## 2. Auth — `/api/auth`

| Method | Path | Notes |
|---|---|---|
| POST | `/sign-up` | Always `202 {"ok": true, "message": ...}`, no token, whether or not the email was registered. The client signs in next. Password 8–128 chars. |
| POST | `/sign-in` | Session response with `access_token`; wrong email or password is the same generic `401`. |
| GET | `/session` | Current user, workspace, `access_status`, effective `feature_flags`, credit fields. |
| POST | `/sign-out` (`/logout`) | Revokes all sessions for the user server-side. |
| POST | `/forgot-password`, `/reset-password` | Same public response for any email; single-use 30-minute token. |
| POST | `/session/onboarding/complete`, `/session/onboarding/restart` | Onboarding tour state. |

## 3. Discover — `/api/discovery` (flag `discover`)

| Method | Path | Notes |
|---|---|---|
| POST | `/jobs` | Start a search (`query`, `filters`, `query_language`). Runs through the durable `work_items` outbox and the jobs worker. `query` may be a brand or domain, a niche, a Facebook page id, or an Ad Library page link (`view_all_page_id`). With Metapi, a brand query first finds the advertiser page whose name is the brand (an exact-phrase keyword task of `METAPI_DISCOVER_RESOLVE_COUNT` ads, default 30, then once more through ended ads when no page matches and no status filter was chosen; monitors use `METAPI_RESOLVE_COUNT`, default 15) and then loads that page's own ads (a second task, which reserves its own slot under the daily provider cap); those ads skip the keyword relevance filter. If no page name matches, the keyword results are filtered as before. |
| GET | `/jobs` | Recent jobs, newest first; each row includes its `query`, so clients build search history from the server. |
| GET | `/drafts` | The caller's saved search drafts in the active workspace (`{items: [{id, title, query, notes, filters, job_id, created_at}]}`, `job_id` is the search whose results were saved, or null), newest first, at most 50. |
| POST | `/drafts` | Save a draft (`title`, `query` required, `notes`, `filters`, optional `job_id` of a finished search with ads in this workspace, else `404`). Only `country`, `min_days_active`, `min_score` are kept from `filters`. `201`; empty query `422`; over 50 drafts `409`. |
| DELETE | `/drafts/{id}` | Delete one of the caller's own drafts; anyone else's is `404`. |
| GET | `/jobs/{job_id}` | Status, stage, deadline, `failure_kind`. A job stopped by the global hard stop fails with `failure_kind` `discover_paused` or `provider_budget` and its credit is refunded. `page_candidates` lists the advertiser pages seen in the results (`{page_id, name, ads}`, best guess first); search a `page_id` to get only that page's ads. |
| POST | `/jobs/{job_id}/cancel` | Tenant-checked cancellation. |
| GET | `/stored-results?query=&max_age_days=` | W9-1. Latest finished search for `query` in the caller's workspace (JSON or Markdown). Never starts a search; 0 credits, 0 Metapi records. `max_age_days` > 0 only considers searches within that many days that found ads (the UI uses 7 to offer "View stored results (0 records)" before a paid run). JSON adds `job_id`, `searched_at`, `records_used: 0`. `404` if none. |
| GET | `/jobs/{job_id}/results` | Paginated creatives. `sort` = `days_active_desc` (default), `best_match` (page-name matches, then headline or landing site, then ads that only mention the words; each item carries `match` = `advertiser`, `headline`, `mention` or null), `first_seen_desc`, `composite_desc`, `hook_desc`, `impressions_desc`; anything else is `422`. Nulls sort last. Optional view filters on stored rows: `min_days` ∈ {30, 60, 90} (ads with an unknown run length are excluded and counted in `hidden_unknown_run_length`, never treated as 0) and `min_score` 0–10 (text-rubric minimum); other values are `422`. |

Scores (`hook`, `clarity`, `retention`, `composite`) are a **text rubric on a
0–10 scale**, not measured performance. `metrics.impressions_est` is the upper
bound of the range Meta's official Ad Library API reports and is `null` for
every other source; spend, CTR and engagement are `null` unless Meta reports them.

## Knowledge base (read-only) — `/api/knowledge-base`

Any signed-in user can read the enabled articles; editing stays admin-only under `/api/admin/knowledge-base`. `GET ""` returns `{items: [{id, title, version, updated_at}]}` (enabled documents only). `GET /search?q=` returns `{items: [{document_id, title, version, snippet}]}`. `GET /{id}` returns the article with its `text`; a disabled or missing article is `404`. The uploader, checksum and file name are never returned.

## Continue with Google — `POST /api/auth/google`

Body `{credential, plan_id?}` (a Google ID token, no auth header). The server checks signature, audience (`GOOGLE_CLIENT_ID`), issuer, expiry and `email_verified`, then signs in or creates the account like an email sign-up (same workspace, trial and access-request rules). Returns the same `SessionResponse` as sign-in. `404` while `GOOGLE_CLIENT_ID` is unset, `401` for a bad token, `409 google_account_mismatch` if the email is linked to another Google account. First link to an existing password account replaces its password and revokes its sessions.

## 4. Creatives and boards

| Method | Path | Flag | Notes |
|---|---|---|---|
| GET | `/api/creatives/{id}` | `discover` | Creative detail (tenant-scoped through its job). W9-2: every creative payload adds `page_id` (the advertiser's Facebook page id, digits only, or `null`). |
| GET | `/api/creatives/saved` | `discover` + `swipe_files` | Saved creatives (boards). W9-1: optional `q` runs the same full-text search as `/api/archive/search`, ranked by match. W9-2: `q` also matches a saved ad whose tag equals `q` or whose notes match it (FTS, `simple` + `arabic`); optional `tag` keeps only ads with that tag. Each item adds `tags: string[]` and `notes: [{id, body, author_id, created_at, updated_at}]`. |
| POST / DELETE | `/api/creatives/{id}/save` | `discover` + `swipe_files` | Save to / remove from a board. |
| POST | `/api/creatives/custom` | `discover` + `swipe_files` | Add a custom reference to a board. |
| GET / POST | `/api/playbooks` | `swipe_files` | List / create a shareable board report. |
| GET | `/api/playbooks/public/{public_id}` | signed-in owner org | Read a shared report. |
| GET | `/api/boards` | `swipe_files` | The caller's boards (saved-ad collections) with counts. |
| GET | `/api/boards/export?collection=` | `swipe_files` | W9-4: one of the caller's boards as `{filename, csv}` (UTF-8 BOM, formula-like cells prefixed with `'`). |
| POST | `/api/boards/brief` | `swipe_files` | W9-4: body `{collection, goal?}`. One AI call over up to 15 ads of the caller's board plus their already-stored teardowns (never starts new ones). Returns `{board, markdown, ads_used, analysed, model, label}`; `429 brief_daily_limit` after `BRIEF_PER_DAY` (default 5) per workspace per day, `502 ai_unavailable` (not counted). Not stored. |
| GET / POST | `/api/boards/share-links` | `swipe_files` | List / create guest links. Body `{collection, expires_in_days ∈ {1, 7, 30}}`; at most 5 active links per board (`409`). |
| DELETE | `/api/boards/share-links/{id}` | `swipe_files` | Revoke (creator only; sets `revoked_at`, nothing is deleted). |
| GET | `/api/boards/tags` | `swipe_files` | W9-2. The caller's tags with counts: `{items: [{tag, count}]}` (most used first, at most 200). |
| PUT | `/api/boards/saved/{creative_id}/tags` | `swipe_files` | W9-2. Replace the tags on one of the caller's saved ads. Body `{tags: string[]}`; tags are trimmed, whitespace-collapsed, lower-cased, at most 40 chars, de-duplicated, at most 20 per ad (`422 too_many_tags`). Returns `{creative_id, tags}`. `404 not_saved` if the caller has not saved it. |
| POST | `/api/boards/saved/{creative_id}/notes` | `swipe_files` | W9-2. Add a note `{body}` (1–2000 chars, at most 50 per ad). `201` with the note. |
| PATCH / DELETE | `/api/boards/saved/{creative_id}/notes/{note_id}` | `swipe_files` | W9-2. Edit (`{body}`, sets `updated_at`) or delete a note. Author only; anyone else gets `404 note_not_found`. |
| GET | `/api/boards/team` | `swipe_files` + `team_accounts` | Boards saved by current members (owner + `organization_members`) of the active workspace, with owner display name. Former members' boards are not listed. |
| GET | `/api/boards/team/items?owner_id=&collection=` | `swipe_files` + `team_accounts` | Read-only items of one teammate's board (`404` for non-members or other workspaces). Writes stay with the owner. |
| GET | `/api/public/boards/{token}` | none (token is the capability) | Read-only board view. Token = base64url `{l, o, e}` + HMAC-SHA256 with a key derived from `SECRET_KEY`. The MAC and expiry are checked before any query; RLS is then bound to the token's workspace only, and the link row must be unrevoked with the same expiry. Any failure is `404`. `Cache-Control: no-store`, `X-Robots-Tag: noindex`. Display fields only; `impressions_est` only for Meta-official rows; `days_active` stays `null` when unknown. Rotating `SECRET_KEY` invalidates every guest link. |

### Permanent ad archive — `/api/archive` (flag `discover`)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/archive` | Paginated archive entries for the caller's workspace (`brand` filter optional). Includes `cap_per_workspace`. |
| GET | `/api/archive/search?q=&scope=&page=&page_size=` | W9-1. Postgres full-text search over the workspace archive and the caller's saved ads (brand, headline, body, CTA, landing domain), with the `simple` and `arabic` configs OR-ed, so English, Arabic and mixed text match. `q` is free text (`websearch_to_tsquery`: quotes, `-word`), trimmed to 200 chars; empty `422`. `scope` = `all` (default), `archive`, `saved`; other `422`. Response `{query, scope, page, page_size, records_used: 0, archive: {items, total, has_more}, saved: {items, total, has_more} | null}`. `saved` is `null` under `all` when the plan lacks `swipe_files`; `scope=saved` then returns `403`. Archive rows are limited to the caller's workspaces (and RLS); saved rows to the caller. GIN indexes `ix_ad_archive_fts`, `ix_creatives_fts`. |
| GET | `/api/archive/by-creative/{creative_id}` | The archived copy of one creative, or `404` until the background copy exists. |

After a Discover search succeeds with results, an `archive` work item copies
every ad into `ad_archive`: text always; media only over https from Meta CDN
hosts (`ARCHIVE_MEDIA_HOST_SUFFIXES`, default `fbcdn.net, fbsbx.com,
cdninstagram.com, facebook.com`) through `safe_fetch`, up to
`ARCHIVE_MAX_MEDIA_BYTES` (default 15 MB) per file. Media goes to private R2
when `R2_*` is configured, else the guarded `/uploads` directory, and is read
back through short-lived signed URLs. `media_status` is one of `stored`,
`too_large`, `not_allowed`, `failed`, `none`.

**Per-workspace cap:** `ARCHIVE_MAX_ENTRIES_PER_ORG` (default 5000). Past the
cap new ads are not archived (logged as `ad archive cap reached`); existing
entries keep being refreshed. Entries are keyed by Ad Library id (or a text
hash) per workspace, so re-running a search does not duplicate them.
`ARCHIVE_ENABLED=false` turns the copy off.

## 5. Monitors — `/api/monitors` (flag `monitors`)

CRUD on saved competitor watches, `POST /{id}/run`, `GET /events`, and
`POST /tick` for the scheduler (requires `X-Cron-Secret`; `503` while
`CRON_SECRET` is unset). See DEVELOPMENT.md → Monitors.

### Monitor this brand (W9-2)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/monitors/brand/preview?page_id=&brand_name=&cadence=` | The monitor one click would create, read only (0 credits, 0 records): `{query, name, watch: "page_id" \| "brand_name", cadence, records_per_run, records_per_month, records_remaining, records_cap, fits_this_month, existing_monitor_id}`. A page id (or an Ad Library link with `view_all_page_id`) is preferred, so runs read that advertiser directly; otherwise the brand name. Neither: `422 brand_required`. `cadence` defaults to `weekly`. |
| POST | `/api/monitors/brand` | Body `{page_id?, brand_name?, cadence?, notify_in_app?, notify_email?}`. Creates the monitor through the same path as `POST /api/monitors`: plan limits, the record check (`429 workspace_record_budget_reached`), the per-account monitor limit (`429`, `ACCOUNT_MONITOR_LIMIT` per `ACCOUNT_MONITOR_WINDOW_S`, same as `POST /api/monitors`) and the duplicate check (`409`). `201` with the monitor. |

### Continuous runs and the daily digest

The jobs worker ticks the monitor scheduler every
`MONITOR_SCHEDULER_INTERVAL_S` (default 300; `0` disables it), so monitors
run without an external cron. `POST /api/monitors/tick` with
`X-Cron-Secret` still works; the claim is `FOR UPDATE SKIP LOCKED`, so both
can run. After a run with changes, the owner gets at most one digest per
`MONITOR_DIGEST_INTERVAL_H` (default 24) per workspace that rolls up every
monitor's new / copy-changed / stopped ads since the last digest: always as
an in-app notification (`type = monitor_digest`), and by email only when
Resend is configured and email is on for at least one of those monitors.

### Agent surface (read-only Markdown + MCP)

Markdown (`text/markdown; charset=utf-8`, `Vary: Accept`) is returned when
the request sends `Accept: text/markdown`, adds `?format=md`, or uses the
`.md` form: `GET /api/discovery/jobs/{id}/results(.md)`,
`GET /api/discovery/stored-results?query=` (latest finished search for that
query in the caller's workspace; never starts a search; `404` if none),
`GET /api/creatives/{id}(.md)`, `GET /api/boards/items?collection=`
(caller's own board; JSON or Markdown), `GET /api/monitors/events(.md)`,
`GET /api/public/boards/{token}(.md)`. Labels match the UI: run length
`unknown` when null, text rubric (not a prediction), reach only for
Meta-official rows. The read-only MCP server in `agents/mcp` (tools
`search_ads`, `get_board`, `list_monitor_changes`, `get_ad`) calls only these
GET routes with the user's own session token. No API keys exist; the design
for read-only single-workspace tokens is in `agents/mcp/README.md`.

### Discover results in the browser (W9-2, no new endpoints)

Filters on loaded results (media type, running / has a stop date, CTA, landing
domain, minimum run length) work in memory on what is already loaded and never
call the API. Infinite scroll and "Load more" read the next page of
`GET /api/discovery/jobs/{job_id}/results`, which reads stored rows only
(0 Metapi records). Keyboard: `j`/`k` move, `s` saves (`POST
/api/creatives/{id}/save`), `o` opens the permalink, `?` shows the list.

## 6. Account, team, support, notifications

- `/api/account`: `profile` (GET/PATCH), `avatar`, `access`, `access-requests`,
  `access-grants`, `usage/today`, `workspace`, `onboarding-complete`, and team
  invites/members (`team_accounts`, flag-hidden in the UI).
- `GET /api/account/usage/today` also returns the workspace's Metapi records
  this UTC month (main's single counter, `workspace_daily_usage.records`):
  `records_used_this_month`, `records_cap_this_month`,
  `records_remaining_this_month`, `records_warning` (true at 80% of the cap),
  `platform_records_paused`, `records_per_search_max`, and W9's
  `records_estimates: {discover_search, monitor_run, monitor_month: {daily,
  weekly}}`. Estimates are shown before a paid run; they reserve nothing.

### Record budget guardrails (W9, rebased onto main)

There is one record counter and one cap. Every Metapi task reserves its
clamped `count` (`METAPI_MAX_RECORDS_PER_TASK`) against the global budget
(`METAPI_MONTHLY_RECORD_BUDGET`, lowered by `METAPI_GLOBAL_SAFETY_STOP`) and the
workspace cap in one transaction (`provider_budget.reserve_provider_records`).
The cap is `plans.limits.records_per_month` or `METAPI_WORKSPACE_MONTHLY_RECORDS`.
`POST /api/discovery/jobs`, creating or re-activating a monitor, and
`POST /api/monitors/brand` return `429` with `{code:
"workspace_record_budget_reached" | "platform_record_budget_reached", message}`
when not even the first task fits (`provider_budget.record_refusal`).
Scheduled monitor runs are refused by the reservation itself.
- `/api/support/tickets`, `/api/notifications`, `/api/updates` (banner and
  public updates).

## 7. Admin — `/api/admin`

Platform-admin only: access requests (approve/reject), organization access
grant/revoke and flags, credit grants, users (role, status, ban, impersonate),
support tickets, usage, system health, plans, broadcast and updates.

### Health — `/api/health`

`GET /api/health` (no auth) returns `{status, service, db, providers, search, version,
worker, migration}`. `version` is the deployed commit (7 characters). `search` is `ok` or
`failing` from this process's last ad search, `unknown` before the first; it never calls the provider. `migration` is `{database_revision, code_head, up_to_date}`:
Alembic revision ids only, for checking production migration state after a
deploy. `GET /api/health/live` and `/ready` are unchanged.

## 8. Frontend request cancellation

`discoverService` calls accept a final `{ signal: AbortSignal }`.
`useDiscoverySearch` owns a controller per submission and per refinement;
unmount, navigation, cancel or resubmission aborts outstanding fetches and
retry waits and fences stale state updates. Aborting a client request is
**not** proof that the backend job stopped: only `POST /jobs/{id}/cancel` asks
the server to stop. Requests keep their bounded transport deadline and the hook
keeps its overall job deadline.

## Alerts — `/api/account/alert-channels`, `/api/telegram/webhook`

- `GET /api/account/alert-channels` returns `{items, limits: {telegram, webhook, per_day}, sent_today, telegram_available}`. Items never include the chat id, URL or secrets.
- `POST /api/account/alert-channels/webhook` `{url}` (owner only, https, public host only: SSRF-checked, pinned address, no redirects). Returns `{channel, signing_secret}`. The secret is shown once.
- `POST /api/account/alert-channels/telegram` (owner only) returns `{channel, link, expires_at}`. The one-time code is valid for 15 minutes and is stored hashed.
- `PATCH /api/account/alert-channels/{id}` `{enabled}`; `DELETE /api/account/alert-channels/{id}`. `403 alert_channel_limit` when the plan's channel count is used.
- `POST /api/telegram/webhook`: Telegram only, verified with `X-Telegram-Bot-Api-Secret-Token`. Handles `/start <code>`.

Webhook delivery: `POST <your url>`, `Content-Type: application/json`, headers
`X-Helix-Timestamp: <unix seconds>` and
`X-Helix-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`.
Reject a timestamp older than 5 minutes. Body:

```json
{"type": "helix.alert", "id": "<notification id>", "created_at": "<ISO 8601>",
 "title": "...", "message": "...", "link": "https://<app>/monitors" }
```

A non-2xx answer counts as a failure and is retried by the outbox.

## Advertisers — `/api/advertisers` (flag `discover`, database only, no provider cost)

- `GET /api/advertisers/{brand_id}` returns `{brand_id, brand_name, ads_found, ads_with_known_run_length, longest_running_days, monitored_ads, active_now, launches_last_30d, weekly: [{week_start, launches, active}], source_note}`. Scope: the caller's workspaces. Launches and active counts come only from the workspace's monitors, and baseline ads are not counted as launches. Without monitors, `weekly` is `[]` and the counts are `null`, not 0. `404` when the workspace has no ads from that advertiser.
- `GET /api/advertisers/{brand_id}/ads?page&page_size` (`page_size` ≤ 50) returns `{items, total, page, page_size, has_more, order}`. Each item has `signals: {days_active (null = unknown), variants, landing_page_reuse, fingerprint_anchor}`. There is no combined score. Order: days_active desc (unknown last), then variants, then landing_page_reuse.

## AI teardown — `/api/creatives/{id}/teardown` (flag `discover`)

- `GET` returns the cached teardown (free) or `404 teardown_not_found`.
- `POST` analyses the ad: cache first (free, `cached: true`). Otherwise it counts one against `plans.limits.teardowns_per_day` (default `TEARDOWN_DEFAULT_PER_DAY` = 10; `429 teardown_daily_limit`). It goes through the paid-AI rate-limit bucket.
- Body: `{hook, angle, offer, cta, format, target_audience_guess, language, cached, model, created_at, label}`. A field the ad does not show is `null`.
- Only public ad copy is sent (headline, body, CTA, format, landing domain), framed as data. Notes, tags and annotations are never sent. When every provider fails, or the output is invalid, the response is `502 ai_unavailable` and nothing is stored or counted.
- Cache: `ad_teardowns` keyed by the ad's fingerprint (identity + copy), shared across workspaces. It holds no workspace data. Per-workspace usage is in `usage_logs` (`operation = 'ai_teardown'`).

## Knowledge base — `/api/admin/knowledge-base` (full platform admins only)

- `GET` list `{items: [{id, title, version, status, filename, size_bytes, checksum, uploaded_by, created_at, chunks}]}`.
- `POST {title, text, filename?}` (`.md`/`.txt` only). Re-uploading a title creates the next version and turns the older ones off. `409 kb_unchanged` for identical content, `413` over `KB_MAX_FILE_BYTES` (512 KB) or `KB_MAX_TOTAL_BYTES` (10 MB).
- `GET /{id}` preview with `chunk_items`; `PATCH /{id} {enabled}`; `DELETE /{id}` (deletes its chunks). Every change is written to `kb_audit`, which `GET /audit` returns.
- `GET /search?q&k` returns the top chunks of enabled documents, as `{chunk_id, document_id, title, version, ordinal, text}`. The agent uses the same function and cites `chunk_id`.
- Tables `kb_documents`, `kb_chunks` (GIN expression indexes, simple + arabic) and `kb_audit`. They are platform-wide admin content, so they have no tenant RLS.
- Source files: `python backend/scripts/kb_merge.py <dir> -o knowledge_base.md`. The script dedupes paragraphs and drops links-only, navigation and very short text. It never rewrites anything, and it marks the source of every block. Review the file, then upload it on the admin page.

## Ask Helix — `/api/agent` (flag `discover`, text only, read-only agent)

- `GET /limits` returns `{messages_per_day, messages_used, generations_per_day, generations_used}`. Counters come from `usage_logs` (`agent_message`, `agent_generation`) in the database. Defaults: 5 messages and 3 generations a day (`AGENT_DEFAULT_*`); plans override with `plans.limits.agent_messages_per_day` and `agent_generations_per_day`. `429 agent_message_daily_limit` / `agent_generation_daily_limit`.
- `POST /ask {question, history[], lang}` returns `{answer, citations: [{type: kb|ad, id}], proposals[], tools_used[], model, label}`.
  - The model picks read tools: `list_boards`, `get_board`, `list_monitor_events`, `get_stored_results`, `get_ad`, `get_advertiser_summary`, `search_knowledge_base`, `get_teardown`. The server checks the name and arguments against an allow-list and scopes everything to the workspace.
  - No tool starts a search, spends records or credits, writes, or returns board notes or annotations. At most `AGENT_MAX_STEPS` steps (4) and `AGENT_TIMEOUT_S` seconds (60).
  - Tool output and ad/KB text reach the model as data inside tags. Citations are kept only if a tool returned that chunk or ad in this conversation.
  - Proposals (`create_monitor`, `save_to_board`, `create_brief`) carry `requires_approval: true` and the normal endpoint the UI calls after the user approves. The agent cannot write.
  - `502 ai_unavailable` when every provider fails or the output is invalid: nothing is counted, nothing is made up.
- `POST /generate {creative_id, product, language: ar|en, dialect: egyptian|gulf|levantine|msa}` returns 5 drafts `{primary_text, headline, cta, ugc_script, image_prompt}`, cached per workspace by input hash (a cache hit is free).
- `POST /brief {brand_id}` saves the advertiser's longest-running ads to a board "Brief: <name>" (needs Swipe Files) and returns angles (from cached teardowns only) and 10 ideas. Share the board with the existing share link.
- Arabic search: queries are also matched with alef forms, ta marbuta, alef maqsura, tashkeel and tatweel normalised (`text_search.expand_query`).

### Knowledge base file and zip upload

`POST /api/admin/knowledge-base/upload` (full admin, `multipart/form-data`: `files` (up to 20), optional `title`). Accepts `.md`, `.txt` and `.zip`, read on the server. Every text file in a zip becomes its own document, titled from its front matter `title` or its file name. A typed `title` applies only when exactly one text file is imported. Front matter becomes a title, summary, tags and sources (slug, level and updated are dropped); the article text is not rewritten. Archives are read in memory, never written to disk.

Returns `201 {created: [{id, title, version, chunks}], skipped: [{name, reason}]}`. Skipped: hidden and system files, README files, anything that is not `.md` or `.txt`, encrypted or oversized entries, binary files renamed to `.md`, and a re-upload that did not change (`This exact version is already uploaded.`). Errors: `422 kb_bad_zip`, `422 kb_nothing_to_import` (with `skipped`), `413 kb_zip_too_many_files` (over `KB_MAX_ZIP_ENTRIES`, 300), `413 kb_file_too_large` (a `.zip` over `KB_MAX_ZIP_BYTES`, 8 MB, or a text file over `KB_MAX_FILE_BYTES`, 512 KB). The whole knowledge base stays under `KB_MAX_TOTAL_BYTES` (10 MB).

### Ask Helix: @ mentions, effort and the assistant name

- Saved conversations (private to the caller, by workspace and user; RLS on `agent_conversations` and `agent_messages`): `POST /api/agent/ask` takes an optional `conversation_id`; the server then uses that conversation's last 6 turns (500 characters each) as memory and ignores `history`, saves the question and answer, and returns `conversation_id` (a new one is created when none is sent). `409 conversation_full` after 200 messages. `GET /api/agent/conversations?archived=` returns `{items: [{id, title, pinned, archived, created_at, updated_at}], max_active: 50}`; `GET /api/agent/conversations/{id}` adds `messages` (assistant turns carry their citations, proposals and label); `PATCH` takes `{title?, pinned?, archived?}`; `DELETE` removes the conversation and its messages. Past 50 active per user the oldest unpinned conversation is archived, never deleted (`409 too_many_pinned` if all 50 are pinned). Another user's id is a `404`.
- `GET /api/agent/mentions?q=&limit=` returns `{items: [{type, id, label, hint}]}`: the caller's own finished searches (id = the query text), saved search drafts, boards and monitors, filtered by `q` (Arabic spellings are folded). Nothing from another workspace; nothing is searched or spent.
- `POST /api/agent/ask` also takes `references: [{type: search|draft|board|monitor|ad, id}]` (at most 5), `effort: quick|think|deep` (default `think`) and `model: "cyreax-z1"` (the only value; anything else is a `422`).
  - References are resolved on the server from the caller's workspace and reach the model as data inside `<reference>` tags, never as instructions. A draft's notes are included only because the user mentioned that draft. An id that is not in the caller's workspace adds nothing and is returned in `references_missing`.
  - `effort` sets the tool steps (quick 2, think `AGENT_MAX_STEPS`, deep +2, at most 6) and, for deep, 1.5x the timeout. The model is told to use the references, its own reasoning and the knowledge base together.
  - The reply adds `assistant: "Cyreax-Z.1"` (the display name; the provider chain behind it is unchanged), `effort`, `references_used` and `references_missing`.
