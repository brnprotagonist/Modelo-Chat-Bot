# Neon Free: idle and Auth audit - 21 Oct 2026

Status: BLOCKED FOR PRODUCTION. Read-only via Gate; no Neon/OCI/Meta changes.

## Verified evidence
- PR #257 head fddc135: remote run 39635085334 engineering and preflight both succeeded.
- Public API /readiness still HTTP 503 (legacy database).
- Authenticated Neon console: existing Free project Modelo-Chat-Bot, production branch; usage 0.44 CU-h / 34.47 MB; minimum 0.25 CU, scale to zero after 5 minutes. Monitoring shows inactive periods **while target is disconnected from the Pulso runtime**. This is not operational savings proof.
- Better Auth: one identity exists but EMAIL VERIFIED=false. No email, ID, token or secret logged. Founder must privately confirm identity before ADMIN/OWNER grants.

## New cost blocker
- apps/api/src/sales/worker.ts, notifications/worker.ts, media.ts schedule recovery every 15 minutes after warm phase. Sales human takeover sweep also runs every 15 minutes. privacy/worker.ts runs hourly.
- apps/web/src/app.tsx (general panel, conversation, metrics) and settings.tsx poll every **3 seconds while visible**, potentially defeating scale-to-zero even with optimized workers.
- apps/api/src/app.ts: /health does not query SQL, but /readiness calls database.ready(); frequent external probes may also keep the database awake. Actual probe cadence unmeasured.
- Illustrative *model only*, not telemetry: at 0.25 CU and 5 minutes active after each 15-minute query, a single aligned wake group uses about 60 CU-h over 30 days. Separate offset wake groups can cost more. Continuous awake time for 30 days at 0.25 CU is **180 CU-h**, above observed 100 CU-h Free monthly allowance. No production cost guarantee yet.

## Before requesting production authorization
1. User privately verifies Better Auth email and signs in; then validate real app-role RLS, membership, separate PLATFORM_ADMIN / OWNER permissions.
2. Via Orca development workflow: mitigate visible-tab polling and coordinate idle wakes without breaking 15-minute human takeover or durable retries. Keep explicit refresh and useful live conversations. Test via disposable PostgreSQL.
3. Measure CU-h delta / scale-to-zero with isolated candidate API and panel, no live Meta sender or AI; record active-vs-idle and probing cadence, ensuring 100 CU-h budget.
4. Verify Meta WABA/Phone Number ID, allowlist, no double webhook, backup/rollback, then request user authorization for exact commit/environment/actions before deploy or cutover.
5. Independent full worker review remains pending: prior Codex attempt hit usage limit. Passing RLS patch review is not equivalent.

Original data is test-only and does not need recovery per user; no paid upgrade, main merge, deploy, live message or DATABASE_URL switch was performed.
