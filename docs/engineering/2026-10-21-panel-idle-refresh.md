# Neon Free panel idle refresh (Issue #258)

Status 21/10/2026: implemented in worktree `brnprotagonist/fix-neon-free-ui-258`; **not deployed**; no merge, no Neon/Meta/OCI change.

## Motivation

`docs/audits/2026-10-21-neon-idle-auth-followup.md` showed the panel could keep Neon awake even with the optimized workers: four UI loops polled the database every 3 seconds for as long as the tab stayed visible.

## Polling callers mapped

- `apps/web/src/app.tsx` — general panel refresh (conversations, action center, opportunities, clients, settings summary) at 3s;
- `apps/web/src/app.tsx` — conversation detail at 3s while a conversation is selected;
- `apps/web/src/app.tsx` — metrics at 3s while on Métricas;
- `apps/web/src/settings.tsx` — settings view at 3s while on Configurações.

Out of scope and untouched: API `/readiness` SQL probe, durable worker 15-minute recovery sweeps, HUMAN_ACTIVE 15-minute return, Meta commit-before-wake, tenant guards, retries and API semantics.

## Design (`apps/web/src/panel-refresh.ts`)

- While an operator interacts (pointer, key, touch or wheel) a visible panel keeps the existing responsive 3-second cadence.
- After 120 seconds without interaction, tab reactivation or mutation, scheduled polling stops: no 3s or 60s background poll remains.
- Suspended panels wake on a bounded recovery sweep aligned to one shared 15-minute grid (same cadence as the durable workers), so all open panels form a single wake group and Neon can scale to zero between sweeps.
- Any interaction after suspension, any tab reactivation (visibilitychange to visible) and any user mutation refresh immediately and restore the 3s cadence. Mutations already refresh directly (`refreshCollections`, `loadConversation`, settings `refresh`) and their click/keydown also re-arms the active window.
- Hidden tabs never fetch; returning to the tab refreshes immediately.
- Session-expiry observation (401 → login screen) keeps working: it rides the same panel polling while active and the recovery sweep when idle.

## Tests and checks executed

- New fake-timer unit tests `apps/web/tests/panel-refresh.test.ts` (6 cases: active cadence + suspension, interaction wake, reactivation, hidden tab, aligned wake group, stop): PASS.
- Vitest web project: 7/7 PASS. API `idle-worker-scheduler.test.ts`: 4/4 PASS (unchanged).
- Full local Vitest without `TEST_DATABASE_URL`: 142 passed / 136 skipped, exit 0.
- `pnpm --filter @pulso/web typecheck`: PASS. `pnpm lint`: PASS. Prettier on changed files: PASS.
- Playwright/E2E: **not executed** on this host (no disposable PostgreSQL — no docker/psql). E2E flows that depend on polling (`login.spec.ts` message-appears-without-reload, session-expiry) interact within the 120s active window and are expected to keep passing; this remains unverified here.

## Unverified / residual risks

- Live Neon CU-h delta, scale-to-zero with an open idle panel, and probe cadence of `/readiness`: **unverified**; requires the isolated candidate measurement gate from the audit, not performed here.
- A visible panel whose operator does not interact for over 120s can show data up to 15 minutes stale until the recovery sweep, an interaction, a mutation or a tab switch; any click/scroll/keypress refreshes immediately.
- Independent read-only review of this diff is still pending.
- No schema, config or dependency changes; rollback is restoring the previous `apps/web/src` polling code.
