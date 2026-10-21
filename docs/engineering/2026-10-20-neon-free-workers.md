# Neon Free worker optimization (Issue #251)

Status 20/10/2026: WIP; **not deployed**.

## Motivation
The main sales and notification queues had a hard 250ms PostgreSQL poll. This risks keeping Neon compute active even without customers. OCI services are up but API readiness returned 503 database:error; Neon previously reported a quota exceeded. The specific quota type remains unknown without authenticated Neon console metrics.

## Design
- Webhook persists a message and its sales job in a PostgreSQL transaction; only after commit does it wake the worker.
- Jobs, claim tokens, lease recovery and retries remain in the existing durable tables.
- Due jobs and notification reminders are scheduled from persisted database timestamps.
- Newly started and recently active workers briefly poll quickly for low latency and recovery. Once idle, periodic fallback runs every 15 minutes and the Neon database can suspend.
- In-flight wake signals are retained; notification and media retention workers also respond to successful user mutations and commercial decisions.
- Human takeover inactivity remains a 15-minute rule, now with independently scheduled checks per conversation.
- Media raw retention continues to follow the approved 30-day post-closure policy.

## Limitation and upgrade route
Database writes from other processes that do not signal this app may wait up to 15 minutes after the warm phase. Do not deploy without validating every producer. After receiving first customer payment, prefer an external durable event queue or alternative notification mechanism with metrics and dead-letter monitoring, not permanent background SQL polling. Keep tenant RLS and idempotency.

No schema/data migrations or paid accounts were created. Do not assume this patch restores a project already over quota.

## Evidence and release blockers
- Typechecks API/database, ESLint, Prettier and four scheduler unit tests passed.
- On 48 commercial integration cases, unchanged main had 16 failures and patch had 15, so the suite is not green; compare with T1 test-fix branch before deploy.
- Independent Codex CLI audit blocked by connector/model errors.
- Require green regression, backup/rollback, Neon quota diagnostics, readiness HTTP 200 and real WhatsApp/panel smoke before production.

## Historical PR #252 validation notes (superseded by current-state and #257)

## Integration validation update, 20 Oct 2026

- Additional isolated worktree: validate/neon-idle-t1-251 at commit 8025053, applying this patch on T1 feature HEAD 5efc27f (commercial test fixes and security dependency patches already included).
- T1 plus Neon optimization: full Vitest 265 of 265 tests passed across 38 files, duration 162 seconds, disposable local PostgreSQL, no Neon/customer data.
- Critical sales, alerts and media subset: 48 of 48 tests passed, including 38 sales-worker cases.
- API/database TypeScript and focused ESLint passed.
- PR #252 (base main) remote engineering currently fails at dependency vulnerability audit, because the published main branch still lacks T1 security patch. CI cannot be declared green solely from local results.
- Production OCI API readiness still HTTP 503 with database:error; the authenticated Neon console redirects to sign-in. No backup, quota-type confirmation or production release completed.
- Independent Codex review remains blocked by CLI/provider connectivity; the coordinator conducted local diff and regression checks, but must not describe Codex approval as completed.
- Release remains blocked until real Neon capacity restoration, verified backup, CI green and WhatsApp/panel smoke.
## Neon Console evidence (2026-10-20, 16:52 America/Sao_Paulo)

- The Free project pulso-controlled/main is suspended after exhausting compute quota.
- Confirmed 110.09 / 100 CU-hours (since Sep 30). Storage is only 106.84 MB, transfer 1.05 GB. Cause: compute, not storage.
- Another existing Free project Modelo-Chat-Bot/production shows 0 CU-hours and 0 kB storage, but is not an authorized or verified data/auth copy.
- Created one manual snapshot for pulso-controlled/main at 2026-10-20T19:52:47Z. Neon reports success and no expiry. Restore not tested. No other manual slots on Free.
- No .dump or .backup files found in checked local workspace or common OCI Pulso folders. This does not rule out offsite backups.
- No changes to billing, production DB connection, project count or deploy. API readiness still 503 database:error.
- Per Neon official Free FAQ: compute resets next monthly consumption period and suspension preserves stored data. Switching to a new project does not move production identity, tenant data or sessions.
- Blocker: source DB cannot serve pg_dump while suspended. Avoid switching application to empty second project; preserve original records.
- Before declaring recovery: live compute restored, independent external dump+restore verification, gated deploy, Meta webhook and admin panel smoke.
- Official reference: https://neon.com/blog/neon-free-plan-1-gb-per-project
- Official FAQ: https://github.com/neondatabase/website/blob/main/content/faqs/free-plan-limits-and-quotas.md

## Free Neon recovery progress (2026-10-20)

- Target: existing Free project Modelo-Chat-Bot, branch production. Started at 0 CU-h and without old conversation data.
- Managed Better Auth enabled on target, but no verified founder email/account migrated. Owner and platform roles still require a verified auth account.
- Official T1+T2 branch schema prepared via existing release-migrate-and-check script. Result: 23/23 migrations applied and connection confirmed. No old conversation, contact, CRM or payment data imported.
- New connection secret protected with Windows user DPAPI outside Git. No passwords or tokens checked into source.
- OCI runtime, public WhatsApp webhook, panel, and old paused Neon project left untouched.
- Remaining blockers: founder identity, two approved number roles, safe Meta binding, comprehensive green CI, reviewed worker optimization, tested rollback and end-to-end smoke.

## Readiness checkpoint — founder login and remote CI (2026-10-20)

- New Free project Modelo-Chat-Bot remains isolated from paused legacy pulso-controlled; no production DNS, webhook, billing or OCI changes.
- Neon Managed Better Auth has one founder login identity created manually. Email ownership and session are still UNVERIFIED; no platform_admins/OWNER grants assigned yet. No personal email address or auth subject is stored in this file.
- Trusted Auth origins added in target project only: http://127.0.0.1:5173 for temporary local testing, and https://pulsoadm.dashblock.fun for future authorized cutover.
- Temporary local-only API (127.0.0.1:3001) and panel (127.0.0.1:5173) validated against new Neon: readiness HTTP 200, SALES_WORKER_ENABLED=false, no live AI or WhatsApp sender; user password recovery endpoint request accepted after trusted origins configured. Actual email receipt and sign-in remain pending human verification.
- Integration draft PR #254: both GitHub engineering jobs passed; preflight jobs passed. Local combined run 272/272 Vitest, 13/13 Playwright, package typechecks and relevant formatting/lint passed. PR remains draft, no merge/deploy.
- Next gating decision: founder must open the reset/verification email on the SAME PC as local panel (localhost callback), create their own password privately, sign in. Only then can the verified identity receive platform_admins plus independent OWNER membership in the demonstration tenant, followed by Meta number binding, backup/rollback and a separate approved production cutover.
- Remove localhost trusted Auth origin and stop temporary local servers after founder login validation. Do not claim the public Pulso recovered before OCI readiness and Meta smoke confirm it.
