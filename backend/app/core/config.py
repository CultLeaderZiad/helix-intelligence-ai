import os
import json
import re
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List

from .origins import is_loopback_host, validate_database_target, validate_http_target

# Public support mailbox. The only address transactional mail uses for Reply-To
# and the only address the API prints in an email footer.
DEFAULT_SUPPORT_EMAIL = "cultleaderzoz.dev@gmail.com"


def _dotenv_files_for_environment(environment: str | None):
    if environment != "development":
        return None
    config_path = Path(__file__).resolve()
    project_root = config_path.parents[3]
    backend_root = config_path.parents[2]
    return (str(project_root / ".env.local"), str(backend_root / ".env.local"))


class Settings(BaseSettings):
    PROJECT_NAME: str = "Helix Backend"
    API_V1_STR: str = "/api"

    # SECURITY — must be set via env var; no hardcoded fallback
    SECRET_KEY: str = os.getenv("SECRET_KEY", "")
    # Optional diagnostics-only credential; never accept the JWT signing key here.
    HEALTH_DIAGNOSTIC_KEY: str = os.getenv("HEALTH_DIAGNOSTIC_KEY", "")
    # Versioned Fernet key for BYOK credentials. Never reuse SECRET_KEY.
    CREDENTIAL_ENCRYPTION_KEY: str = os.getenv("CREDENTIAL_ENCRYPTION_KEY", "")
    CREDENTIAL_ENCRYPTION_KEY_PREVIOUS: str = os.getenv("CREDENTIAL_ENCRYPTION_KEY_PREVIOUS", "")
    CREDENTIAL_ENCRYPTION_KEY_VERSION: int = int(os.getenv("CREDENTIAL_ENCRYPTION_KEY_VERSION", "1"))
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 8  # 8 days
    # Admin and assistant-admin sessions expire sooner: a stolen admin token
    # reaches every workspace.
    ADMIN_ACCESS_TOKEN_EXPIRE_MINUTES: int = max(15, int(os.getenv("ADMIN_ACCESS_TOKEN_EXPIRE_MINUTES", str(60 * 12))))
    # Every new account without a paid plan gets this many days of automatic
    # access (README, API_CONTRACTS "Access model"). Default 7; 0 turns the
    # trial off and new workspaces wait for an admin grant. The provider caps
    # (DISCOVER_*) still apply per workspace and globally during the trial.
    SIGNUP_TRIAL_DAYS: int = max(0, int(os.getenv("SIGNUP_TRIAL_DAYS", "7")))
    # Access keeps running this long after a trial ends, to give the user time to subscribe.
    TRIAL_GRACE_HOURS: int = max(0, int(os.getenv("TRIAL_GRACE_HOURS", "12")))
    SIGNUP_TRIAL_FEATURES: tuple = tuple(
        f.strip() for f in os.getenv("SIGNUP_TRIAL_FEATURES", "discover,swipe_files,monitors").split(",") if f.strip()
    )
    IMPERSONATION_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("IMPERSONATION_TOKEN_EXPIRE_MINUTES", "15"))
    PASSWORD_RESET_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("PASSWORD_RESET_TOKEN_EXPIRE_MINUTES", "30"))
    # development | test | staging | production. Unset means development,
    # except a Render process with no explicit class, which is production.
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development")
    JWT_ISSUER: str = os.getenv("JWT_ISSUER", "helix")
    JWT_AUDIENCE: str = os.getenv("JWT_AUDIENCE", "helix-api")

    # Password reset delivery uses the existing email service. Reset tokens
    # and links must never be logged. A response token is local-dev only.
    # DEFAULTS TO FALSE: must be explicitly opted into. Wire real email
    # delivery (Resend) instead of enabling this in any shared environment.
    AUTH_DEV_RESET_RETURN: bool = os.getenv("AUTH_DEV_RESET_RETURN", "False").lower() in ("true", "1", "yes")

    # Public app origin used to build password-reset links
    # Local default; production deployment values must be injected explicitly.
    PUBLIC_APP_BASE_URL: str = os.getenv(
        "PUBLIC_APP_BASE_URL", "http://localhost:3000"
    ).rstrip("/")

    BACKEND_CORS_ORIGINS: str = ""
    # Optional anchored regex for deployment-generated frontend origins such as
    # Vercel preview URLs. See validate_cors_origin_regex for the rules.
    BACKEND_CORS_ORIGIN_REGEX: str = ""

    # DATABASE
    DATABASE_URL: str = os.getenv("DATABASE_URL", "")
    # API process pool. Point DATABASE_URL at the Neon pooler host
    # (the hostname contains "-pooler"). PgBouncer there is transaction
    # mode, so session.py disables asyncpg's statement cache. One Render
    # instance and the embedded worker share one Neon compute: keep the
    # API pool small, fail a checkout after DB_POOL_TIMEOUT_S instead of
    # waiting forever, and recycle connections before the pooler drops them.
    # The worker engine uses NullPool and does not take these sizes.
    DB_POOL_SIZE: int = max(1, int(os.getenv("DB_POOL_SIZE", "5")))
    DB_MAX_OVERFLOW: int = max(0, int(os.getenv("DB_MAX_OVERFLOW", "5")))
    DB_POOL_TIMEOUT_S: int = max(1, int(os.getenv("DB_POOL_TIMEOUT_S", "10")))
    DB_POOL_RECYCLE_S: int = max(30, int(os.getenv("DB_POOL_RECYCLE_S", "300")))
    DB_COMMAND_TIMEOUT_S: int = max(1, int(os.getenv("DB_COMMAND_TIMEOUT_S", "30")))
    # Outside production, DATABASE_URL must be loopback unless its host exactly
    # equals ALLOWED_REMOTE_DATABASE_HOST (e.g. a Neon dev/staging branch
    # endpoint) and the URL requires TLS. PRODUCTION_DATABASE_HOST must also be
    # set; that endpoint is always refused. Ignored when ENVIRONMENT=production.
    ALLOWED_REMOTE_DATABASE_HOST: str = os.getenv("ALLOWED_REMOTE_DATABASE_HOST", "")
    PRODUCTION_DATABASE_HOST: str = os.getenv("PRODUCTION_DATABASE_HOST", "")
    

    # RATE LIMITING (in-memory, per-process token buckets)
    # Protects credential endpoints (brute force / account enumeration) and
    # expensive AI/scrape endpoints (credit burn) from bursts. On a single
    # Render web instance this is sufficient; it is per-process, not global,
    # so limits scale with instance count. Set RATE_LIMIT_ENABLED=false only
    # for local load testing.
    RATE_LIMIT_ENABLED: bool = os.getenv("RATE_LIMIT_ENABLED", "True").lower() in ("true", "1", "yes")
    # path-prefix -> (max_requests, window_seconds)
    AUTH_RATE_LIMIT: int = int(os.getenv("AUTH_RATE_LIMIT", "30"))            # per IP per window
    AUTH_RATE_LIMIT_WINDOW_S: int = int(os.getenv("AUTH_RATE_LIMIT_WINDOW_S", "60"))
    EXPENSIVE_RATE_LIMIT: int = int(os.getenv("EXPENSIVE_RATE_LIMIT", "20"))  # per IP per window
    EXPENSIVE_RATE_LIMIT_WINDOW_S: int = int(os.getenv("EXPENSIVE_RATE_LIMIT_WINDOW_S", "60"))
    # Comma-separated IPs or CIDRs of reverse proxies allowed to supply a client IP.
    # Empty means forwarding headers are ignored and the TCP peer is used.
    TRUSTED_PROXY_CIDRS: str = os.getenv("TRUSTED_PROXY_CIDRS", "")
    # Optional Sentry (app/core/error_reporting.py). Empty = off. Errors only by
    # default; raise the sample rate to also send traces (counts against quota).
    SENTRY_DSN: str = os.getenv("SENTRY_DSN", "")
    SENTRY_TRACES_SAMPLE_RATE: float = float(os.getenv("SENTRY_TRACES_SAMPLE_RATE", "0") or 0)
    # Header set by the edge in front of the app that always overwrites any
    # client-sent value. Unset = production on Render uses cf-connecting-ip;
    # "none" turns it off. See effective_client_ip_header.
    CLIENT_IP_HEADER: str = os.getenv("CLIENT_IP_HEADER", "")
    # Optional shared secret an edge adds as X-Helix-Edge-Secret. When it
    # matches, the edge client-IP header is believed even if the hop before
    # our proxies is not a Cloudflare address. Empty = off (the default).
    TRUSTED_PROXY_SECRET: str = os.getenv("TRUSTED_PROXY_SECRET", "")
    # Alerts (app/services/alert_channels.py). Telegram is off unless the
    # bot token is set. TELEGRAM_WEBHOOK_SECRET must match the secret_token
    # passed to Telegram's setWebhook; requests without it are refused.
    TELEGRAM_BOT_TOKEN: str = os.getenv("TELEGRAM_BOT_TOKEN", "")
    TELEGRAM_BOT_USERNAME: str = os.getenv("TELEGRAM_BOT_USERNAME", "")
    TELEGRAM_WEBHOOK_SECRET: str = os.getenv("TELEGRAM_WEBHOOK_SECRET", "")
    ALERT_DEFAULT_TELEGRAM_CHATS: int = int(os.getenv("ALERT_DEFAULT_TELEGRAM_CHATS", "1"))
    ALERT_DEFAULT_WEBHOOKS: int = int(os.getenv("ALERT_DEFAULT_WEBHOOKS", "1"))
    ALERT_DEFAULT_PER_DAY: int = int(os.getenv("ALERT_DEFAULT_PER_DAY", "20"))
    # Knowledge base (admin uploads): bytes per file and in total.
    KB_MAX_FILE_BYTES: int = int(os.getenv("KB_MAX_FILE_BYTES", str(512 * 1024)))
    KB_MAX_TOTAL_BYTES: int = int(os.getenv("KB_MAX_TOTAL_BYTES", str(10 * 1024 * 1024)))
    # A .zip upload: its size, and how many files it may hold.
    KB_MAX_ZIP_BYTES: int = int(os.getenv("KB_MAX_ZIP_BYTES", str(8 * 1024 * 1024)))
    KB_MAX_ZIP_ENTRIES: int = int(os.getenv("KB_MAX_ZIP_ENTRIES", "300"))
    # Helix Agent (app/services/agent_service.py). Defaults are the free/trial
    # caps; paid plans set plans.limits.agent_messages_per_day /
    # agent_generations_per_day (e.g. 100 / 50).
    AGENT_DEFAULT_MESSAGES_PER_DAY: int = int(os.getenv("AGENT_DEFAULT_MESSAGES_PER_DAY", "5"))
    AGENT_DEFAULT_GENERATIONS_PER_DAY: int = int(os.getenv("AGENT_DEFAULT_GENERATIONS_PER_DAY", "3"))
    AGENT_MAX_STEPS: int = int(os.getenv("AGENT_MAX_STEPS", "4"))
    AGENT_TIMEOUT_S: float = float(os.getenv("AGENT_TIMEOUT_S", "60"))
    # Public social/web search inside Ask Helix (app/services/social_search_service.py).
    # Empty key = off. The provider's free quota is shared by every workspace.
    MONID_API_KEY: str = os.getenv("MONID_API_KEY", "").strip()
    SOCIAL_SEARCH_PER_DAY: int = int(os.getenv("SOCIAL_SEARCH_PER_DAY", "5"))
    TEARDOWN_DEFAULT_PER_DAY: int = int(os.getenv("TEARDOWN_DEFAULT_PER_DAY", "10"))
    BRIEF_PER_DAY: int = int(os.getenv("BRIEF_PER_DAY", "5"))
    ALERT_MAX_CONSECUTIVE_FAILURES: int = int(os.getenv("ALERT_MAX_CONSECUTIVE_FAILURES", "5"))
    # Whop billing (app/services/whop_billing.py). Every value empty = off:
    # no checkout button, and the webhook answers 503.
    # WHOP_API_KEY: company API key with checkout_configuration:create.
    # WHOP_WEBHOOK_SECRET: the endpoint's ws_... signing secret, verbatim.
    # WHOP_COMPANY_ID: biz_... account that owns the plans.
    # WHOP_PLAN_MAP: "plan_xxx=<helix plan id>,plan_yyy=<helix plan id>". Only
    # mapped Whop plans grant access; an unmapped plan grants nothing.
    WHOP_API_KEY: str = os.getenv("WHOP_API_KEY", "")
    WHOP_WEBHOOK_SECRET: str = os.getenv("WHOP_WEBHOOK_SECRET", "")
    WHOP_COMPANY_ID: str = os.getenv("WHOP_COMPANY_ID", "")
    WHOP_PLAN_MAP: str = os.getenv("WHOP_PLAN_MAP", "")
    WHOP_API_BASE: str = os.getenv("WHOP_API_BASE", "https://api.whop.com/api/v1")
    # Access keeps running this long past the paid period, so a renewal that
    # arrives late (retries, cold starts) never locks a paying workspace out.
    WHOP_GRACE_HOURS: int = max(0, int(os.getenv("WHOP_GRACE_HOURS", "12")))
    # Writes that are cheap but send email or create shared rows (support
    # tickets, access requests, share links, drafts): per IP per window.
    ABUSE_RATE_LIMIT: int = int(os.getenv("ABUSE_RATE_LIMIT", "10"))
    ABUSE_RATE_LIMIT_WINDOW_S: int = int(os.getenv("ABUSE_RATE_LIMIT_WINDOW_S", "60"))
    # Limits keyed by data a caller cannot rotate for free (app.core.limits):
    # the email in an auth request, the signed-in account, or one global count.
    # Public OAuth client id for "Continue with Google". Not a secret. Empty turns the feature off.
    GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    AUTH_EMAIL_LIMIT: int = int(os.getenv("AUTH_EMAIL_LIMIT", "5"))              # sign-up / forgot per email
    AUTH_EMAIL_WINDOW_S: int = int(os.getenv("AUTH_EMAIL_WINDOW_S", "900"))
    SIGN_IN_EMAIL_LIMIT: int = int(os.getenv("SIGN_IN_EMAIL_LIMIT", "20"))       # all sign-in attempts per email
    SIGN_UP_GLOBAL_LIMIT: int = int(os.getenv("SIGN_UP_GLOBAL_LIMIT", "40"))     # new accounts, all callers
    SIGN_UP_GLOBAL_WINDOW_S: int = int(os.getenv("SIGN_UP_GLOBAL_WINDOW_S", "3600"))
    ACCOUNT_SEARCH_LIMIT: int = int(os.getenv("ACCOUNT_SEARCH_LIMIT", "5"))      # Discover searches per account
    ACCOUNT_SEARCH_WINDOW_S: int = int(os.getenv("ACCOUNT_SEARCH_WINDOW_S", "300"))
    ACCOUNT_MONITOR_LIMIT: int = int(os.getenv("ACCOUNT_MONITOR_LIMIT", "5"))    # monitor create / run per account
    ACCOUNT_MONITOR_WINDOW_S: int = int(os.getenv("ACCOUNT_MONITOR_WINDOW_S", "300"))
    # Writes that send email or create shared rows (support, access requests,
    # invites, share links, drafts, avatar uploads), per account.
    ACCOUNT_WRITE_LIMIT: int = int(os.getenv("ACCOUNT_WRITE_LIMIT", "30"))
    ACCOUNT_WRITE_WINDOW_S: int = int(os.getenv("ACCOUNT_WRITE_WINDOW_S", "3600"))

    # Per-account sign-in throttle (independent of client IP): after
    # SIGN_IN_FAILURE_LIMIT wrong passwords within SIGN_IN_FAILURE_WINDOW_S the
    # account refuses sign-in for SIGN_IN_LOCK_S. A password reset ends the lock.
    SIGN_IN_FAILURE_LIMIT: int = max(3, int(os.getenv("SIGN_IN_FAILURE_LIMIT", "10")))
    SIGN_IN_FAILURE_WINDOW_S: int = max(60, int(os.getenv("SIGN_IN_FAILURE_WINDOW_S", "900")))
    SIGN_IN_LOCK_S: int = max(60, int(os.getenv("SIGN_IN_LOCK_S", "900")))

    # Emit a Server-Timing header (connect/ping/db/rls/hash/app/total) on every
    # response. Off by default: it exposes internal timing to clients.
    SERVER_TIMING_ENABLED: bool = os.getenv("SERVER_TIMING_ENABLED", "False").lower() in ("true", "1", "yes")


    def __init__(self, **values):
        if "_env_file" in values:
            raise ValueError("Explicit dotenv file overrides are not supported")

        requested_environment = values.get("ENVIRONMENT")
        if requested_environment is None or not str(requested_environment).strip():
            requested_environment = os.getenv("ENVIRONMENT")
        if not requested_environment:
            requested_environment = "production" if os.getenv("RENDER") else "development"
        values["ENVIRONMENT"] = requested_environment

        environment = _ENVIRONMENT_ALIASES.get(str(requested_environment).strip().lower())
        if environment in ("development", "preview") and os.getenv("RENDER"):
            environment = "production"
        env_files = _dotenv_files_for_environment(environment)

        super().__init__(_env_file=env_files, **values)
        if not self.SECRET_KEY:
            raise ValueError(
                "SECRET_KEY environment variable is not set. "
                "Generate one with: python -c 'import secrets; print(secrets.token_urlsafe(32))'"
            )
        validate_boot_invariants(self)

    @property
    def async_database_url(self) -> str:
        url = self.DATABASE_URL
        if not url:
            raise ValueError(
                "DATABASE_URL environment variable is not set. "
                "Please check your .env or .env.local file."
            )
        if url.startswith("postgresql://"):
            url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
        elif url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql+asyncpg://", 1)
        if "sslmode=" in url:
            url = url.replace("sslmode=", "ssl=")
        for bad in ("channel_binding=require&", "&channel_binding=require", "?channel_binding=require"):
            url = url.replace(bad, "" if "&" in bad else "?" if "?" in bad else "")
        return url

    # API KEYS
    GROQ_API_KEY: str = os.getenv("GROQ_API_KEY", "")
    GROQ_MODEL: str = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
    OPENROUTER_API_KEY: str = os.getenv("OPENROUTER_API_KEY", "")
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    GEMINI_TEXT_MODEL: str = os.getenv("GEMINI_TEXT_MODEL", "gemini-3.1-flash-lite")
    SCRAPEGRAPH_API_KEY: str = os.getenv("SCRAPEGRAPH_API_KEY", "")
    META_ACCESS_TOKEN: str = os.getenv("META_ACCESS_TOKEN", "")
    BRIGHTDATA_API_KEY: str = os.getenv("BRIGHTDATA_API_KEY", "")
    APIFY_API_TOKEN: str = os.getenv("APIFY_API_TOKEN", "") or os.getenv("APIFY_TOKEN", "")
    # Empty APIFY_ENABLED means "on if a token is present". Set false/0 to force off.
    APIFY_ENABLED: bool = (
        os.getenv("APIFY_ENABLED", "").lower() in ("true", "1", "yes")
        if os.getenv("APIFY_ENABLED", "").strip()
        else bool((os.getenv("APIFY_API_TOKEN", "") or os.getenv("APIFY_TOKEN", "")).strip())
    )
    METAPI_API_KEY: str = (

        os.getenv("METAPI_API_KEY", "")
        or os.getenv("METAPI_KEY", "")
        or os.getenv("METAPI_TOKEN", "")
        or os.getenv("Meta_Api", "")
        or os.getenv("META_API", "")
        or os.getenv("meta_api", "")
    ).strip().strip('"\'').strip()
    ADYNTEL_API_KEY: str = os.getenv("ADYNTEL_API_KEY", "")
    ADYNTEL_EMAIL: str = os.getenv("ADYNTEL_EMAIL", "")
    # Public API origin used to build webhook URLs
    PUBLIC_API_BASE_URL: str = os.getenv("PUBLIC_API_BASE_URL", "/api").rstrip("/")

    # OBJECT STORAGE (Cloudflare R2, S3-compatible)
    # Render's disk is ephemeral: anything written locally is destroyed on the
    # next restart or deploy. When these are set, generated media is written to
    # R2 instead and survives. When they are not set, storage falls back to the
    # local disk so local development keeps working.
    R2_ACCOUNT_ID: str = os.getenv("R2_ACCOUNT_ID", "")
    R2_ACCESS_KEY_ID: str = os.getenv("R2_ACCESS_KEY_ID", "")
    R2_SECRET_ACCESS_KEY: str = os.getenv("R2_SECRET_ACCESS_KEY", "")
    R2_BUCKET: str = os.getenv("R2_BUCKET", "")
    # Public read origin for the bucket (r2.dev subdomain or a custom domain).
    # Required: without it we would have to hand out presigned URLs, which
    # expire (7 days max) and would silently rot in the database.
    R2_PUBLIC_BASE_URL: str = os.getenv("R2_PUBLIC_BASE_URL", "").rstrip("/")
    # Optional override; normally derived from the account id.
    R2_ENDPOINT_URL: str = os.getenv("R2_ENDPOINT_URL", "").rstrip("/")

    # JOB RESILIENCE
    # A live job writes a heartbeat every JOB_HEARTBEAT_INTERVAL_S seconds.
    # On boot, an active job owned by a previous process that has been silent
    # for longer than JOB_STALE_AFTER_S is treated as dead. This is silence,
    # not total runtime, so a legitimately slow search is never swept.
    JOB_HEARTBEAT_INTERVAL_S: int = int(os.getenv("JOB_HEARTBEAT_INTERVAL_S", "15"))
    JOB_STALE_AFTER_S: int = int(os.getenv("JOB_STALE_AFTER_S", "120"))
    # Long jobs are claimed by the worker. Inline dispatch is a local override
    # and is rejected in production.
    HELIX_DISPATCH_INLINE: bool = os.getenv("HELIX_DISPATCH_INLINE", "false").lower() in ("true", "1", "yes")
    WORK_LEASE_S: int = int(os.getenv("WORK_LEASE_S", "120"))
    WORK_MAX_ATTEMPTS: int = int(os.getenv("WORK_MAX_ATTEMPTS", "3"))
    # Run the jobs worker inside the API process (free hosting, one service).
    # The API login must also be GRANTed helix_worker. See docs/w8/free-worker.md.
    EMBEDDED_WORKER_ENABLED: bool = os.getenv("EMBEDDED_WORKER_ENABLED", "false").lower() == "true"
    # Idle backoff for the jobs worker (app/services/job_runner.py). With an
    # empty queue the poll interval doubles from the base (2 s) up to
    # WORKER_IDLE_MAX_S, so the database can scale to zero (Neon suspends a
    # compute after 5 minutes without queries). New work queued by this
    # process wakes the loop at once, so Discover latency does not change.
    # For WORKER_ACTIVE_WINDOW_S after the last claimed item the cap is
    # WORKER_ACTIVE_MAX_S, so retries and follow-up items start quickly.
    # Searches and monitor runs one worker process runs side by side, so a slow
    # search does not hold up everyone queued behind it.
    WORKER_CONCURRENCY: int = max(1, int(os.getenv("WORKER_CONCURRENCY", "3")))
    WORKER_IDLE_MAX_S: float = float(os.getenv("WORKER_IDLE_MAX_S", "1800"))
    WORKER_ACTIVE_MAX_S: float = float(os.getenv("WORKER_ACTIVE_MAX_S", "15"))
    WORKER_ACTIVE_WINDOW_S: float = float(os.getenv("WORKER_ACTIVE_WINDOW_S", "600"))
    # /api/health reuses a successful database check for this many seconds so
    # a 5-second platform health probe does not keep the database awake.
    # Failures are never cached. 0 checks on every request.
    HEALTH_DB_CACHE_S: float = float(os.getenv("HEALTH_DB_CACHE_S", "900"))
    DISCOVER_JOB_DEADLINE_S: int = int(os.getenv("DISCOVER_JOB_DEADLINE_S", "600"))
    # Global hard stop for paid provider calls (see app/services/provider_budget.py).
    DISCOVER_ENABLED: bool = os.getenv("DISCOVER_ENABLED", "true").lower() in ("true", "1", "yes")
    DISCOVER_DAILY_PROVIDER_CALL_CAP: int = int(os.getenv("DISCOVER_DAILY_PROVIDER_CALL_CAP", "6"))
    DISCOVER_MAX_QUERY_LENGTH: int = 300
    # Per-workspace daily caps, counted in workspace_daily_usage and never
    # lowered by refunds (see app/services/provider_budget.py).
    DISCOVER_MAX_SEARCHES_PER_WORKSPACE_PER_DAY: int = int(os.getenv("DISCOVER_MAX_SEARCHES_PER_WORKSPACE_PER_DAY", "3"))
    DISCOVER_DAILY_PROVIDER_CALLS_PER_WORKSPACE: int = int(os.getenv("DISCOVER_DAILY_PROVIDER_CALLS_PER_WORKSPACE", "6"))
    # An identical search that found no ads is reused for this long instead
    # of calling the provider again.
    DISCOVER_ZERO_RESULT_CACHE_MINUTES: int = int(os.getenv("DISCOVER_ZERO_RESULT_CACHE_MINUTES", "60"))
    # How long Metapi may take to finish a search task before it counts as a
    # provider failure (retried by the job), never as an empty result.
    METAPI_POLL_TIMEOUT_S: int = int(os.getenv("METAPI_POLL_TIMEOUT_S", "150"))
    # Ads a brand keyword search collects to find the brand's own advertiser
    # page before loading that page's ads (billed as Metapi records).
    METAPI_RESOLVE_COUNT: int = max(15, int(os.getenv("METAPI_RESOLVE_COUNT", "15")))
    # The same step for a Discover search a person runs: more ads to rank, so
    # the brand's own pages are less likely to be missed. Monitors keep the
    # smaller count above because they repeat on a schedule.
    METAPI_DISCOVER_RESOLVE_COUNT: int = max(15, int(os.getenv("METAPI_DISCOVER_RESOLVE_COUNT", "30")))
    # Metapi bills records (ads returned). Each task reserves its `count`
    # against this per-calendar-month (UTC) budget before it is created.
    # Defaults sized for Metapi Free (3,000/month). Set it to the plan's
    # remaining records when starting mid-period.
    METAPI_MONTHLY_RECORD_BUDGET: int = int(os.getenv("METAPI_MONTHLY_RECORD_BUDGET", "3000"))
    # Hard stop below the paid budget: no Metapi task is created once this
    # month's records reach it, whatever METAPI_MONTHLY_RECORD_BUDGET says.
    METAPI_GLOBAL_SAFETY_STOP: int = int(os.getenv("METAPI_GLOBAL_SAFETY_STOP", "2500"))
    # Records one workspace may use per calendar month (UTC). A plan overrides
    # it with plans.limits.records_per_month (admin-editable).
    METAPI_WORKSPACE_MONTHLY_RECORDS: int = int(os.getenv("METAPI_WORKSPACE_MONTHLY_RECORDS", "150"))
    # Records requested from Metapi per task, never more. The default equals
    # the largest task Helix sends today (the keyword step, METAPI_RESOLVE_COUNT
    # 30), so it changes nothing until lowered.
    METAPI_MAX_RECORDS_PER_TASK: int = max(1, int(os.getenv("METAPI_MAX_RECORDS_PER_TASK", "30")))
    # Monitors may not run more often than this (hours).
    MONITOR_MIN_INTERVAL_HOURS: int = int(os.getenv("MONITOR_MIN_INTERVAL_HOURS", "12"))
    # Permanent ad archive (see archive_service). The per-workspace cap bounds
    # storage; media larger than the byte cap keeps its text only.
    ARCHIVE_ENABLED: bool = os.getenv("ARCHIVE_ENABLED", "true").lower() == "true"
    ARCHIVE_MAX_ENTRIES_PER_ORG: int = int(os.getenv("ARCHIVE_MAX_ENTRIES_PER_ORG", "5000"))
    ARCHIVE_MAX_MEDIA_BYTES: int = int(os.getenv("ARCHIVE_MAX_MEDIA_BYTES", str(15 * 1024 * 1024)))
    ARCHIVE_MEDIA_HOST_SUFFIXES: tuple = tuple(
        h.strip().lower() for h in os.getenv(
            "ARCHIVE_MEDIA_HOST_SUFFIXES", "fbcdn.net,fbsbx.com,cdninstagram.com,facebook.com"
        ).split(",") if h.strip()
    )
    AI_MAX_OUTPUT_TOKENS: int = int(os.getenv("AI_MAX_OUTPUT_TOKENS", "2048"))
    AI_CALL_TIMEOUT_S: float = float(os.getenv("AI_CALL_TIMEOUT_S", "20"))
    AI_CALL_DEADLINE_S: float = float(os.getenv("AI_CALL_DEADLINE_S", "45"))
    AI_MAX_RETRIES: int = int(os.getenv("AI_MAX_RETRIES", "2"))

    # MONITORS (scheduled competitor watches)
    # The scheduler is whatever calls POST /api/monitors/tick with this secret
    # in the X-Cron-Secret header: a Render Cron Job, or any external cron.
    # When unset the tick endpoint refuses every request, so an unconfigured
    # deployment is closed rather than open.
    CRON_SECRET: str = os.getenv("CRON_SECRET", "")
    # A tick dispatches at most this many monitors, so a backlog cannot bury
    # the single web instance under concurrent scrapes.
    MONITOR_MAX_PER_TICK: int = int(os.getenv("MONITOR_MAX_PER_TICK", "3"))
    # The jobs worker ticks the monitor scheduler itself every N seconds, so
    # monitors run without an external cron. 0 turns the in-worker tick off.
    MONITOR_SCHEDULER_INTERVAL_S: int = int(os.getenv("MONITOR_SCHEDULER_INTERVAL_S", "300"))
    # At most one rolled-up monitor digest per user and workspace per window.
    MONITOR_DIGEST_INTERVAL_H: int = int(os.getenv("MONITOR_DIGEST_INTERVAL_H", "24"))
    # Consecutive absences before an ad is reported killed. See
    # creative_fingerprint: one absence is usually a flaky scrape.
    MONITOR_MISS_THRESHOLD: int = int(os.getenv("MONITOR_MISS_THRESHOLD", "2"))
    # A run returning fewer than this share of the monitor's active ads is
    # inconclusive, not a mass takedown. 0 disables the guard.
    MONITOR_PARTIAL_RATIO: float = float(os.getenv("MONITOR_PARTIAL_RATIO", "0.5"))
    MONITOR_PARTIAL_MIN_PRIOR: int = int(os.getenv("MONITOR_PARTIAL_MIN_PRIOR", "6"))
    # After this many partial runs in a row the smaller catalogue is accepted as
    # real, so a genuine shrink cannot freeze a monitor forever.
    MONITOR_PARTIAL_MAX_CONSECUTIVE: int = int(os.getenv("MONITOR_PARTIAL_MAX_CONSECUTIVE", "3"))
    # Consecutive failed runs before a monitor pauses itself, so a permanently
    # broken query stops burning credits.
    MONITOR_MAX_FAILURES: int = int(os.getenv("MONITOR_MAX_FAILURES", "5"))
    # How long a monitor run may take before the reconciler treats it as dead.
    MONITOR_RUN_TIMEOUT_S: int = int(os.getenv("MONITOR_RUN_TIMEOUT_S", "900"))
    # A run killed by a restart (reconciler: skipped_reason='service_restart')
    # is retried on the next tick instead of waiting a full cadence, at most
    # this many times in a row, so a monitor that crashes the process every
    # time cannot loop. 0 = never retry early (wait for the cadence).
    MONITOR_RESTART_MAX_RETRIES: int = max(0, int(os.getenv("MONITOR_RESTART_MAX_RETRIES", "2")))

    # EMAIL (Resend). Unset means email fan-out is skipped and only in-app
    # notifications are delivered; it is never a hard failure.
    # RESEND_FROM is the verified sender (planned: Helix <noreply@mail.cyreax.com>).
    # It is read only from the environment — never hardcoded as the From address.
    RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "")
    RESEND_FROM: str = os.getenv("RESEND_FROM", "")
    # Public support address. Reply-To on every transactional email, and the
    # address shown in those emails' footers. Not a secret.
    SUPPORT_EMAIL: str = os.getenv("SUPPORT_EMAIL", DEFAULT_SUPPORT_EMAIL)
    # Origin used to build links in emails and notifications.
    APP_BASE_URL: str = os.getenv("APP_BASE_URL", "http://localhost:3000").rstrip("/")



    model_config = SettingsConfigDict(
        case_sensitive=True,
        env_file=None,
        extra="ignore",
        env_ignore_empty=True,
    )


