# Helix Intelligence

Helix Intelligence is a competitive-ad-intelligence workstation with three
features:

- **Discover** — search competitor ad libraries, run the search as a durable
  background job, and browse the resulting ads (sorted by days active by
  default). Live.
- **Monitors** — saved Discover searches that re-run on a schedule and report
  new, stopped and rewritten ads. Shown when the workspace is granted the
  `monitors` flag.
- **Boards and share links** — save ads into boards and produce a report
  link. Shown when the workspace is granted the `swipe_files` flag.

Every new account without a paid plan gets a 7-day free trial
(`SIGNUP_TRIAL_DAYS`, default 7; no card). After it, access is granted manually
by a platform administrator, or bought through Whop checkout when it is configured
(`WHOP_*`, see DEVELOPMENT.md "Whop billing"; off by default). W8 removed Create, Intelligence, Performance, the
dashboard, Scout/Lead generation and API keys (see `AUDIT-W8.md`). There is no
faked data or fake UI standing in for unbuilt product.

Read this file first, then follow the links below for the area you're
touching. All of these documents are written for a developer or AI agent
with no prior context on this conversation.

## Documentation map

| Document | Read this for |
|---|---|
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Frontend stack, project structure, component architecture, the page → hook → service contract, data models |
| [`API_CONTRACTS.md`](./API_CONTRACTS.md) | The FastAPI service contracts, request/response shapes, how the data boundary works |
| [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) | Colour, type and radius tokens, UI primitives, RTL and copy rules |
| [`DEVELOPMENT.md`](./DEVELOPMENT.md) | How to run locally, how to build, environment variables, known TODOs, PLANNED integrations, status reporting rules |

## Status & Reporting Rules

**Rule**: Never claim “zero bugs,” “fully functional,” or “production healthy” from code inspection alone.

When reporting status, changes, or PRs:
1. **What changed** (files modified)
2. **What was verified** (browser / curl / unit tests / none)
3. **What remains unverified** (production / end-to-end flows not yet tested)
4. **P0 next step only**

`main` deploys to Render (free web service `helix-intelligence-ai`, Ohio) and
Vercel. For the W8 release, follow `docs/w8/release-plan.md`: turn Render
auto-deploy off before merging, and hold the Vercel production deployment
until the new backend is healthy.

[Continue working on v0 →](https://v0.app/chat/projects/prj_EHmR27b76XzctNqInu1YZp1CDzTB)

