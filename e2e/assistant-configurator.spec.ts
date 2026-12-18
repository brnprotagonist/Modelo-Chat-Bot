import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import {
  e2eCompleteCompanyConfiguration,
  publishSharedAssistantConfiguration,
} from './assistant-company.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const endpoint = 'http://localhost:3001/api/settings/assistant/configurator';
const settingsEndpoint = 'http://localhost:3001/api/settings/assistant';
const sharedTenantId = '60606060-6060-4060-8060-606060606060';
let publishedIntegratedProfile = false;

test.afterAll(async () => {
  if (!publishedIntegratedProfile || !process.env.TEST_DATABASE_URL) return;
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    // Publicar perfil com catálogo integrado bloqueia, por contrato, a publicação
    // isolada do catálogo. Este arquivo divide o tenant com os cenários de
    // company-profile, que limpam a configuração antes de publicar o catálogo
    // sozinho. Aqui a versão nova volta com a configuração completa: o portão do
    // Meu Assistente pausa a IA para as specs seguintes quando ela falta.
    await publishSharedAssistantConfiguration(
      pool,
      sharedTenantId,
      e2eCompleteCompanyConfiguration,
    );
  } finally {
    await pool.end();
  }
});

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openConfigurator(page: Page, mobile = false) {
  if (mobile) {
    await page.getByRole('link', { name: 'Assistente', exact: true }).click();
  } else {
    await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  }
  const chat = page.getByRole('region', { name: 'Configuradora do assistente', exact: true });
  await expect(chat.getByLabel('Mensagem para a configuradora')).toBeVisible();
  return chat;
}