# ---------------------------------------------------------------------------
# CORS origins — parsed from env var, NOT from pydantic fields, because
# pydantic-settings tries to JSON-decode List[str] env vars which breaks
# comma-separated values.  This is the single source of truth for CORS
# origins throughout the app.
# ---------------------------------------------------------------------------
_LOCAL_CORS_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
)


def _parse_cors_origins(raw: str | None = None, environment: str = "development") -> List[str]:
    source = os.getenv("BACKEND_CORS_ORIGINS", "") if raw is None else raw
    source = (source or "").strip()
    if not source:
        return [] if environment == "production" else list(_LOCAL_CORS_ORIGINS)

    if source.startswith("["):
        try:
            parsed = json.loads(source)
        except json.JSONDecodeError:
            raise ValueError("BACKEND_CORS_ORIGINS must be a JSON array or comma-separated list") from None
        if not isinstance(parsed, list) or any(not isinstance(item, str) for item in parsed):
            raise ValueError("BACKEND_CORS_ORIGINS must contain only origin strings")
        values = parsed
    else:
        values = source.split(",")

    return [item.strip().rstrip("/") for item in values if item.strip()]


_REGEX_HOST_SUFFIX = re.compile(r"(\\\.[a-z0-9-]+){2,}\$$")
_REGEX_DOT_WILDCARD = re.compile(r"(?<!\\)\.[*+?{]")


