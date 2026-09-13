# Pulso Demo Interactive Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enviar uma abertura comercial em três mensagens com reply buttons no primeiro contato do Pulso Demo e rotear o clique de forma explícita antes da IA responder.

**Architecture:** O fluxo inicial é configuração versionada opcional do Playbook, persistida em `playbook_versions.entry_flow`. O worker reutiliza o mecanismo atual de decisão persistida e `sent_reply_parts` para enviar a abertura sem chamar o modelo. Respostas `button_reply` são persistidas com ID/título e entram no Context Pack como rota explícita.

**Tech Stack:** TypeScript, Fastify, PostgreSQL/Neon, WhatsApp Cloud API, Vitest, OpenAI structured outputs.

**Spec:** `docs/superpowers/specs/2026-09-13-pulso-demo-interactive-entry-design.md`

## Global Constraints

- Apenas Playbooks com `entry_flow` recebem o menu inicial.
- Pulso Demo usa exatamente `HIRE`, `HOW_IT_WORKS` e `QUESTIONS` com a copy aprovada na spec.
- No primeiro contato com `entry_flow`, o modelo não é chamado.
- Texto livre continua funcionando.
- Reutilizar idempotência e estados de envio existentes; não criar scheduler nem segundo worker.
- Não adicionar dependências.
- Não reduzir regras atuais de tenant isolation, `HUMAN_ACTIVE`, knowledge grounding ou segurança comercial.

---

### Task 1: Versionar entry flow com o Playbook

**Files:**
- Create: `packages/database/migrations/0015_playbook_entry_flow.sql`
- Modify: `packages/database/src/sales.ts`
- Modify: `packages/database/src/index.ts`
- Create: `docs/clients/pulso-demo/ENTRY-FLOW.json`
- Modify: `docs/clients/pulso-demo/PLAYBOOK.md`
- Test: `apps/api/tests/sales-worker.test.ts`

**Interfaces:**
- Produces: `PlaybookEntryFlow`, `PlaybookEntryMessage`, `PlaybookEntryButton` exported from `@pulso/database`.
- Produces: `PublishPlaybookInput.entryFlow?: PlaybookEntryFlow | null`.
- Produces: `SalesContextData.playbook.entryFlow` and `SalesContextData.entryFlowSent`.

- [ ] Add a failing database-backed test publishing a Playbook with `entryFlow`, loading sales context and asserting the exact entry config plus `entryFlowSent=false` before the guided opening finishes.
- [ ] Run the focused test with `TEST_DATABASE_URL` in CI-compatible PostgreSQL and confirm RED.
- [ ] Add migration `0015` with nullable `playbook_versions.entry_flow jsonb`, `conversations.entry_flow_sent_at`, and interaction metadata columns on `messages` needed by Task 2.
- [ ] Extend Playbook publication to persist `entry_flow` and reject same-version republishes when config differs.
- [ ] Load `entry_flow` and the explicit entry-flow delivery marker in `loadSalesContextData`.
- [ ] Add `ENTRY-FLOW.json` with the exact three approved messages and buttons and bump Pulso Demo to `0.4-demo` with route rules.
- [ ] Run focused tests and commit.

### Task 2: Ingerir button replies como rota explícita

**Files:**
- Modify: `apps/api/src/whatsapp/webhook.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/src/sales.ts`
- Modify: `apps/api/src/sales/contracts.ts`
- Modify: `apps/api/src/sales/context.ts`
- Test: `apps/api/tests/whatsapp-webhook.test.ts`
- Test: `apps/api/tests/context.test.ts`

**Interfaces:**
- Produces: `IncomingWhatsAppMessage.interaction: { id: string; title: string } | null`.
- Produces: `ContextPack.entry_route: { id: string; title: string } | null`.

- [ ] Add a failing webhook test for Meta `interactive.button_reply` asserting ID/title persistence and job enqueue.
- [ ] Add a failing context test asserting a valid entry button ID becomes `entry_route` while unknown IDs do not.
- [ ] Extend webhook schema/parser for `interactive.button_reply` and keep the visible title as `textBody`.
- [ ] Persist interaction ID/title in `messages` and enqueue interactive replies as sales work.
- [ ] Load interaction metadata into recent messages and expose a validated `entry_route` based on the active Playbook `entry_flow`.
- [ ] Add a Motor rule that explicit `entry_route` controls which approved Playbook route to follow without expanding capabilities.
- [ ] Run focused tests and commit.

### Task 3: Enviar reply buttons pela Meta

**Files:**
- Modify: `apps/api/src/sales/contracts.ts`
- Modify: `apps/api/src/sales/meta.ts`
- Modify: `apps/api/src/server.ts`
- Test: `apps/api/tests/provider-readiness.test.ts`

**Interfaces:**
- Produces: `WhatsAppReplyButtonsSender` with `{ phoneNumberId, to, body, buttons }`.
- Extends: `SalesExternalAdapters.sendWhatsAppReplyButtons`.

- [ ] Add a failing provider test asserting the exact Meta payload for three reply buttons.
- [ ] Implement the sender using the existing `createMetaMessageSender` error/id handling.
- [ ] Wire the sender into production adapters.
- [ ] Run focused tests and commit.

### Task 4: Interceptar primeiro contato antes da IA

**Files:**
- Modify: `apps/api/src/sales/contracts.ts`
- Modify: `apps/api/src/sales/worker.ts`
- Modify: `packages/database/src/sales.ts`
- Test: `apps/api/tests/sales-worker.test.ts`

**Interfaces:**
- Produces: persisted `EntryFlowDecision` with kind `ENTRY_FLOW`, Playbook version and configured messages.
- Reuses: `conversation_jobs.decision`, `decision_generation`, `send_state`, `sent_reply_parts`.

- [ ] Add a failing sales-worker test for a fresh Pulso Demo conversation: zero model calls, three sends in order, final send interactive, all three outbound messages persisted.
- [ ] Add a failing retry test where the first entry part is already persisted and only remaining parts are sent.
- [ ] Define `EntryFlowDecision` as a second persisted decision shape without changing the AI `SalesTurnDecision` schema.
- [ ] Before model decision, when `entryFlow` exists and `entryFlowSent=false`, save the deterministic entry decision.
- [ ] Send each entry message using text or reply-buttons adapter according to its type, persisting `message_type` correctly through the existing per-part completion path and setting `entry_flow_sent_at` only on the final confirmed entry part.
- [ ] Keep the existing uncertain-send behavior unchanged.
- [ ] Run focused tests and commit.

### Task 5: Validar ponta a ponta e preparar rollout

**Files:**
- Modify only if verification finds a defect.

**Interfaces:**
- Consumes all previous tasks.

- [ ] Run `pnpm preflight`.
- [ ] Run `pnpm typecheck`.
- [ ] Run `pnpm lint`.
- [ ] Run `pnpm format:check`.
- [ ] Run `pnpm test` with PostgreSQL available.
- [ ] Run Core/Client Evals and release migration readiness.
- [ ] Run `git diff --check` and review the complete diff for unrelated changes or secrets.
- [ ] Push the focused branch and open a PR linked to the implementation issue.
- [ ] After CI green and authorized merge, merge to `main`, confirm Railway `SUCCESS`, apply release migrations, publish Pulso Demo `0.4-demo` with `ENTRY-FLOW.json`, and verify `/health`, `/readiness`, worker allowlist, active Playbook and zero pending/uncertain jobs.
