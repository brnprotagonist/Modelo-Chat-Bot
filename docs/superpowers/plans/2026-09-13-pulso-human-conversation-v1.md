# Pulso Human Conversation v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Pulso generate and safely send one to three short WhatsApp-style reply bubbles per turn, with measurable human-conversation rules and no regression in commercial guardrails.

**Architecture:** Keep a single AI decision call per turn. Replace the canonical `reply` string with ordered `reply_parts`, persist confirmed outbound parts on the existing `conversation_jobs` row, and treat each part as its own guarded send so a confirmed first bubble is never duplicated when a later bubble retries. Extend the existing Playbook and eval infrastructure instead of adding a second rewriting agent or a new service.

**Tech Stack:** TypeScript, Zod, Fastify worker runtime, PostgreSQL/Neon, Vitest, OpenAI Responses API through the existing gateway, Meta WhatsApp Cloud API.

**Spec:** `docs/superpowers/specs/2026-09-13-pulso-human-conversation-v1-design.md`

## Global Constraints

- The canonical AI reply representation is `reply_parts`, with 1 to 3 non-empty ordered strings.
- A single model call must produce both commercial decision fields and final reply parts.
- Humanization never overrides tenant isolation, backend authorization, `HUMAN_ACTIVE`, payment, price, discount, deadline, availability, stock, warranty, knowledge-source, or prompt-injection guardrails.
- Confirmed WhatsApp parts must never be resent automatically.
- A send whose Meta outcome is uncertain must stop automatic continuation and create the same critical safety path used today.
- Each confirmed reply part is persisted as a separate outbound `messages` row.
- No second rewrite model, fine-tuning, fake typing indicator, random delay, or intentional spelling mistakes.
- No production deploy or real WhatsApp smoke is part of this implementation branch.

---

### Task 1: Make `reply_parts` the single response contract

**Files:**
- Modify: `apps/api/src/sales/contracts.ts`
- Modify: `apps/api/src/sales/worker.ts`
- Modify: `apps/api/src/sales/openai.ts`
- Modify: existing decision fixtures under `apps/api/tests/*.test.ts`
- Test: `apps/api/tests/openai-sales.test.ts`
- Test: `apps/api/tests/sales-worker.test.ts`

**Interfaces:**
- Produces: `SalesTurnDecision['reply_parts']` as a tuple-like array of 1 to 3 strings.
- Produces: deterministic guardrail validation over `decision.reply_parts.join('\n')`.
- Consumes: existing `SalesTurnDecision` commercial fields unchanged.

- [ ] **Step 1: Write failing schema tests**

Add tests that prove:

```ts
expect(salesDecisionSchemaForContext(context).safeParse({
  ...baseDecision,
  reply_parts: ['A gente consegue te ajudar com isso'],
}).success).toBe(true);

expect(salesDecisionSchemaForContext(context).safeParse({
  ...baseDecision,
  reply_parts: ['um', 'dois', 'tres', 'quatro'],
}).success).toBe(false);
```

Remove `reply` from `baseDecision` so the test also proves `reply` is no longer canonical.

- [ ] **Step 2: Run the focused tests and verify RED**

Run:

```bash
pnpm --filter @pulso/api test -- openai-sales.test.ts
```

Expected: FAIL because `reply_parts` is not accepted and `reply` is still required.

- [ ] **Step 3: Implement the minimum schema change**

In `apps/api/src/sales/contracts.ts`, replace:

```ts
reply: z.string().min(1).max(2_000),
```

with:

```ts
reply_parts: z.array(z.string().trim().min(1).max(600)).min(1).max(3),
```

Do not keep both fields in the final schema.

- [ ] **Step 4: Move deterministic content guardrails to all parts**

In `apps/api/src/sales/worker.ts`, validate commercial value and unauthorized payment confirmation against:

```ts
const replyText = parsed.data.reply_parts.join('\n');
```

Keep the current regexes and error semantics unchanged.

- [ ] **Step 5: Strengthen the system instruction without adding a second model call**

Update `apps/api/src/sales/openai.ts` so the model is explicitly told:

```text
Produza de 1 a 3 mensagens curtas em reply_parts.
Uma mensagem é o padrão; use duas quando resposta e pergunta ficarem mais naturais separadas.
Evite paráfrase desnecessária, prefixos repetitivos como "Entendi" e "Perfeito", ponto e vírgula, travessão e linguagem corporativa em conversa comum.
Zero perguntas é válido. Faça pergunta só quando ela desbloquear a resposta ou o próximo passo.
```

Do not add stylistic logic outside the prompt in this task.