test('studio resumes the saved assistant and keeps editors behind accessible panels', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 1024 });
  await signIn(page);
  const current = await (await page.request.get(endpoint)).json();
  await page.request.delete(endpoint, { data: { expectedRevision: current.revision } });
  const chat = await openConfigurator(page);
  // Reiniciar a conversa preserva o rascunho salvo e retoma dele, sem reabrir a
  // entrevista inicial nem apagar o assistente publicado.
  await expect(chat).toContainText('Vamos revisar o assistente');
  await expect(chat).not.toContainText('Vamos configurar sua empresa');
  await expect(page.getByRole('button', { name: 'Abrir Meu Assistente', exact: true })).toHaveCount(
    0,
  );
  // Uma etapa por tela: serviços e ajustes manuais ficam na etapa 3.
  await expect(page.locator('.assistant-services')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ver ficha', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await expect(
    page.locator('.assistant-services').locator('.service-list, .service-list-empty'),
  ).toBeVisible();
  await expect(page.locator('.assistant-services').getByText('Interpretar sem IA')).toHaveCount(0);
  await expect(page.getByRole('form', { name: 'Rascunho do assistente', exact: true })).toHaveCount(
    0,
  );
  const company = page.getByRole('button', { name: 'Ver ficha', exact: true });
  await company.click();
  const dialog = page.getByRole('dialog', { name: 'Dados da empresa', exact: true });
  await expect(dialog).toBeVisible();
  // Aberto por clique (ponteiro), o foco vai para o próprio painel, sem anel
  // em nenhum controle; pelo teclado, iria para o primeiro controle.
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(company).toBeFocused();
  await page
    .locator('.assistant-toolbar')
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  await page.getByRole('button', { name: 'Editar rascunho', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Mais ajustes', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Etapa 1: Conversar', exact: true }).click();
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill(
      'Dados da empresa: somos uma tapeçaria. Queremos encaminhar orçamentos. Não sei os preços, os dados nem os limites ainda.',
    );
  await page.waitForTimeout(1100);
  const response = page.waitForResponse(endpoint + '/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(page.locator('.assistant-steps')).toContainText('de 7 perguntas');
  await expect(chat).toContainText('Como prefere o jeito de conversar');
  await expect(page.getByRole('region', { name: 'Prévia ao vivo', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Continuar: testar', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Prévia ao vivo', exact: true })).toBeVisible();
  await expect(chat).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({
    path: 'test-results/assistant-studio-desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('studio and panels follow the panel theme in desktop and mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 1024 });
  await signIn(page);
  for (const theme of ['light']) {
    await page.getByRole('link', { name: 'Perfil da empresa', exact: true }).click();
    await expect(page.getByLabel('Tema do painel')).toHaveCount(0);
    const chat = await openConfigurator(page);
    const bodyBackground = await page
      .locator('body')
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    await expect(page.locator('.app-main')).toHaveCSS('background-color', bodyBackground);
    const surface = await page
      .locator('.assistant-workspace-editor')
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    await expect(chat.getByLabel('Mensagem para a configuradora')).toHaveCSS(
      'background-color',
      surface,
    );
    await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
    await expect(page.locator('.asst-wa')).toBeVisible();
    await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
    await page.getByRole('button', { name: 'Ver ficha', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Dados da empresa', exact: true });
    await expect(dialog).toHaveCSS('color-scheme', theme);
    await expect(dialog.locator('header')).toHaveCSS('background-color', surface);
    await page.keyboard.press('Escape');
    await page.screenshot({
      path: `test-results/assistant-studio-${theme}-desktop.png`,
      fullPage: true,
      animations: 'disabled',
    });
  }
  await page.getByRole('link', { name: 'Perfil da empresa', exact: true }).click();
  await expect(page.getByLabel('Tema do painel')).toHaveCount(0);
  await openConfigurator(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByLabel('Mensagem para a configuradora').scrollIntoViewIfNeeded();
  await expect(page.getByLabel('Mensagem para a configuradora')).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({
    path: 'test-results/assistant-studio-light-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Prévia ao vivo', exact: true })).toBeVisible();
  await page.screenshot({
    path: 'test-results/assistant-studio-light-mobile-preview.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('partial company answers lead only to the remaining detail and survive reload', async ({
  page,
}) => {
  await signIn(page);
  const before = await (await page.request.get(endpoint)).json();
  await page.request.delete(endpoint, { data: { expectedRevision: before.revision } });
  let chat = await openConfigurator(page);
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill('Limites: Não prometer resolução completa; buscar a melhor solução possível.');
  await page.waitForTimeout(1100);
  let response = page.waitForResponse(endpoint + '/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(chat.getByRole('log')).toContainText('Quando devemos chamar uma pessoa da equipe?');
  await expect(chat.getByRole('log')).not.toContainText('e o que o assistente não pode prometer?');
  await page.reload();
  chat = await openConfigurator(page);
  await expect(chat.getByRole('log')).toContainText('Quando devemos chamar uma pessoa da equipe?');
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill('Encaminhar: quando pedir orçamento ou falar com uma pessoa.');
  await page.waitForTimeout(1100);
  response = page.waitForResponse(endpoint + '/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  const completed = await response;
  expect(completed.status()).toBe(200);
  const state = await completed.json();
  expect(state.configuration.handoffRules).toContain('Não prometer resolução completa');
  expect(state.configuration.handoffRules).toContain('pedir orçamento');
  expect(state.nextRequirement).toBe('personality');
  expect(state.messages.at(-1).content).not.toContain('Quando devemos chamar');
});

test('sent text appears immediately while a slow response is pending, without retry', async ({
  page,
}) => {
  await signIn(page);
  const chat = await openConfigurator(page);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route('**/api/settings/assistant/configurator/messages', async (route) => {
    calls++;
    await waiting;
    await route.continue();
  });
  try {
    await chat
      .getByLabel('Mensagem para a configuradora')
      .fill('Mensagem com resposta controladamente lenta');
    await page.waitForTimeout(1100);
    await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
    await expect(chat.getByRole('log')).toContainText(
      'Mensagem com resposta controladamente lenta',
    );
    await expect(
      chat.getByRole('status').filter({ hasText: 'Preparando sua resposta' }),
    ).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Enviar mensagem', exact: true })).toBeDisabled();
    await expect(chat.getByLabel('Mensagem para a configuradora')).toHaveValue('');
    expect(calls).toBe(1);
    const response = page.waitForResponse(endpoint + '/messages');
    release();
    expect((await response).status()).toBe(200);
    await expect(chat).not.toContainText('Preparando sua resposta');
    expect(calls).toBe(1);
  } finally {
    release();
  }
});

test('a chat answer reaches the draft and keeps the manual edits it did not touch', async ({
  page,
}) => {
  const manualObjective = 'Objetivo manual que o chat não tocou';
  await signIn(page);
  const before = await (await page.request.get(settingsEndpoint)).json();
  let failure: unknown;
  try {
    const chat = await openConfigurator(page);
    await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Objetivo do assistente', exact: true })
      .fill(manualObjective);
    await page.keyboard.press('Escape');
    await chat
      .getByLabel('Mensagem para a configuradora')
      .fill('O nome do assistente deve ser Clara');
    await page.waitForTimeout(1100);
    const response = page.waitForResponse(endpoint + '/messages');
    await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
    expect((await response).status()).toBe(200);
    // O dono pediu no chat: o nome muda sem botão extra; o objetivo manual fica.
    await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
    await expect(page.getByLabel('Nome do assistente', { exact: true })).toHaveValue('Clara');
    await expect(
      page.getByRole('textbox', { name: 'Objetivo do assistente', exact: true }),
    ).toHaveValue(manualObjective);
  } catch (error) {
    failure = error;
  }
  // Devolve o rascunho anterior para os outros cenários do arquivo.
  try {
    const draft = before.draft;
    if (draft) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const now = await (await page.request.get(settingsEndpoint)).json();
        const restored = await page.request.put(settingsEndpoint, {
          data: {
            assistantName: draft.assistantName,
            personality: draft.personality,
            objectiveText: draft.objectiveText,
            instructionsText: draft.instructionsText ?? '',
            ...(draft.companyConfiguration
              ? { companyConfiguration: draft.companyConfiguration }
              : {}),
            revision: now.draft?.revision ?? 0,
          },
        });
        if (restored.status() === 200) break;
        if (attempt === 2) expect(restored.status()).toBe(200);
      }
    }
  } catch (restoreError) {
    failure ??= restoreError;
  }
  if (failure) throw failure;
});

test('after a reload the chat still writes to the draft and keeps manual edits', async ({
  page,
}, testInfo) => {
  const settings = 'http://localhost:3001/api/settings/assistant';
  const manualObjective = `Objetivo manual que sobrevive ao recarregar ${testInfo.retry}`;
  await signIn(page);
  await openConfigurator(page);
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  const autosaved = page.waitForResponse(
    (response) => response.url() === settings && response.request().method() === 'PUT',
  );
  await page.getByLabel('Nome do assistente', { exact: true }).fill('Nome manual');
  await page
    .getByRole('textbox', { name: 'Objetivo do assistente', exact: true })
    .fill(manualObjective);
  expect((await autosaved).status()).toBe(200);
  await page.keyboard.press('Escape');

  // Relato de 12/12: depois de recarregar, as respostas do chat não chegavam ao rascunho.
  await page.reload();
  const chat = await openConfigurator(page);
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill('O nome do assistente deve ser Clara');
  await page.waitForTimeout(1100);
  const response = page.waitForResponse(endpoint + '/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(
    page.getByRole('button', { name: 'Usar proposta no rascunho', exact: true }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  await expect(page.getByLabel('Nome do assistente', { exact: true })).toHaveValue('Clara');
  await expect(
    page.getByRole('textbox', { name: 'Objetivo do assistente', exact: true }),
  ).toHaveValue(manualObjective);
});

test('mobile panels respect reduced motion and preserve the two-view workspace', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const chat = await openConfigurator(page, true);
  await expect(chat).toBeVisible();
  await chat.getByLabel('Mensagem para a configuradora').scrollIntoViewIfNeeded();
  await expect(chat.getByLabel('Mensagem para a configuradora')).toBeInViewport({ ratio: 1 });
  expect(
    await chat
      .locator('.asst-iv-row')
      .first()
      .evaluate((node) => getComputedStyle(node).animationName),
  ).toBe('none');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: /^Adicionar serviço$/ }).click();
  await expect(page.getByRole('dialog', { name: 'Adicionar serviço', exact: true })).toBeVisible();
  await page
    .getByLabel('Conte o serviço como você falaria')
    .fill('Rascunho de serviço preservado ao fechar');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Adicionar serviço$/ }).click();
  await expect(page.getByLabel('Conte o serviço como você falaria')).toHaveValue(
    'Rascunho de serviço preservado ao fechar',
  );
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Prévia ao vivo', exact: true })).toBeVisible();
  await page.screenshot({
    path: 'test-results/assistant-studio-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('one message creates a resumable proposal and a correction without publishing', async ({
  page,
}) => {
  await signIn(page);
  const before = await (
    await page.request.get('http://localhost:3001/api/settings/assistant')
  ).json();
  const chat = await openConfigurator(page);
  const calls: string[] = [];
  page.on('request', (request) => {
    if (request.url() === endpoint + '/messages') calls.push(request.postData() ?? '');
  });
  await chat.getByLabel('Mensagem para a configuradora').fill('Quero chamar de Lia');
  const sent = page.waitForResponse(endpoint + '/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await sent).status()).toBe(200);
  await expect(chat).toContainText('Lia');
  expect(calls).toHaveLength(1);
  const state = await (await page.request.get(endpoint)).json();
  expect(state.configuration.assistantName).toBe('Lia');
  await page.reload();
  const resumed = await openConfigurator(page);
  await expect(resumed).toContainText('Quero chamar de Lia');
  await resumed.getByLabel('Mensagem para a configuradora').fill('Troque o nome para Clara');
  // Respect the persistent one-second tenant throttle before this second inference.
  await page.waitForTimeout(1100);
  const corrected = page.waitForResponse(endpoint + '/messages');
  await resumed.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await corrected).status()).toBe(200);
  expect((await (await page.request.get(endpoint)).json()).configuration.assistantName).toBe(
    'Clara',
  );
  expect(calls).toHaveLength(2);
  const after = await (
    await page.request.get('http://localhost:3001/api/settings/assistant')
  ).json();
  expect(after.publishedVersion).toBe(before.publishedVersion);
  expect(after.publishedProfile).toEqual(before.publishedProfile);
});

