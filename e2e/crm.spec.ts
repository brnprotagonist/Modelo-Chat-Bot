import { expect, test } from '@playwright/test';
import { Pool } from 'pg';
import { createDatabase, type ClaimedSalesJob } from '@pulso/database';
test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');
// Only disposable demonstration rows from this fixture company are reset.
async function resetDemoCards() {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query('DELETE FROM crm_demo_cards WHERE tenant_id=$1', [
      '60606060-6060-4060-8060-606060606061',
    ]);
  } finally {
    await pool.end();
  }
}
test.beforeEach(resetDemoCards);
test.afterEach(resetDemoCards);

test('Ready columns persist mouse, keyboard and touch moves of isolated demo cards', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  const first = page.getByRole('region', { name: 'Etapa Novo contato', exact: true });
  const second = page.getByRole('region', { name: 'Etapa Qualificação', exact: true });
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
  await page.getByText('Ferramentas do quadro', { exact: true }).click();
  await page.getByRole('button', { name: 'Criar cartões de teste', exact: true }).click();
  await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
  const card = page.locator('.card[data-demo="true"]').filter({ hasText: 'Ana · demonstração' });
  await expect(card).toBeVisible();
  const id = await card.getAttribute('data-card-id');
  const original = (await (await page.request.get('http://localhost:3001/api/crm/board')).json())
    .summary.open;
  const source = await card.locator('.crm-drag-handle').boundingBox();
  const target = await second.boundingBox();
  const moved = page.waitForResponse(
    (r) => r.url().includes('/api/crm/demo-cards/') && r.request().method() === 'PUT',
  );
  await page.mouse.move(source!.x + source!.width / 2, source!.y + source!.height / 2);
  await page.mouse.down();
  await page.mouse.move(target!.x + target!.width / 2, target!.y + 85, { steps: 12 });
  await page.mouse.up();
  expect((await moved).status()).toBe(200);
  await expect(second.locator(`[data-card-id="${id}"]`)).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  const handle = second
    .locator(`[data-card-id="${id}"]`)
    .getByRole('button', { name: /Mover cartão/ });
  await handle.focus();
  await handle.press('Space');
  await handle.press('ArrowLeft');
  const keyed = page.waitForResponse(
    (r) => r.url().includes('/api/crm/demo-cards/') && r.request().method() === 'PUT',
  );
  await handle.press('Enter');
  expect((await keyed).status()).toBe(200);
  await expect(first.locator(`[data-card-id="${id}"]`)).toBeVisible();
  await page.setViewportSize({ width: 760, height: 1100 });
  const touchHandle = first.locator(`[data-card-id="${id}"] .crm-drag-handle`);
  await touchHandle.scrollIntoViewIfNeeded();
  const a = await touchHandle.boundingBox(),
    b = await second.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: a!.x + a!.width / 2, y: a!.y + a!.height / 2 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: b!.x + b!.width / 2, y: b!.y + 90 }],
  });
  const touched = page.waitForResponse(
    (r) => r.url().includes('/api/crm/demo-cards/') && r.request().method() === 'PUT',
  );
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect((await touched).status()).toBe(200);
  await expect(second.locator(`[data-card-id="${id}"]`)).toBeVisible();
  expect(
    (await (await page.request.get('http://localhost:3001/api/crm/board')).json()).summary.open,
  ).toBe(original);
  await expect(card.getByRole('button', { name: 'Abrir conversa' })).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-ready-board.png',
      fullPage: true,
      animations: 'disabled',
    });
  await page.getByRole('button', { name: 'Configurações da empresa', exact: true }).click();
  await expect(page.getByLabel('Tema do painel')).toHaveCount(0);
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.locator('.card[data-demo="true"]')).toHaveCount(5);
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-ready-light-reload.png',
      fullPage: true,
      animations: 'disabled',
    });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-ready-mobile.png',
      fullPage: true,
      animations: 'disabled',
    });
  await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
  await page.getByText('Ferramentas do quadro', { exact: true }).click();
  await page.getByRole('button', { name: 'Remover exemplos', exact: true }).click();
  await expect(page.locator('.card[data-demo="true"]')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Criar cartões de teste', exact: true }),
  ).toBeVisible();
});
test('CRM persists contacts through the real API on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
  const settings = page.locator('section[aria-labelledby="config-title"]');
  await settings
    .locator('summary')
    .filter({ hasText: /^Etiquetas$/ })
    .click();
  await settings.getByRole('button', { name: 'Adicionar etiqueta', exact: true }).click();
  await settings.getByLabel('Nome', { exact: true }).last().fill('Prioritário CRM');
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/crm/configuration') && r.request().method() === 'PUT',
  );
  await settings.getByRole('button', { name: 'Salvar configuração', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await page.getByRole('button', { name: /Novo contato/ }).click();
  await page
    .getByRole('region', { name: 'Contatos', exact: true })
    .getByLabel('Nome', { exact: true })
    .fill('Cliente CRM');
  await page.getByLabel('Telefone', { exact: true }).fill('5511999998831');
  await page.getByRole('button', { name: 'Criar contato', exact: true }).click();
  await page.getByRole('button', { name: /Cliente CRM/ }).click();
  await page.getByLabel('Nome do contato').fill('Cliente CRM atualizado');
  await expect(page.getByLabel('Nome do contato')).toHaveValue('Cliente CRM atualizado');
  await page.getByRole('checkbox', { name: 'Prioritário CRM', exact: true }).check();
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await page.getByLabel('Buscar contatos').fill('+55 (11) 99999-8831');
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.getByLabel('Buscar contatos').fill('Prioritário CRM');
  await page.getByRole('button', { name: /Cliente CRM atualizado/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Prioritário CRM', exact: true })).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('An accepted sales decision categorizes the card without a panel edit or extra inference', async ({
  page,
}) => {
  const tenant = '60606060-6060-4060-8060-606060606061';
  const conversation = '60606060-6060-4060-8060-606060606081';
  const contact = '60606060-6060-4060-8060-606060606071';
  const jobId = crypto.randomUUID(),
    claimToken = crypto.randomUUID(),
    opportunity = crypto.randomUUID();
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const database = createDatabase(process.env.TEST_DATABASE_URL!);
  try {
    await page.goto('/');
    await page.getByLabel('E-mail').fill('other@example.test');
    await page.getByLabel('Senha').fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('link', { name: 'CRM', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Etapa Proposta', exact: true })).toBeVisible();
    await pool.query(
      `INSERT INTO whatsapp_integrations(tenant_id,phone_number_id) VALUES($1,'crm-e2e-isolated')`,
      [tenant],
    );
    await pool.query(
      `INSERT INTO opportunities(id,tenant_id,conversation_id,contact_id,commercial_stage,temperature,signals,signal_history,classification_reason,next_best_action,proposed_action,summary) VALUES($1,$2,$3,$4,'DISCOVERY','FRIO','[]','[]','Teste isolado','Entender necessidade','REPLY_ONLY','{}')`,
      [opportunity, tenant, conversation, contact],
    );
    await pool.query(
      `INSERT INTO conversation_jobs(id,tenant_id,conversation_id,phone_number_id,latest_external_message_id,generation,processing_generation,claim_token) VALUES($1,$2,$3,'crm-e2e-isolated','wamid.e2e.other.tenant',1,1,$4)`,
      [jobId, tenant, conversation, claimToken],
    );
    const job: ClaimedSalesJob = {
      id: jobId,
      tenantId: tenant,
      conversationId: conversation,
      phoneNumberId: 'crm-e2e-isolated',
      latestExternalMessageId: 'wamid.e2e.other.tenant',
      generation: 1,
      claimToken,
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    };
    const apply = async (
      commercialStage: string,
      proposedAction: 'REQUEST_QUOTE' | 'REPLY_ONLY',
    ) => {
      const decision = {
        commercial_stage: commercialStage,
        temperature: 'QUENTE' as const,
        proposed_action: proposedAction,
        missing_required_fields: [],
        handoff: { requested: false },
        facts_learned: [],
      };
      expect(await database.saveSalesDecision(job, decision, true)).toBe(true);
      await database.upsertOpportunityQualification(job, {
        commercialStage,
        temperature: 'QUENTE',
        signals: [],
        classificationReason: 'Teste isolado',
        nextBestAction: 'Preparar proposta',
        proposedAction,
        objection: null,
        factsLearned: [],
        memoryUpdates: [],
        opportunityUpdates: [],
      });
      expect(await database.applyCrmAutomation(job)).toBe(true);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    };
    await apply('orçamento solicitado', 'REQUEST_QUOTE');
    const proposal = page.getByRole('region', { name: 'Etapa Proposta', exact: true });
    await expect(proposal.locator(`[data-card-id="${opportunity}"]`)).toBeVisible();
    const card = proposal.locator(`[data-card-id="${opportunity}"]`);
    await expect(card.getByText('Etapa pela IA', { exact: true })).toBeVisible();
    const meta = await (await page.request.get('http://localhost:3001/api/crm')).json();
    const negotiation = meta.configuration.pipelines[0].stages.find(
      (s: { name: string }) => s.name === 'Negociação',
    );
    await card.getByText('Gerenciar cartão', { exact: true }).click();
    await card.getByRole('combobox', { name: 'Etapa', exact: true }).selectOption(negotiation.id);
    const lane = page.getByRole('region', { name: 'Etapa Negociação', exact: true });
    await expect(lane.locator(`[data-card-id="${opportunity}"]`)).toBeVisible();
    job.generation = 2;
    await pool.query(
      'UPDATE conversation_jobs SET generation=2,processing_generation=2 WHERE id=$1',
      [jobId],
    );
    await apply('DISCOVERY', 'REPLY_ONLY');
    await expect(
      lane.locator(`[data-card-id="${opportunity}"]`).getByText('Etapa manual', { exact: true }),
    ).toBeVisible();
    await lane.getByText('Gerenciar cartão', { exact: true }).click();
    await lane.getByRole('button', { name: 'Retomar classificação da IA', exact: true }).click();
    await expect(
      page
        .getByRole('region', { name: 'Etapa Novo contato', exact: true })
        .locator(`[data-card-id="${opportunity}"]`),
    ).toBeVisible();
    const moveHandle = page
      .locator(`[data-card-id="${opportunity}"]`)
      .getByRole('button', { name: /Mover cartão/ });
    await moveHandle.focus();
    await moveHandle.press('Space');
    for (let i = 0; i < 5; i++) await moveHandle.press('ArrowRight');
    await moveHandle.press('Enter');
    await expect(
      page
        .getByRole('region', { name: 'Oportunidades sem funil', exact: true })
        .locator(`[data-card-id="${opportunity}"]`),
    ).toBeVisible();
    expect(
      (await pool.query('SELECT result FROM opportunities WHERE id=$1', [opportunity])).rows[0]
        .result,
    ).toBeNull();
    expect(
      (
        await pool.query('SELECT count(*)::int AS n FROM crm_automation_events WHERE job_id=$1', [
          jobId,
        ])
      ).rows[0].n,
    ).toBe(2);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM messages WHERE conversation_id=$1 AND direction='OUTBOUND'",
          [conversation],
        )
      ).rows[0].n,
    ).toBe(0);
  } finally {
    await pool.query('DELETE FROM conversation_jobs WHERE id=$1', [jobId]);
    await pool.query('DELETE FROM opportunities WHERE id=$1', [opportunity]);
    await pool.query(
      "DELETE FROM whatsapp_integrations WHERE tenant_id=$1 AND phone_number_id='crm-e2e-isolated'",
      [tenant],
    );
    await database.close();
    await pool.end();
  }
});