- [ ] **Step 6: Update test fixtures mechanically**

For every `SalesTurnDecision` fixture, replace:

```ts
reply: 'texto'
```

with:

```ts
reply_parts: ['texto']
```

For fixtures that intentionally test forbidden prices/payment confirmation, put the forbidden text in one element of `reply_parts`.

- [ ] **Step 7: Run focused unit tests and verify GREEN**

Run:

```bash
pnpm --filter @pulso/api test -- openai-sales.test.ts sales-worker.test.ts
```

Expected: schema-focused tests pass; database-backed tests may remain skipped when `TEST_DATABASE_URL` is absent.

- [ ] **Step 8: Commit the contract slice**

```bash
git add apps/api/src/sales/contracts.ts apps/api/src/sales/openai.ts apps/api/src/sales/worker.ts apps/api/tests
git commit -m "feat: add multipart sales replies"
```

---

### Task 2: Persist confirmed reply parts on the existing job row

**Files:**
- Create: `packages/database/migrations/0014_sales_reply_parts.sql`
- Modify: `packages/database/src/sales.ts`
- Test: `apps/api/tests/sales-worker.test.ts`

**Interfaces:**
- Consumes: `reply_parts` from Task 1.
- Produces: `ClaimedSalesJob.sentReplyParts: Array<{ index: number; externalMessageId: string; body: string }>`.
- Produces: `completeSalesSendPart(job, part, isFinal): Promise<void>`.
- Keeps: `beginSalesSend(job): Promise<boolean>` as the per-part transition from `NONE` to `SENDING`.

- [ ] **Step 1: Write a failing integration test for partial progress**

Add a database-backed test where the decision has two parts:

```ts
reply_parts: [
  'A Pulso consegue cuidar desse primeiro contato enquanto você tá ocupado',
  'Isso acontece mais durante o dia ou à noite?',
]
```

The fake sender returns success for part 1 and a retryable `MetaSendError` for part 2. Assert after the first attempt:

- exactly one outbound message row exists;
- the job is not processed yet;
- persisted confirmed parts contains index `0` and its Meta message id;
- the first bubble was sent only once.

- [ ] **Step 2: Run the focused integration test and verify RED**

Run with the repository's controlled test database command used for database-backed API tests.

Expected: FAIL because confirmed part state does not exist and the worker still treats the whole response as one send.

- [ ] **Step 3: Add the minimum migration**

Create `0014_sales_reply_parts.sql`:

```sql
ALTER TABLE conversation_jobs
  ADD COLUMN sent_reply_parts jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(sent_reply_parts) = 'array');
```

No new table is needed for v1 because each conversation has one durable job row and the state is generation-local.

- [ ] **Step 4: Reset part state only when saving a new decision**

In `saveSalesDecision`, set:

```sql
sent_reply_parts = '[]'::jsonb
```

at the same time a decision for a new generation is persisted.

Do not clear it in a retry of the same persisted decision.

- [ ] **Step 5: Return persisted parts when claiming a job**

Extend the claim query to return `sent_reply_parts` and map it to:

```ts
sentReplyParts: Array<{
  index: number;
  externalMessageId: string;
  body: string;
}>;
```

Reject malformed persisted entries defensively instead of silently guessing.

- [ ] **Step 6: Replace whole-response completion with per-part completion**

Add:

```ts
completeSalesSendPart(
  job: ClaimedSalesJob,
  part: { index: number; externalMessageId: string; body: string },
  isFinal: boolean,
): Promise<void>
```

Inside one database transaction:

1. insert the outbound `messages` row with the part's Meta id and body;
2. append the part to `sent_reply_parts` only if that index is not already present;
3. update `conversations.updated_at`;
4. if `isFinal`, set `processed_generation`, clear claim/lease, and set `send_state='SENT'`;
5. otherwise clear only `send_state` back to `NONE`, leaving the active claim intact so the same worker can acquire the next per-part send transition safely.

Keep closing the existing critical-block pendencies only when the final part completes.

- [ ] **Step 7: Preserve the uncertainty boundary**

The safe states are:

```text
NONE -> beginSalesSend -> SENDING
SENDING -> completeSalesSendPart(non-final) -> NONE
SENDING -> completeSalesSendPart(final) -> SENT
SENDING + process crash before DB confirmation -> UNCERTAIN on recovery
```

This distinction is what makes a confirmed first part resumable while an accepted-but-unpersisted part remains blocked against duplicate resend.

- [ ] **Step 8: Run the partial-progress test and verify GREEN**

Expected: first part persisted once, second part pending, generation not complete.