test('conflict preserves the unsent message and never retries automatically', async ({ page }) => {
  await signIn(page);
  const chat = await openConfigurator(page);
  let requests = 0;
  await page.route('**/api/settings/assistant/configurator/messages', async (route) => {
    requests += 1;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'conflict',
        message: 'A sessão foi alterada. Revise a versão salva.',
      }),
    });
  });
  const message = chat.getByLabel('Mensagem para a configuradora');
  await message.fill('Minha correção ainda não enviada');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  await expect(chat.getByRole('alert')).toBeVisible();
  await expect(message).toHaveValue('Minha correção ainda não enviada');
  expect(requests).toBe(1);
});

test('audio is transcribed into editable text without calling the configurator', async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Denied', 'NotAllowedError');
    };
  });
  await signIn(page);
  const chat = await openConfigurator(page);
  await chat.getByRole('button', { name: 'Gravar áudio', exact: true }).click();
  await expect(chat.getByRole('alert')).toContainText('permissão negada');
  const calls: string[] = [];
  page.on('request', (request) => {
    if (request.url() === endpoint + '/messages') calls.push(request.url());
  });
  const wav = Buffer.alloc(16044);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(16000, 40);
  const transcribed = page.waitForResponse(endpoint + '/transcriptions');
  await chat
    .getByLabel('Anexar áudio')
    .setInputFiles({ name: 'resposta.wav', mimeType: 'audio/wav', buffer: wav });
  expect((await transcribed).status()).toBe(200);
  await expect(chat.getByLabel('Mensagem para a configuradora')).toHaveValue('Quero chamar de Lia');
  await chat.getByLabel('Mensagem para a configuradora').fill('Texto corrigido por mim');
  expect(calls).toHaveLength(0);
});