def validate_cors_origin_regex(pattern: str) -> str:
    """Return a safe CORS origin regex, or "" when unset.

    The regex must be anchored, HTTPS-only, end in an escaped literal domain
    with at least two labels (e.g. ``\\.vercel\\.app$``), and must not use an
    unescaped ``.`` wildcard, so it cannot match an arbitrary host.
    """
    value = (pattern or "").strip()
    if not value:
        return ""
    if not value.startswith("^https://") or not value.endswith("$"):
        raise ValueError("BACKEND_CORS_ORIGIN_REGEX must start with ^https:// and end with $")
    if not _REGEX_HOST_SUFFIX.search(value):
        raise ValueError(
            "BACKEND_CORS_ORIGIN_REGEX must end with an escaped literal domain such as \\.vercel\\.app$"
        )
    if _REGEX_DOT_WILDCARD.search(value):
        raise ValueError("BACKEND_CORS_ORIGIN_REGEX must not use an unescaped . wildcard")
    try:
        re.compile(value)
    except re.error:
        raise ValueError("BACKEND_CORS_ORIGIN_REGEX is not a valid regular expression") from None
    return value


_ENVIRONMENT_ALIASES = {
    "production": "production",
    "prod": "production",
    "staging": "staging",
    "stage": "staging",
    "preview": "preview",
    "test": "test",
    "testing": "test",
    "development": "development",
    "dev": "development",
    "local": "development",
}


