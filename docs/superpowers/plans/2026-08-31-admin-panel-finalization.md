# Finalização do Painel ADM Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finalizar o Painel ADM já funcional para uso diário de proprietário/equipe, com mobile como canal primário, sem ativar provedores pagos e sem ampliar o MVP para um CRM genérico.

**Architecture:** Reutilizar a SPA React + Vite e os endpoints Fastify existentes. Refinar a interface em cinco fatias observáveis, preservando autorização no backend, polling atual e os componentes já criados. Playwright continua sendo o seam principal do navegador contra PostgreSQL real de teste e adapters determinísticos.

**Tech Stack:** React 19, TypeScript 6, Vite 7, CSS nativo, Fastify 5, PostgreSQL 18, Playwright 1.62, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-08-31-admin-panel-finalization-design.md`

## Global Constraints

- A referência canônica continua `docs/product/ADMIN-PANEL.md`.
- Mobile é canal primário e cada fatia deve passar em 320 px, 360 px, 390 px e 430 px.
- Nenhuma tela pode criar scroll horizontal global.
- Nenhuma ação sensível pode depender de autorização do frontend.
- Não adicionar biblioteca de UI, WebSocket/SSE, CRM genérico ou novo provedor.
- `SALES_WORKER_ENABLED=false` continua obrigatório durante esta etapa.
- OpenAI, Meta real, R2 e o número da Robinson & Robinson ficam fora deste plano.
- Reutilizar componentes e endpoints existentes antes de criar código novo.
- Não reescrever a SPA.

---

### Task 1: Shell compartilhado e `Hoje` mobile-first

**Files:**
- Modify: `apps/web/src/app.tsx`
- Modify: `apps/web/src/styles.css`
- Modify: `e2e/panel.spec.ts`

**Interfaces:**
- Consumes: `PendingCard`, `ConversationWorkspace`, `ActionCenter`, `Conversation[]`, `OpportunityBoardItem[]` já existentes em `apps/web/src/app.tsx`.
- Produces: composição estável de `Hoje`, navegação mobile acessível, cards clicáveis, formulários operáveis por toque e sem overflow nas quatro larguras mobile.

- [ ] **Step 1: Escrever o teste E2E vermelho para o contrato mobile de `Hoje`**

Adicionar em `e2e/panel.spec.ts` um teste parametrizado que percorra 320, 360, 390 e 430 px, autentique, abra `Hoje` e verifique:

```ts
for (const width of [320, 360, 390, 430]) {
  test(`Hoje stays operable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);

    await expect(page.getByTestId('pending-card')).toHaveCount(4);
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();

    const navButtons = page
      .getByRole('navigation', { name: 'Navegação mobile' })
      .getByRole('button');
    for (const button of await navButtons.all()) {
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });
}
```

Também validar que um card de pendência abre a conversa correspondente e que o botão de retorno permanece visível.

- [ ] **Step 2: Rodar apenas `e2e/panel.spec.ts` e confirmar a falha relevante**

Run:

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/panel.spec.ts --grep "Hoje stays operable"
```

Expected: pelo menos uma largura falha por alvo de toque, overflow ou visibilidade de navegação.

- [ ] **Step 3: Fazer o menor ajuste no shell e `Hoje`**

Em `apps/web/src/app.tsx`, manter a estrutura e adicionar somente atributos/containers necessários para seleção, feedback e navegação mobile. Não mover autorização para o browser.

Em `apps/web/src/styles.css`:

```css
@media (max-width: 760px) {
  .mobile-navigation button,
  .mobile-workspace-toolbar button,
  .pending-card,
  .operation-form button,
  .operation-actions button {
    min-height: 44px;
  }

  .today-page,
  .today-bottom-grid,
  .operation-card,
  .workspace {
    min-width: 0;
  }

  .operation-form input,
  .operation-form select,
  .operation-form textarea {
    width: 100%;
    min-width: 0;
  }
}
```

Ajustar os seletores aos nomes reais existentes, sem criar design system.

- [ ] **Step 4: Validar `Hoje` em desktop + quatro larguras mobile**

Run:

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/panel.spec.ts --grep "Hoje|mobile"
```

Expected: PASS em desktop e 320/360/390/430 px, sem overflow horizontal global.

- [ ] **Step 5: Rodar checks de frontend e commit**

Run:

```bash
pnpm typecheck
pnpm lint
pnpm format:check
VITE_API_BASE_URL=https://api.example.test pnpm --filter @pulso/web build
git diff --check
```

Commit:

```bash
git add apps/web/src/app.tsx apps/web/src/styles.css e2e/panel.spec.ts
git commit -m "feat: refine mobile-first Today panel"
```

---

### Task 2: `Conversas` operável por toque e com contexto preservado

**Files:**
- Modify: `apps/web/src/app.tsx`
- Modify: `apps/web/src/styles.css`
- Modify: `e2e/login.spec.ts`
- Modify: `e2e/panel.spec.ts`

**Interfaces:**
- Consumes: `ConversationWorkspace`, `ConversationList`, `ConversationChat`, `CommercialContext`, endpoints `/api/conversations/:id/takeover`, `/return-to-ai` e `/messages`.
- Produces: fluxo lista -> chat -> contexto previsível em mobile, seleção preservada, composer utilizável com viewport curta e feedback de controle humano/IA.

- [ ] **Step 1: Escrever teste vermelho para seleção e retorno no mobile**

Adicionar teste:

```ts
test('mobile conversation keeps selection across list chat and context', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await signIn(page);
  await page.getByRole('button', { name: 'Conversas' }).click();

  const first = page.getByLabel('Lista de conversas').locator('.conversation-card').first();
  const label = (await first.innerText()).split('\n')[0]!;
  await first.click();
  await expect(page.getByLabel('Conversa aberta')).toContainText(label);

  await page.getByRole('button', { name: 'Ver contexto comercial' }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText(label);
  await page.getByRole('button', { name: 'Voltar para conversa' }).click();
  await expect(page.getByLabel('Conversa aberta')).toContainText(label);

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});
```

- [ ] **Step 2: Rodar teste e confirmar falha se a seleção/viewport quebrar**

Run:

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/panel.spec.ts --grep "mobile conversation keeps selection"
```

- [ ] **Step 3: Ajustar workspace sem criar nova navegação**

Reutilizar `mobileView`. Garantir que `onOpen` selecione a conversa antes de mostrar chat; `Ver contexto comercial` e `Voltar para conversa` apenas alteram `mobileView`. Manter composer dentro da largura da viewport e botões de takeover com `min-height: 44px`.

- [ ] **Step 4: Provar takeover, resposta e devolução para IA no mobile**

Estender o teste existente `Daniel assumes, replies, and returns a conversation to AI` para 390 px depois da criação da conversa e repetir as mesmas ações pelo layout mobile.

- [ ] **Step 5: Checks e commit**

Run:

```bash
pnpm typecheck
pnpm lint
pnpm format:check
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/login.spec.ts e2e/panel.spec.ts
git diff --check
```

Commit:

```bash
git add apps/web/src/app.tsx apps/web/src/styles.css e2e/login.spec.ts e2e/panel.spec.ts
git commit -m "feat: refine mobile conversation workflow"
```

---

### Task 3: `Oportunidades` e `Clientes` responsivos e orientados à ação

**Files:**
- Modify: `apps/web/src/app.tsx`
- Modify: `apps/web/src/styles.css`
- Modify: `e2e/panel.spec.ts`

**Interfaces:**
- Consumes: `OpportunityBoardItem`, `ClientHistoryItem`, endpoint `/api/opportunities/:id/lost` e `/api/clients/:id/opportunities`.
- Produces: cards legíveis em 320-430 px, `LOST` humano com motivo, navegação para histórico/conversa e criação de nova necessidade sem reaproveitar valor antigo.

- [ ] **Step 1: Adicionar teste E2E mobile para board e clientes**

```ts
test('opportunities and clients remain actionable at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);

  await page.getByRole('button', { name: 'Oportunidades' }).click();
  await expect(page.getByRole('region', { name: 'Board de oportunidades' })).toBeVisible();
  await expect(page.getByTestId('opportunity-card').first()).toBeVisible();

  await page.getByRole('button', { name: 'Mais' }).click();
  await page.getByRole('dialog', { name: 'Mais opções' }).getByRole('button', { name: 'Clientes' }).click();
  await expect(page.getByTestId('client-card').first()).toBeVisible();

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});
```

- [ ] **Step 2: Rodar teste e registrar o primeiro layout quebrado**

Run:

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/panel.spec.ts --grep "opportunities and clients remain actionable"
```

- [ ] **Step 3: Ajustar somente grid/card/actions existentes**

No CSS, fazer as lanes virarem scroll interno horizontal somente se necessário, sem aumentar `documentElement.scrollWidth`. Em 320-430 px, cards usam largura da coluna e ações empilham quando não couberem.

Não adicionar drag-and-drop.

- [ ] **Step 4: Revalidar `LOST` e histórico do cliente**

Usar o teste existente de `Oportunidades and Clientes` e adicionar asserção de que o formulário/modal de `LOST` cabe em 390 px e mantém o motivo obrigatório.

- [ ] **Step 5: Checks e commit**

```bash
pnpm typecheck
pnpm lint
pnpm format:check
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/panel.spec.ts
git diff --check
git add apps/web/src/app.tsx apps/web/src/styles.css e2e/panel.spec.ts
git commit -m "feat: refine opportunities and clients panel"
```

---

### Task 4: `Métricas` e `Configurações` com paridade mobile

**Files:**
- Modify: `apps/web/src/app.tsx`
- Modify: `apps/web/src/settings.tsx`
- Modify: `apps/web/src/styles.css`
- Modify: `e2e/login.spec.ts`

**Interfaces:**
- Consumes: `/api/metrics`, `/api/settings`, `/api/settings/team`, preferências de tema em `localStorage`.
- Produces: mesmas métricas e ações de equipe em desktop/mobile, sem esconder indicadores, com tema claro/escuro/sistema preservado.

- [ ] **Step 1: Expandir o teste de Métricas para 320/360/390/430 px**

```ts
for (const width of [320, 360, 390, 430]) {
  await page.setViewportSize({ width, height: 844 });
  await expect(page.getByLabel('Período das métricas')).toBeVisible();
  await expect(metric('Valor confirmado')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Principais motivos de perda' })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}
```

- [ ] **Step 2: Expandir Configurações para alvos de toque e cards de equipe mobile**

No teste existente, medir `Adicionar integrante`, `Salvar permissões` e `Revogar acesso` com altura mínima de 44 px em 390 px e confirmar que os checkboxes/labels continuam clicáveis.

- [ ] **Step 3: Ajustar grids e forms existentes**

Usar CSS nativo. Em mobile, cards de métrica reorganizam para uma ou duas colunas conforme couber; nenhuma métrica é removida. Membros da equipe usam layout empilhado, sem tabela horizontal.

- [ ] **Step 4: Revalidar os três temas em mobile**

O teste continua alternando `dark`, `light` e `system` e deve executar pelo menos a última verificação em 390 px.

- [ ] **Step 5: Checks e commit**

```bash
pnpm typecheck
pnpm lint
pnpm format:check
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/login.spec.ts
git diff --check
git add apps/web/src/app.tsx apps/web/src/settings.tsx apps/web/src/styles.css e2e/login.spec.ts
git commit -m "feat: refine metrics and settings panel"
```

---

### Task 5: Hardening mobile, estados de erro e fluxo operacional completo

**Files:**
- Modify: `e2e/panel.spec.ts`
- Modify: `e2e/login.spec.ts`
- Modify: `apps/web/src/app.tsx` only if a failing E2E proves a product bug
- Modify: `apps/web/src/settings.tsx` only if a failing E2E proves a product bug
- Modify: `apps/web/src/styles.css` only if a failing E2E proves a layout bug
- Modify: `docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md`

**Interfaces:**
- Consumes: todas as telas e ações das Tasks 1-4.
- Produces: matriz final de E2E sem provedores pagos e checklist de cobertura atualizado.

- [ ] **Step 1: Criar helper de overflow e touch targets apenas no teste**

Em `e2e/panel.spec.ts`:

```ts
async function expectNoGlobalOverflow(page: import('@playwright/test').Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

async function expectTouchTarget(locator: import('@playwright/test').Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
}
```

Não criar helper de produção para comportamento exclusivo de teste.

- [ ] **Step 2: Executar matriz mobile das seis áreas**

Para 320, 360, 390 e 430 px, navegar por `Hoje`, `Conversas`, `Oportunidades`, `Clientes`, `Métricas`, `Configurações` e chamar `expectNoGlobalOverflow` em cada tela.

- [ ] **Step 3: Provar estados de erro sem destruir dados já carregados**

Manter o teste de `503` do Action Center e adicionar um refresh falho depois que a tela já carregou. Esperar aviso visível e conteúdo anterior ainda presente.

- [ ] **Step 4: Rodar fluxo operacional completo com PostgreSQL real de teste**

Run:

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm test:e2e
```

Expected: login, polling de mensagem, takeover, resposta humana, retorno para IA, orçamento, pagamento, `WON`, Cliente, `LOST`, métricas, equipe, temas e matriz mobile verdes.

- [ ] **Step 5: Rodar suíte de engenharia completa**

```bash
pnpm preflight
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm audit --prod --audit-level high
VITE_API_BASE_URL=https://api.example.test pnpm --filter @pulso/web build
git diff --check
```

CI deverá repetir PostgreSQL real, Core Evals, Client Evals, migrations, restore e Playwright.

- [ ] **Step 6: Atualizar checklist somente com itens comprovados e commit**

Marcar em `docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md` somente comportamentos efetivamente provados pelos testes desta branch. Não marcar mídia real/R2 ou Meta/OpenAI real.

```bash
git add e2e/panel.spec.ts e2e/login.spec.ts apps/web/src/app.tsx apps/web/src/settings.tsx apps/web/src/styles.css docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md
git commit -m "test: harden admin panel for mobile operation"
```

- [ ] **Step 7: Push e atualizar PR #81**

```bash
git push
```

Esperar checks da PR #81. Não fazer merge, deploy, go-live ou ativar provedores nesta tarefa.