test('quota error keeps the message and does not retry a paid request', async ({ page }) => {
  await signIn(page);
  const chat = await openConfigurator(page);
  let requests = 0;
  await page.route('**/api/settings/assistant/configurator/messages', async (route) => {
    requests++;
    await route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'quota', message: 'Limite de uso atingido.' }),
    });
  });
  await chat.getByLabel('Mensagem para a configuradora').fill('Texto preservado ao atingir a cota');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  await expect(chat.getByRole('alert')).toContainText('Limite');
  await expect(chat.getByLabel('Mensagem para a configuradora')).toHaveValue(
    'Texto preservado ao atingir a cota',
  );
  expect(requests).toBe(1);
});

test('records browser audio, normalizes PCM and validates its duration on the real API', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['microphone']);
  await signIn(page);
  const chat = await openConfigurator(page);
  await chat.getByRole('button', { name: 'Gravar áudio', exact: true }).click();
  await expect(chat.getByRole('button', { name: 'Parar gravação', exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  const transcribed = page.waitForResponse(endpoint + '/transcriptions');
  await chat.getByRole('button', { name: 'Parar gravação', exact: true }).click();
  const response = await transcribed;
  expect(response.status()).toBe(200);
  const payload = response.request().postDataJSON();
  expect(payload.mimeType).toBe('audio/wav');
  expect(Buffer.from(payload.audioBase64, 'base64').subarray(0, 4).toString()).toBe('RIFF');
  await expect(chat.getByLabel('Mensagem para a configuradora')).toHaveValue('Quero chamar de Lia');
});

test('preserves a failed recording for listening and one explicit transcription retry', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['microphone']);
  await signIn(page);
  const chat = await openConfigurator(page);
  let calls = 0;
  let configureCalls = 0;
  page.on('request', (request) => {
    if (request.url() === endpoint + '/messages') configureCalls++;
  });
  await page.route('**/api/settings/assistant/configurator/transcriptions', async (route) => {
    calls++;
    await route.fulfill({
      status: calls === 1 ? 502 : 200,
      contentType: 'application/json',
      body: JSON.stringify(
        calls === 1
          ? { message: 'Falha temporária de transcrição.' }
          : { text: 'Consultoria por cento e cinquenta reais' },
      ),
    });
  });
  await chat.getByRole('button', { name: 'Gravar áudio', exact: true }).click();
  await expect(chat.getByRole('button', { name: 'Parar gravação', exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await chat.getByRole('button', { name: 'Parar gravação', exact: true }).click();
  await expect(chat.getByRole('alert')).toContainText('Falha temporária');
  await expect(chat.getByLabel('Ouvir áudio gravado')).toBeVisible();
  await expect(chat.getByRole('link', { name: 'Baixar gravação', exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  expect(calls).toBe(1);
  await chat.getByRole('button', { name: 'Tentar transcrever novamente', exact: true }).click();
  await expect(chat.getByLabel('Mensagem para a configuradora')).toHaveValue(
    'Consultoria por cento e cinquenta reais',
  );
  expect(calls).toBe(2);
  expect(configureCalls).toBe(0);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

test('mobile starts with chat and keeps unsent text private after an account change', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  const chat = await openConfigurator(page, true);
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill('Informação privada ainda não enviada');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(
    false,
  );
  await page.context().clearCookies();
  await signIn(page, 'other@example.test');
  const other = await openConfigurator(page, true);
  await expect(other.getByLabel('Mensagem para a configuradora')).toHaveValue('');
  await expect(other).not.toContainText('Informação privada ainda não enviada');
});

test('reset discards pending price proposals while preserving the published catalog', async ({
  page,
}) => {
  await signIn(page);
  const chat = await openConfigurator(page);
  const before = await (
    await page.request.get('http://localhost:3001/api/settings/assistant/catalog')
  ).json();
  await chat.getByLabel('Mensagem para a configuradora').fill('Tenho um serviço com preço fixo');
  await page.waitForTimeout(1100);
  const proposed = page.waitForResponse(endpoint + '/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await proposed).status()).toBe(200);
  // A resposta do chat entra direto no rascunho, sem botão de aceite.
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await expect(page.locator('.assistant-services .service-list')).toContainText('Serviço de teste');
  const reset = page.waitForResponse(
    (response) => response.url() === endpoint && response.request().method() === 'DELETE',
  );
  await page.getByRole('button', { name: 'Etapa 1: Conversar', exact: true }).click();
  await chat.getByRole('button', { name: 'Reiniciar conversa', exact: true }).click();
  const resetConfirm = page.getByRole('dialog', {
    name: 'Apagar esta conversa e começar novamente?',
    exact: true,
  });
  await expect(resetConfirm).toContainText('O rascunho salvo será preservado.');
  await resetConfirm.getByRole('button', { name: 'Apagar conversa', exact: true }).click();
  expect((await reset).status()).toBe(200);
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: /^Adicionar serviço$/ }).click();
  await expect(
    page.getByRole('button', { name: 'Preparar propostas para revisão', exact: true }),
  ).toHaveCount(0);
  const after = await (
    await page.request.get('http://localhost:3001/api/settings/assistant/catalog')
  ).json();
  expect(after.entries).toEqual(before.entries);
  expect(after.version).toBe(before.version);
});

test('os quatro pop-ups do assistente abrem no centro em 1440 px e sobem da base em 390 px', async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  const openers = [
    {
      opener: page.getByRole('button', { name: 'Adicionar serviço', exact: true }),
      title: 'Adicionar serviço',
    },
    {
      opener: page.getByRole('button', { name: 'Ver ficha', exact: true }),
      title: 'Dados da empresa',
    },
    {
      opener: page.getByRole('button', { name: 'Mais ajustes', exact: true }),
      title: 'Mais ajustes',
    },
    {
      opener: page
        .locator('.assistant-toolbar')
        .getByRole('button', { name: 'Publicar', exact: true }),
      title: 'Revisar e publicar',
    },
  ];
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    for (const { opener: button, title } of openers) {
      await button.click();
      const panel = page.getByRole('dialog', { name: title });
      await expect(panel).toBeVisible();
      await expect(panel).toHaveClass(/ui-popup/);
      await panel.evaluate((node) =>
        Promise.all(node.getAnimations().map((animation) => animation.finished)),
      );
      const box = (await panel.boundingBox())!;
      const height = width === 390 ? 844 : 960;
      if (width === 390) {
        expect(Math.round(box.width)).toBe(390);
        expect(Math.round(box.y + box.height)).toBe(height);
      } else {
        expect(box.width).toBeLessThanOrEqual(680);
        expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs(box.y + box.height / 2 - height / 2)).toBeLessThanOrEqual(1);
      }
      await expect(panel.locator('.ui-popup-badge')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: title })).toHaveCount(0);
      await expect(button).toBeFocused();
    }
  }
});