def classified_environment(cfg=None) -> str:
    """Return development, test, staging, or production."""
    source = settings if cfg is None else cfg
    raw = (getattr(source, "ENVIRONMENT", "") or "").strip().lower()
    if raw not in _ENVIRONMENT_ALIASES:
        raise RuntimeError(
            f"ENVIRONMENT={raw!r} is not a recognized class. "
            "Use development, test, staging, or production."
        )
    env = _ENVIRONMENT_ALIASES[raw]
    if env in ("development", "preview") and os.getenv("RENDER"):
        return "production"
    return env


def validate_boot_invariants(cfg) -> None:
    if cfg is None:
        cfg = settings
    env = classified_environment(cfg)
    errors = []

    url_settings = (
        ("PUBLIC_APP_BASE_URL", False),
        ("PUBLIC_API_BASE_URL", True),
        ("APP_BASE_URL", False),
        ("R2_PUBLIC_BASE_URL", False),
        ("R2_ENDPOINT_URL", False),
    )
    parsed_targets = {}
    for name, allow_relative in url_settings:
        value = getattr(cfg, name, "") or ""
        try:
            parsed_targets[name] = validate_http_target(
                value, name=name, environment=env, allow_relative=allow_relative
            )
        except ValueError as exc:
            errors.append(str(exc))
            parsed_targets[name] = None

    try:
        validate_database_target(
            getattr(cfg, "DATABASE_URL", "") or "",
            environment=env,
            allowed_remote_host=getattr(cfg, "ALLOWED_REMOTE_DATABASE_HOST", "") or "",
            production_host=getattr(cfg, "PRODUCTION_DATABASE_HOST", "") or "",
        )
    except ValueError as exc:
        errors.append(str(exc))

    raw_cors = getattr(cfg, "BACKEND_CORS_ORIGINS", "") or ""
    try:
        origins = _parse_cors_origins(raw_cors, env)
    except ValueError as exc:
        errors.append(str(exc))
        origins = []

    for origin in origins:
        try:
            validate_http_target(
                origin, name="BACKEND_CORS_ORIGINS", environment=env, origin_only=True
            )
        except ValueError as exc:
            errors.append(str(exc))

    try:
        validate_cors_origin_regex(getattr(cfg, "BACKEND_CORS_ORIGIN_REGEX", "") or "")
    except ValueError as exc:
        errors.append(str(exc))

    if env == "production":
        for name in ("PUBLIC_APP_BASE_URL", "APP_BASE_URL"):
            parsed = parsed_targets.get(name)
            if not getattr(cfg, name, "") or parsed is None or is_loopback_host(parsed.hostname):
                errors.append(f"{name} must be explicitly configured with a public HTTPS origin")
        if not raw_cors.strip() or not origins:
            errors.append("BACKEND_CORS_ORIGINS must be explicitly configured in production")

        if getattr(cfg, "HELIX_DISPATCH_INLINE", False):
            errors.append("HELIX_DISPATCH_INLINE must be false when ENVIRONMENT=production")
        if getattr(cfg, "AUTH_DEV_RESET_RETURN", False):
            errors.append("AUTH_DEV_RESET_RETURN must be false when ENVIRONMENT=production")
        secret = getattr(cfg, "SECRET_KEY", "") or ""
        if len(secret) < 32:
            errors.append("SECRET_KEY must contain at least 32 characters in production")
        encryption_key = getattr(cfg, "CREDENTIAL_ENCRYPTION_KEY", "") or ""
        if not encryption_key or encryption_key == secret:
            errors.append("CREDENTIAL_ENCRYPTION_KEY must be set and differ from SECRET_KEY")
        if not getattr(cfg, "RESEND_API_KEY", "") or not getattr(cfg, "RESEND_FROM", ""):
            errors.append("RESEND_API_KEY and RESEND_FROM must be set in production")
        if getattr(cfg, "APIFY_ENABLED", False) and not getattr(cfg, "APIFY_API_TOKEN", ""):
            errors.append("APIFY_API_TOKEN must be set when APIFY_ENABLED=true in production")
        for name in ("GROQ_MODEL", "GEMINI_TEXT_MODEL"):
            if not getattr(cfg, name, ""):
                errors.append(f"{name} must be set in production")

    support_email = (getattr(cfg, "SUPPORT_EMAIL", "") or "").strip()
    if support_email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", support_email):
        errors.append("SUPPORT_EMAIL must be an email address")

    if errors:
        prefix = (
            "Refusing to serve production traffic"
            if env == "production"
            else "Refusing to serve with unsafe configuration"
        )
        raise RuntimeError(f"{prefix}: " + "; ".join(errors))



