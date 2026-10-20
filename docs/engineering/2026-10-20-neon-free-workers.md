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