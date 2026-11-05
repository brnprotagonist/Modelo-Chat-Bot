import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires local PostgreSQL E2E fixtures');
const endpoint = 'http://localhost:3001/api/settings/assistant';

async function openSavedAssistant(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Painel ADM' })).toBeVisible();
  const current = await (await page.request.get(endpoint)).json();
  const saved = await page.request.put(endpoint, {
    data: {
      assistantName: 'Lia Teste IA',
      personality: 'FRIENDLY_CLOSE',
      objectiveText: 'Entender o pedido e encaminhar para atendimento.',
      instructionsText: 'Não prometa preço ou prazo sem confirmação.',
      revision: current.draft?.revision ?? 0,
    },
  });
  expect(saved.status()).toBe(200);
  await page.getByRole('link', { name: 'Meu Assistente' }).click();
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo' });
  await expect(simulator.getByRole('heading', { name: 'Teste com IA' })).toBeVisible();
  return simulator;
}

test('only explicit AI sends run inference, and saved changes start a new revision without automatic billing', async ({
  page,
}) => {
  const calls: Array<{ revision: number; messages: Array<{ role: string; content: string }> }> = [];
  page.on('request', (request) => {
    if (request.url() === endpoint + '/simulations') calls.push(request.postDataJSON());
  });
  const simulator = await openSavedAssistant(page);
  const log = simulator.getByRole('log', { name: 'Conversa de teste' });
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  await expect(simulator.getByRole('button', { name: 'Prévia gratuita' })).toHaveCount(0);
  await expect(log).not.toContainText('Exemplo ilustrativo');
  await expect(log).not.toContainText('Cliente fictício');
  await expect(log).not.toContainText('Oi! Gostaria de saber mais');
  expect(calls).toHaveLength(0);
  await input.fill('Gostaria de entender como funciona a empresa.');
  expect(calls).toHaveLength(0);
  let response = page.waitForResponse(endpoint + '/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(log).toContainText('Oi! Para começarmos, me conte o que você precisa.');
  expect(calls).toHaveLength(1);
  expect(calls[0]!.messages).toHaveLength(1);
  await expect(simulator).toContainText('testes restantes nesta hora');
  await input.fill('Pode me explicar o próximo passo?');
  response = page.waitForResponse(endpoint + '/simulations');
  await input.press('Enter');
  expect((await response).status()).toBe(200);
  expect(calls).toHaveLength(2);
  expect(calls[1]!.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
  await page.screenshot({
    path: 'test-results/assistant-real-ai-desktop.png',
    fullPage: true,
    animations: 'disabled',
  });

  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  await page
    .getByLabel('Objetivo do assistente')
    .fill('Entender a necessidade e encaminhar para uma pessoa da equipe.');
  await page.keyboard.press('Escape');
  await input.fill('Testar a versão atualizada.');
  await expect(simulator.getByRole('button', { name: 'Enviar teste', exact: true })).toBeDisabled();
  const save = page.waitForResponse(
    (response) => response.url() === endpoint && response.request().method() === 'PUT',
  );
  await simulator.getByRole('button', { name: 'Salvar rascunho para testar' }).click();
  expect((await save).status()).toBe(200);
  await expect(simulator.getByRole('button', { name: 'Salvar rascunho para testar' })).toHaveCount(
    0,
  );
  await expect(log).not.toContainText('Gostaria de entender como funciona');
  await expect(input).toHaveValue('Testar a versão atualizada.');
  expect(calls).toHaveLength(2);
  response = page.waitForResponse(endpoint + '/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await response).status()).toBe(200);
  expect(calls).toHaveLength(3);
  expect(calls[2]!.revision).toBeGreaterThan(calls[0]!.revision);
  expect(calls[2]!.messages).toHaveLength(1);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Simulador', exact: true }).click();
  await expect(simulator).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({
    path: 'test-results/assistant-real-ai-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('provider errors preserve text, never generate a local reply, and never retry without an explicit send', async ({
  page,
}) => {
  const simulator = await openSavedAssistant(page);
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  let calls = 0;
  page.on('request', (request) => {
    if (request.url() === endpoint + '/simulations') calls++;
  });
  await page.route(
    '**/api/settings/assistant/simulations',
    (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unavailable' }),
      }),
    { times: 1 },
  );
  await input.fill('Mensagem preservada após falha.');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  await expect(simulator.getByRole('alert')).toContainText('Sua mensagem foi preservada');
  await expect(input).toHaveValue('Mensagem preservada após falha.');
  await expect(simulator.getByRole('log')).not.toContainText('Oi! Para começarmos');
  expect(calls).toBe(1);
  const response = page.waitForResponse(endpoint + '/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await response).status()).toBe(200);
  expect(calls).toBe(2);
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
  await input.fill('Mensagem com revisão antiga.');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  await expect(simulator.getByRole('alert')).toContainText('Rascunho alterado');
  await expect(input).toHaveValue('Mensagem com revisão antiga.');
  await expect(simulator.getByRole('button', { name: 'Enviar teste', exact: true })).toBeDisabled();
  expect(calls).toBe(3);
  await simulator.getByRole('button', { name: 'Nova conversa' }).click();
  await expect(simulator.getByRole('button', { name: 'Enviar teste', exact: true })).toBeDisabled();
  expect(calls).toBe(3);
});

test('two rapid submits share one in-flight inference', async ({ page }) => {
  const simulator = await openSavedAssistant(page);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route('**/api/settings/assistant/simulations', async (route) => {
    calls++;
    await waiting;
    await route.continue();
  });
  try {
    await simulator
      .getByRole('textbox', { name: 'Mensagem de teste', exact: true })
      .fill('Uma única consulta.');
    await simulator.getByRole('form', { name: 'Mensagem de teste' }).dispatchEvent('submit');
    await expect(simulator.getByRole('button', { name: 'Consultando IA…' })).toBeDisabled();
    await simulator.getByRole('form', { name: 'Mensagem de teste' }).dispatchEvent('submit');
    expect(calls).toBe(1);
    const response = page.waitForResponse(endpoint + '/simulations');
    release();
    expect((await response).status()).toBe(200);
    await expect(simulator.getByRole('log')).toContainText('Oi! Para começarmos');
    expect(calls).toBe(1);
  } finally {
    release();
  }
});