def _is_production(cfg) -> bool:
    """Same classification as the docs gate: aliases, and Render, count."""
    try:
        return classified_environment(cfg) == "production"
    except RuntimeError:
        return False


def effective_trusted_proxy_cidrs(cfg=None) -> str:
    """Production on Render sits behind Render's private proxy (10.0.0.0/8).
    Without trusting it every client shares the proxy's address and one
    bucket, so a single caller can lock sign-in for everyone. An explicit
    TRUSTED_PROXY_CIDRS (any value) always wins."""
    cfg = cfg or settings
    raw = (getattr(cfg, "TRUSTED_PROXY_CIDRS", "") or "").strip()
    if raw:
        return raw
    if _is_production(cfg):
        return "10.0.0.0/8"
    return ""

def effective_client_ip_header(cfg=None) -> str:
    """The header that carries the real client IP, or "" to use the peer.

    On Render every public request passes Cloudflare, which overwrites
    cf-connecting-ip with the real client address. Observed 2026-11-12
    (masked probe, docs/SECURITY_AUDIT.md A1): with a forged
    X-Forwarded-For: 203.0.113.77 the header still held the real client,
    while uvicorn's rewritten peer became the forged 203.0.x.x.
    """
    cfg = cfg or settings
    raw = (getattr(cfg, "CLIENT_IP_HEADER", "") or "").strip().lower()
    if raw == "none":
        return ""
    if raw:
        return raw
    if _is_production(cfg):
        return "cf-connecting-ip"
    return ""

settings = Settings()

# Module-level list used by main.py CORS middleware.
# Import as:  from app.core.config import cors_origins
cors_origins: List[str] = _parse_cors_origins()


def _cors_origin_regex_or_none() -> str | None:
    try:
        return validate_cors_origin_regex(os.getenv("BACKEND_CORS_ORIGIN_REGEX", "")) or None
    except ValueError:
        return None  # validate_boot_invariants refuses to boot with the reason


cors_origin_regex: str | None = _cors_origin_regex_or_none()
