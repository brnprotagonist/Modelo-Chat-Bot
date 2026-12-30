import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires local PostgreSQL E2E fixtures');
const endpoint = 'http://localhost:3001/api/settings/assistant';

/** A Etapa 2 nunca mostra menos que o servidor já registrou para a empresa. */
function displayedTestedCount(text: string | null): number {
  return Number(/(\d+) de 3 perguntas/.exec(text ?? '')?.[1] ?? -1);
}

async function openSavedAssistant(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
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
  const progressResponse = page.waitForResponse((response) =>
    response.url().includes('/api/setup-assistant'),
  );
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  await progressResponse;
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
  await expect(simulator.getByRole('heading', { name: 'Teste com IA', exact: true })).toBeVisible();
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
  const testStep = page
    .getByRole('list', { name: 'Etapas da configuração', exact: true })
    .getByRole('button', { name: 'Etapa 2: Testar', exact: true });
  // O tenant semeado é compartilhado pela suíte: testes anteriores já podem
  // ter registrado perguntas, e a Etapa 2 parte desse piso do servidor.
  const progress = await (
    await page.request.get('http://localhost:3001/api/setup-assistant')
  ).json();
  const serverFloor = Math.min(3, Number(progress.facts?.questionsTested ?? 0));
  await expect
    .poll(async () => displayedTestedCount(await testStep.textContent()))
    .toBe(serverFloor);
  const log = simulator.getByRole('log', { name: 'Conversa de teste', exact: true });
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  await expect(simulator.getByRole('button', { name: 'Prévia gratuita', exact: true })).toHaveCount(
    0,
  );
  await expect(log).not.toContainText('Exemplo ilustrativo');
  await expect(log).not.toContainText('Cliente fictício');
  await expect(log).not.toContainText('Oi! Gostaria de saber mais');
  expect(calls).toHaveLength(0);
  const sendIcon = simulator
    .getByRole('button', { name: 'Enviar teste', exact: true })
    .locator('svg');
  await expect(sendIcon).toHaveAttribute('data-icon', 'mic');
  await input.fill('   ');
  await expect(sendIcon).toHaveAttribute('data-icon', 'mic');
  await input.fill('Gostaria de entender como funciona a empresa.');
  await expect(sendIcon).toHaveAttribute('data-icon', 'send');
  await expect(input).toHaveCSS('box-shadow', 'none');
  await simulator.locator('.asst-wa').screenshot({
    path: 'test-results/assistant-simulator-typed.png',
    animations: 'disabled',
  });
  expect(calls).toHaveLength(0);
  let response = page.waitForResponse(endpoint + '/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(log).toContainText('Oi! Para começarmos, me conte o que você precisa.');
  expect(calls).toHaveLength(1);
  await expect
    .poll(async () => displayedTestedCount(await testStep.textContent()))
    .toBe(Math.max(serverFloor, 1));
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

  await page.getByRole('button', { name: 'Etapa 1: Conversar', exact: true }).click();
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  await page
    .getByLabel('Objetivo do assistente')
    .fill('Entender a necessidade e encaminhar para uma pessoa da equipe.');
  const save = page.waitForResponse(
    (response) => response.url() === endpoint && response.request().method() === 'PUT',
  );
  await page
    .locator('.ui-popup-footer')
    .getByRole('button', { name: 'Salvar rascunho', exact: true })
    .click();
  expect((await save).status()).toBe(200);
  await page.keyboard.press('Escape');
  await testStep.click();
  // Nova revisão zera a contagem local, mas nunca fica abaixo do piso do servidor.
  await expect
    .poll(async () => displayedTestedCount(await testStep.textContent()))
    .toBe(serverFloor);
  await expect(
    simulator.getByRole('button', { name: 'Salvar rascunho para testar', exact: true }),
  ).toHaveCount(0);
  await input.fill('Testar a versão atualizada.');
  await expect(input).toHaveValue('Testar a versão atualizada.');
  expect(calls).toHaveLength(2);
  await expect
    .poll(async () => displayedTestedCount(await testStep.textContent()))
    .toBe(serverFloor);
  response = page.waitForResponse(endpoint + '/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await response).status()).toBe(200);
  expect(calls).toHaveLength(3);
  await expect
    .poll(async () => displayedTestedCount(await testStep.textContent()))
    .toBe(Math.max(serverFloor, 1));
  expect(calls[2]!.revision).toBeGreaterThan(calls[0]!.revision);
  expect(calls[2]!.messages).toHaveLength(1);

  await page.setViewportSize({ width: 375, height: 812 });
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
  await simulator.getByRole('button', { name: 'Nova conversa', exact: true }).click();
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
    await simulator
      .getByRole('form', { name: 'Mensagem de teste', exact: true })
      .dispatchEvent('submit');
    await expect(
      simulator.getByRole('button', { name: 'Consultando IA…', exact: true }),
    ).toBeDisabled();
    await simulator
      .getByRole('form', { name: 'Mensagem de teste', exact: true })
      .dispatchEvent('submit');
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

test('journey links configuration review test and publication without automatic inference', async ({
  page,
}) => {
  const simulator = await openSavedAssistant(page);
  const calls: string[] = [];
  page.on('request', (request) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method()))
      calls.push(request.method() + ' ' + new URL(request.url()).pathname);
  });
  const steps = page.getByRole('list', { name: 'Etapas da configuração', exact: true });
  await expect(steps.getByRole('button')).toHaveCount(3);
  const conversar = steps.getByRole('button', { name: 'Etapa 1: Conversar', exact: true });
  const testar = steps.getByRole('button', { name: 'Etapa 2: Testar', exact: true });
  const publicar = steps.getByRole('button', { name: 'Etapa 3: Publicar', exact: true });
  await conversar.click();
  await expect(page.getByLabel('Mensagem para a configuradora')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Ver ficha', exact: true })).toHaveCount(0);
  await testar.click();
  await expect(
    simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true }),
  ).toBeFocused();
  await publicar.click();
  await expect(simulator).toBeHidden();
  const company = page.getByRole('button', { name: 'Ver ficha', exact: true });
  await company.click();
  await expect(page.getByRole('dialog', { name: 'Dados da empresa', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(company).toBeFocused();
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Revisar e publicar', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(calls).toEqual([]);
  await page.screenshot({
    path: 'docs/engineering/evidence/assistant-journey/desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  for (const button of await steps.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await testar.click();
  await expect(simulator).toBeVisible();
  expect(calls).toEqual([]);
  await page.screenshot({
    path: 'docs/engineering/evidence/assistant-journey/mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('invalid simulation responses never mark a draft as tested', async ({ page }) => {
  const simulator = await openSavedAssistant(page);
  const testStep = page
    .getByRole('list', { name: 'Etapas da configuração', exact: true })
    .getByRole('button', { name: 'Etapa 2: Testar', exact: true });
  await page.route(
    '**/api/settings/assistant/simulations',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          revision: -1,
          replyParts: ['Resposta fora desta revisão.'],
          remaining: 9,
        }),
      }),
    { times: 1 },
  );
  await simulator
    .getByRole('textbox', { name: 'Mensagem de teste', exact: true })
    .fill('Testar sem aceitar resposta de outra revisão.');
  // A contagem exibida já inclui o piso do servidor; a resposta inválida não soma nada.
  const testedBefore = (await testStep.textContent())?.trim() ?? '';
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  await expect(simulator.getByRole('alert')).toBeVisible();
  await expect(testStep).toContainText(testedBefore);
  await expect(simulator.getByRole('log')).not.toContainText('Resposta fora desta revisão.');
});

test('a cancelled response cannot mark the saved revision after an edit is reverted', async ({
  page,
}) => {
  const simulator = await openSavedAssistant(page);
  const testStep = page
    .getByRole('list', { name: 'Etapas da configuração', exact: true })
    .getByRole('button', { name: 'Etapa 2: Testar', exact: true });
  let release!: () => void;
  let complete!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const delivered = new Promise<void>((resolve) => {
    complete = resolve;
  });
  await page.route('**/api/settings/assistant/simulations', async (route) => {
    const { revision } = route.request().postDataJSON();
    await waiting;
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ revision, replyParts: ['Resposta cancelada.'], remaining: 9 }),
      });
    } finally {
      complete();
    }
  });
  try {
    const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
    const testedBefore = (await testStep.textContent())?.trim() ?? '';
    await input.fill('Mensagem durante edição.');
    await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
    await expect(
      simulator.getByRole('button', { name: 'Consultando IA…', exact: true }),
    ).toBeDisabled();
    await page.getByRole('button', { name: 'Etapa 1: Conversar', exact: true }).click();
    await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
    await page.getByLabel('Objetivo do assistente').fill('Edição temporária antes da resposta.');
    await page.keyboard.press('Escape');
    await testStep.click();
    await expect(input).toHaveValue('Mensagem durante edição.');
    release();
    await delivered;
    await page.getByRole('button', { name: 'Etapa 1: Conversar', exact: true }).click();
    await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
    await page
      .getByLabel('Objetivo do assistente')
      .fill('Entender o pedido e encaminhar para atendimento.');
    await page.keyboard.press('Escape');
    await testStep.click();
    await expect(
      simulator.getByRole('button', { name: 'Enviar teste', exact: true }),
    ).toBeEnabled();
    await expect(testStep).toContainText(testedBefore);
    await expect(simulator.getByRole('log')).not.toContainText('Resposta cancelada.');
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});