test('o resumo de Dados da empresa lê a configuração salva, não a conversa', async ({ page }) => {
  const settingsEndpoint = 'http://localhost:3001/api/settings/assistant';
  await signIn(page);
  const current = await (await page.request.get(endpoint)).json();
  const session = await (
    await page.request.delete(endpoint, { data: { expectedRevision: current.revision } })
  ).json();
  const before = await (await page.request.get(settingsEndpoint)).json();
  const companyConfiguration = {
    businessSummary: 'Treinamento de segurança do trabalho para empresas.',
    pricingPolicy: 'FIXED',
    requiredCustomerData: 'Quantidade de pessoas e cidade.',
    handoffRules: 'Chamar uma pessoa quando o cliente pedir desconto.',
    catalogEntries: [
      {
        kind: 'SERVICE',
        name: 'Treinamento',
        priceCents: 15000,
        currency: 'BRL',
        chargedBy: 'por sessão',
      },
    ],
    commercialPolicy: {
      discount: { offered: false, maxPercentPix: null },
      installments: { offered: false, maxInstallments: null, withInterest: null },
      deposit: { required: false, percent: null },
    },
  };
  const saved = await page.request.put(settingsEndpoint, {
    data: {
      assistantName: 'Joy',
      personality: 'PROFESSIONAL_DIRECT',
      objectiveText: 'Explicar o treinamento de segurança do trabalho e coletar os dados do time.',
      instructionsText: '',
      companyConfiguration,
      revision: before.draft?.revision ?? 0,
    },
  });
  expect(saved.status()).toBe(200);
  const draft = (await saved.json()).draft;
  const published = await page.request.post(settingsEndpoint + '/publish', {
    data: {
      expectedVersion: before.publishedVersion ?? 0,
      draftRevision: draft.revision,
      confirmed: true,
      configuratorRevision: session.revision,
      reviewedMissingFields: true,
    },
  });
  expect(published.status()).toBe(200);
  publishedIntegratedProfile = true;

  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  await expect(
    page.getByRole('region', { name: 'Configuradora do assistente', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: 'Ver ficha', exact: true }).click();
  let summary = page.getByRole('region', { name: 'Resumo da configuração', exact: true });
  await expect(summary.getByRole('heading', { level: 3 })).toContainText('7/7 informações');
  await expect(summary).toContainText('Robinson & Robinson Tapeçaria');
  await expect(summary).toContainText('Joy');
  await expect(summary).toContainText('Treinamento de segurança do trabalho para empresas.');
  await expect(summary).toContainText('Profissional e objetivo');
  await expect(summary).toContainText('Treinamento: R$');
  await expect(summary).toContainText('Quantidade de pessoas e cidade.');
  await expect(summary).not.toContainText('Pendente');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
  await expect(review).not.toContainText('Faltam');
  await expect(review).toContainText('Completos');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  const advanced = page.getByRole('dialog', { name: 'Mais ajustes', exact: true });
  await expect(
    advanced.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }),
  ).toHaveCount(0);
  const savedName = 'Joy Atualizada';
  await advanced.getByLabel('Nome do assistente', { exact: true }).fill(savedName);
  const put = page.waitForResponse(
    (response) => response.url() === settingsEndpoint && response.request().method() === 'PUT',
  );
  await advanced
    .locator('.ui-popup-footer')
    .getByRole('button', { name: 'Salvar rascunho', exact: true })
    .click();
  expect((await put).status()).toBe(200);
  await expect(page.getByRole('status', { name: 'Estado do rascunho', exact: true })).toContainText(
    /Salvo|Rascunho salvo/,
  );
  await page.keyboard.press('Escape');

  // Sem recarregar a página: o resumo passa a ler o rascunho recém-salvo.
  await page.getByRole('button', { name: 'Ver ficha', exact: true }).click();
  summary = page.getByRole('region', { name: 'Resumo da configuração', exact: true });
  await expect(summary.getByRole('heading', { level: 3 })).toContainText('7/7 informações');
  await expect(summary).toContainText(savedName);
  await page.keyboard.press('Escape');

  // Fonte com duas informações faltando: a contagem acompanha no pop-up e em Mais ajustes.
  const updated = await (await page.request.get(settingsEndpoint)).json();
  const partial = await page.request.put(settingsEndpoint, {
    data: {
      assistantName: savedName,
      personality: 'PROFESSIONAL_DIRECT',
      objectiveText: 'Explicar o treinamento de segurança do trabalho e coletar os dados do time.',
      instructionsText: '',
      companyConfiguration: {
        ...companyConfiguration,
        businessSummary: '',
        requiredCustomerData: '',
      },
      revision: updated.draft.revision,
    },
  });
  expect(partial.status()).toBe(200);
  await page.reload();
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: 'Ver ficha', exact: true }).click();
  summary = page.getByRole('region', { name: 'Resumo da configuração', exact: true });
  await expect(summary.getByRole('heading', { level: 3 })).toContainText('5/7 informações');
  await expect(summary.locator('dd').filter({ hasText: 'Pendente' })).toHaveCount(2);
  await expect(summary).toContainText(
    'Pendências para revisão antes de publicar: Negócio e público, Dados para atender.',
  );
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  await expect(
    page
      .getByRole('dialog', { name: 'Mais ajustes', exact: true })
      .getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Revisar e publicar', exact: true })).toContainText(
    'Faltam 2 informações na conversa.',
  );
});

test('guides the owner to Integrações when Google Agenda is not connected', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 1024 });
  await signIn(page);
  const current = await (await page.request.get(endpoint)).json();
  await page.request.delete(endpoint, { data: { expectedRevision: current.revision } });
  const chat = await openConfigurator(page);
  await chat.getByLabel('Mensagem para a configuradora').fill('tenho 3 boxes de lavagem');
  await page.waitForTimeout(1100);
  const response = page.waitForResponse(endpoint + '/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(chat).toContainText('conecte o Google Agenda em Perfil da empresa > Integrações');
  await expect(chat).toContainText('Nada foi alterado.');
});