- [ ] **Step 9: Commit the persistence slice**

```bash
git add packages/database/migrations/0014_sales_reply_parts.sql packages/database/src/sales.ts apps/api/tests/sales-worker.test.ts
git commit -m "feat: persist multipart sales progress"
```

---

### Task 3: Send remaining bubbles sequentially without duplicates

**Files:**
- Modify: `apps/api/src/sales/worker.ts`
- Modify: `apps/api/tests/sales-worker.test.ts`

**Interfaces:**
- Consumes: `decision.reply_parts`.
- Consumes: `job.sentReplyParts`.
- Consumes: `database.beginSalesSend(job)` and `database.completeSalesSendPart(...)`.
- Produces: one Meta send per unsent part, in index order.

- [ ] **Step 1: Write a failing restart/retry test**

Extend the two-part scenario so a later worker claims the same generation after the retry window and succeeds on part 2.

Assert:

```ts
expect(sentBodies).toEqual([
  firstPart,
  secondPart,
]);
```

and not:

```ts
[firstPart, firstPart, secondPart]
```

Also assert two separate outbound message rows in order and final `processed_generation === generation` with `send_state='SENT'`.

- [ ] **Step 2: Verify RED**

Run only `sales-worker.test.ts` with the controlled test database.

Expected: FAIL until worker resumes from persisted part index.

- [ ] **Step 3: Implement the minimum worker loop**

After the decision is available:

```ts
const alreadySent = new Set(job.sentReplyParts.map((part) => part.index));

for (const [index, body] of decision.reply_parts.entries()) {
  if (alreadySent.has(index)) continue;
  if (!(await database.beginSalesSend(job))) return;
  const sent = await adapters.sendWhatsAppText({
    phoneNumberId: job.phoneNumberId,
    to: context.contact.whatsappUserId,
    body,
  });
  await database.completeSalesSendPart(
    job,
    { index, externalMessageId: sent.messageId, body },
    index === decision.reply_parts.length - 1,
  );
}
```

Load contact context once before the loop.

- [ ] **Step 4: Keep error semantics per part**

For each part:

- retryable Meta failure calls `retrySalesGeneration` and stops;
- permanent Meta failure calls `discardSalesGeneration` and stops;
- uncertain outcome calls `markSalesSendUncertain` and stops;
- no later part is attempted after a failure.

- [ ] **Step 5: Update crash recovery check**

Only treat a reclaimed `SENDING` job as uncertain. A partial job that previously persisted a part must be left at `NONE`, so it can resume safely from `sentReplyParts`.

- [ ] **Step 6: Verify GREEN**

Run the two multipart integration tests and the existing single-message worker cases.

- [ ] **Step 7: Commit the worker slice**

```bash
git add apps/api/src/sales/worker.ts apps/api/tests/sales-worker.test.ts
git commit -m "feat: resume multipart whatsapp replies"
```

---

### Task 4: Make human WhatsApp style explicit in Motor and demo Playbook

**Files:**
- Modify: `apps/api/src/sales/context.ts`
- Modify: `apps/api/src/sales/openai.ts`
- Modify: `docs/clients/pulso-demo/PLAYBOOK.md`
- Test: `apps/api/tests/context.test.ts`
- Test: `apps/api/tests/openai-sales.test.ts`

**Interfaces:**
- Produces: stable Motor rules that are tenant-independent.
- Produces: tenant-specific style details through the existing Playbook selection path.

- [ ] **Step 1: Write failing context assertions**

Add checks that the always-present Motor rules express:

```text
não parafrasear a mensagem anterior por padrão
zero perguntas é válido
preferir mensagens curtas e pontuação simples
não usar termos internos com cliente comum
```

