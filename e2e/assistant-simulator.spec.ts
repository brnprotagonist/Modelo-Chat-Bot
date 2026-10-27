import { expect, test } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires local PostgreSQL E2E fixtures');

const endpoint = 'http://localhost:3001/api/settings/assistant';

test('owner simulates a saved assistant draft without sending to WhatsApp and invalidates local edits', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Painel ADM' })).toBeVisible();

  const current = await (await page.request.get(endpoint)).json();
  const saved = await page.request.put(endpoint, {
    data: {
      assistantName: 'Lia Simulador',
      personality: 'FRIENDLY_CLOSE',
      objectiveText: 'Entender o pedido do cliente e encaminhar para atendimento.',
      revision: current.draft?.revision ?? 0,
    },
  });
  expect(saved.status(), JSON.stringify(await saved.json())).toBe(200);
  await page.getByRole('link', { name: 'Meu Assistente' }).click();
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  const form = page.getByRole('form', { name: 'Rascunho do assistente' });
  await expect(form.getByLabel('Nome do assistente')).toHaveValue('Lia Simulador');
  await page.getByRole('button', { name: 'Fechar painel' }).click();
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo' });
  await expect(simulator).toBeVisible();
  await expect(simulator).toContainText('não envia mensagens reais');
  await simulator.getByText('Opções de teste', { exact: true }).click();

  const messages = page.getByRole('log', { name: 'Conversa de teste' });
  const inferenceRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/settings/assistant/simulations'))
      inferenceRequests.push(request.url());
  });
  await expect(simulator.getByRole('button', { name: 'Prévia gratuita' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByLabel('Mensagem do cliente fictício').fill('Quanto custa?');
  await page.getByRole('button', { name: 'Enviar teste' }).click();
  await expect(messages).toContainText('confirmar os valores');
  expect(inferenceRequests).toHaveLength(0);
  await page.route(
    '**/api/settings/assistant/simulations',
    (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'revision_conflict' }),
      }),
    { times: 1 },
  );
  await simulator.getByRole('button', { name: 'Teste com IA' }).click();
  await page.getByLabel('Mensagem do cliente fictício').fill('Teste com revisão antiga');
  await page.getByRole('button', { name: 'Enviar teste' }).click();
  await expect(simulator).toContainText('A prévia gratuita continua disponível');
  await simulator.getByRole('button', { name: 'Prévia gratuita' }).click();
  await page.getByLabel('Mensagem do cliente fictício').fill('Quanto custa?');
  await page.getByRole('button', { name: 'Enviar teste' }).click();
  await expect(messages).toContainText('confirmar os valores');
  expect(inferenceRequests).toHaveLength(1);
  // A saved new revision enables paid tests again.
  const beforeRefresh = await (await page.request.get(endpoint)).json();
  await page.request.put(endpoint, {
    data: {
      assistantName: 'Lia Simulador',
      personality: 'FRIENDLY_CLOSE',
      objectiveText: 'Entender o pedido do cliente e encaminhar para atendimento.',
      revision: beforeRefresh.draft.revision,
    },
  });
  await page.reload();
  await page.getByRole('link', { name: 'Meu Assistente' }).click();
  await simulator.getByText('Opções de teste', { exact: true }).click();
  await simulator.getByRole('button', { name: 'Teste com IA' }).click();
  await expect(messages).not.toContainText('confirmar os valores');
  await page.getByLabel('Mensagem do cliente fictício').fill('Olá, posso pedir um orçamento?');
  const network = page.waitForResponse(
    (response) =>
      response.url() === endpoint + '/simulations' && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Enviar teste' }).click();
  const response = await network;
  expect(response.status(), JSON.stringify(await response.json())).toBe(200);
  await expect(messages).toContainText('Cliente fictício');
  await expect(messages).toContainText('Oi! Para começarmos, me conte o que você precisa.');
  await expect(simulator).toContainText('testes restantes nesta hora');
  await expect(page.getByRole('button', { name: 'Enviar teste' })).toBeDisabled();

  await page.getByRole('button', { name: 'Nova conversa' }).click();
  await expect(messages).not.toContainText('Cliente fictício');
  const previousPreview = await messages.textContent();
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  await form.getByRole('radio', { name: 'profissional e objetivo', exact: true }).check();
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Este rascunho contém edições ainda não salvas.');
  await page.getByRole('button', { name: 'Fechar painel' }).click();
  await expect(messages).toContainText('Olá. Como posso ajudar?');
  expect(await messages.textContent()).not.toBe(previousPreview);
  await expect(simulator).toBeVisible();
  await expect(simulator.getByRole('button', { name: 'Teste com IA' })).toBeDisabled();

  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole('button', { name: 'Simulador', exact: true }).click();
  await expect(simulator).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});