test('Kanban persists stage and assignee without changing financial results', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
  const api = 'http://localhost:3001/api/crm';
  const meta = await (await page.request.get(api)).json();
  const pipeline = crypto.randomUUID(),
    stage = crypto.randomUUID();
  const config = {
    ...meta.configuration,
    pipelines: [
      ...meta.configuration.pipelines,
      {
        id: pipeline,
        name: 'CRM E2E',
        archived: false,
        stages: [{ id: stage, name: 'Em atendimento', archived: false, commercialStage: null }],
      },
    ],
  };
  expect((await page.request.put(api + '/configuration', { data: config })).status()).toBe(200);
  const before = await (await page.request.get(api + '/board?pipelineId=' + pipeline)).json();
  expect(before.items.length).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('combobox', { name: 'Funil', exact: true }).selectOption(pipeline);
  const card = page.locator('.crm .card').first();
  await card.getByText('Gerenciar cartão', { exact: true }).click();
  const moved = page.waitForResponse(
    (r) => r.url().includes('/api/crm/opportunities/') && r.request().method() === 'PUT',
  );
  await card.getByRole('combobox', { name: 'Etapa', exact: true }).selectOption(stage);
  expect((await moved).status()).toBe(200);
  const lane = page.getByRole('region', { name: 'Etapa Em atendimento', exact: true });
  await expect(lane.locator('.card')).toHaveCount(1);
  await lane.getByText('Gerenciar cartão', { exact: true }).click();
  const assigned = page.waitForResponse(
    (r) => r.url().includes('/api/crm/opportunities/') && r.request().method() === 'PUT',
  );
  await lane
    .getByRole('combobox', { name: 'Responsável', exact: true })
    .selectOption('auth-e2e-owner');
  expect((await assigned).status()).toBe(200);
  const after = await (await page.request.get(api + '/board?pipelineId=' + pipeline)).json();
  for (const original of before.items)
    expect(after.items.find((o: { id: string }) => o.id === original.id).result).toBe(
      original.result,
    );
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('combobox', { name: 'Funil', exact: true }).selectOption(pipeline);
  await lane.getByText('Gerenciar cartão', { exact: true }).click();
  await expect(lane.getByRole('combobox', { name: 'Responsável', exact: true })).toHaveValue(
    'auth-e2e-owner',
  );
  expect(after.summary.assigned).toBe(1);
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-c-desktop.png',
      fullPage: true,
    });
  await page.getByRole('button', { name: 'Configurações da empresa', exact: true }).click();
  await expect(page.getByLabel('Tema do painel')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('combobox', { name: 'Funil', exact: true }).selectOption(pipeline);
  await expect(lane.locator('.card')).toHaveCount(1);
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-c-light-reload.png',
      fullPage: true,
      animations: 'disabled',
    });
  await page.setViewportSize({ width: 320, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await expect(page.getByRole('combobox', { name: 'Funil', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-c-mobile.png',
      fullPage: true,
    });
});