Also assert the Pulso demo tone section is selected as foundational context.

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm --filter @pulso/api test -- context.test.ts openai-sales.test.ts
```

Expected: FAIL for missing human-conversation rules.

- [ ] **Step 3: Add only tenant-independent rules to `motorRules`**

Keep the existing safety rules. Add concise behavior rules, not a duplicated copy of the full spec.

- [ ] **Step 4: Upgrade Pulso Demo's tone section**

Add concrete examples and prohibitions covering:

- one or two short bubbles by default;
- punctuation simple enough for WhatsApp;
- avoid `Entendi`/`Perfeito` as automatic prefixes;
- no automatic paraphrase;
- no question unless useful;
- no immediate mini-pitch after every pain point;
- natural Brazilian Portuguese without fake errors or forced slang.

Do not change commercial facts or pricing rules.

- [ ] **Step 5: Verify GREEN**

Run the focused context/OpenAI tests.

- [ ] **Step 6: Commit the conversation-style slice**

```bash
git add apps/api/src/sales/context.ts apps/api/src/sales/openai.ts docs/clients/pulso-demo/PLAYBOOK.md apps/api/tests/context.test.ts apps/api/tests/openai-sales.test.ts
git commit -m "feat: define human whatsapp conversation rules"
```

---

### Task 5: Add naturalness evals and a small golden set

**Files:**
- Create: `apps/api/src/sales/style-eval.ts`
- Create: `apps/api/tests/human-conversation.test.ts`
- Create: `docs/evals/PULSO-HUMAN-CONVERSATION-V1.json`
- Modify: `apps/api/src/evals.ts`

**Interfaces:**
- Produces: `evaluateReplyStyle(input): { warnings: string[] }` for deterministic alarms only.
- Produces: a runtime eval group named `human-conversation`.
- Does not block production solely from heuristic style warnings unless a test scenario explicitly requires it.

- [ ] **Step 1: Write failing style-eval tests**

Use literals from the approved spec.

A robotic sample should flag:

```text
Entendi — quando você está na rua ou não consegue responder na hora, alguns clientes acabam escolhendo outro estabelecimento. A Pulso pode atender pelo WhatsApp nesses momentos, entender o que a pessoa precisa e conduzir o próximo passo; quando for necessário, alguém da equipe assume a conversa. Isso acontece com frequência ao longo do dia ou mais em horários específicos?
```

At minimum the deterministic evaluator should warn on:

- repeated acknowledgement prefix;
- semicolon/em dash;
- internal/corporate phrase such as `conduzir o próximo passo`;
- overly long single bubble.

A human-style two-part sample from the spec should not trigger those warnings.

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm --filter @pulso/api test -- human-conversation.test.ts
```

Expected: FAIL because the evaluator does not exist.

- [ ] **Step 3: Implement a deliberately small heuristic evaluator**

Use regex/string length checks only. Do not add NLP packages or a second model.

Suggested warning identifiers:

```ts
'ACK_PREFIX'
'HEAVY_PUNCTUATION'
'INTERNAL_LANGUAGE'
'LONG_BUBBLE'
'TOO_MANY_PARTS'
```

Do not attempt automatic rewriting.

- [ ] **Step 4: Add the initial golden set**

Create JSON scenarios covering at least:

- dry greeting;
- colloquial audio transcript;
- pain point;
- direct price question;
- complaint;
- AI objection;
- human handoff request;
- no-question best answer;
- two-bubble answer + follow-up question;
- one-bubble answer where fragmentation would be worse.

Store inputs and style expectations only; do not store real phone numbers or unredacted personal data.

- [ ] **Step 5: Register the eval group**

In `apps/api/src/evals.ts`, add `human-conversation` pointing to `tests/human-conversation.test.ts` and associate it with relevant client scenarios without changing existing critical-safety grouping.

- [ ] **Step 6: Verify GREEN**

Run the new style test and existing eval tests.

- [ ] **Step 7: Commit the eval slice**

```bash
git add apps/api/src/sales/style-eval.ts apps/api/tests/human-conversation.test.ts docs/evals/PULSO-HUMAN-CONVERSATION-V1.json apps/api/src/evals.ts
git commit -m "test: add human conversation evals"
```

---

### Task 6: Full regression and branch handoff

**Files:**
- Modify only if a validation failure exposes a defect directly caused by Tasks 1-5.

**Interfaces:**
- Produces: a clean implementation branch ready for review, not deployment.

- [ ] **Step 1: Run formatting and static validation**

```bash
pnpm format:check
pnpm lint
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 2: Run the full test suite**

```bash
pnpm test
```

Expected: PASS, with database integration tests skipped only when the repository intentionally lacks the controlled test database environment.

- [ ] **Step 3: Run repository preflight**

```bash
pnpm preflight
git diff --check
```

Expected: PASS.

- [ ] **Step 4: Re-run database-backed multipart tests in the controlled test environment**

Use the existing project test database workflow. The required evidence is:

- two bubbles become two outbound rows;
- failure on bubble 2 does not complete the generation;
- retry sends only bubble 2;
- uncertain outcome blocks automatic resend;
- single-bubble behavior remains compatible.

- [ ] **Step 5: Review the diff with `ponytail`**

Check that no new service, dependency, second model call, duplicate response field, or speculative abstraction was introduced.

- [ ] **Step 6: Push the implementation branch and open a PR**

Create a focused feature PR. Do not merge or deploy without separate authorization.
