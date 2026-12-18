import { expect, test } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and API fixture');
const endpoint = 'http://localhost:3001/api/settings/assistant';

test('saved business, prices and course scope reach the test before one coherent publication', async ({
  page,
}) => {
  // Dedicated existing secondary tenant keeps the primary catalog/publication scenarios isolated.
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
  const before = await (await page.request.get(endpoint)).json();
  const beforeCatalog = await (await page.request.get(endpoint + '/catalog')).json();
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  const chat = page.getByRole('region', { name: 'Configuradora do assistente', exact: true });
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill(
      'Alinhamento empresarial: consultoria por R$ 150 por unidade e treinamento empresarial completo por R$ 550 por curso de três dias. Assistente Blessing, profissional e objetiva.',
    );
  const configured = page.waitForResponse(endpoint + '/configurator/messages');
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await configured).status()).toBe(200);
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
  const saved = page.waitForResponse(
    (response) => response.url() === endpoint && response.request().method() === 'PUT',
  );
  const saveResponse = await saved;
  expect(saveResponse.status()).toBe(200);
  const draft = (await saveResponse.json()).draft;
  expect(draft.companyConfiguration.catalogEntries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Consultoria', priceCents: 15000, chargedBy: 'por unidade' }),
      expect.objectContaining({
        name: 'Treinamento empresarial',
        priceCents: 55000,
        chargedBy: 'por curso completo',
        durationDays: 3,
      }),
    ]),
  );
  expect((await (await page.request.get(endpoint)).json()).publishedVersion).toBe(
    before.publishedVersion,
  );
  expect((await (await page.request.get(endpoint + '/catalog')).json()).entries).toEqual(
    beforeCatalog.entries,
  );
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  await simulator
    .getByRole('textbox', { name: 'Mensagem de teste', exact: true })
    .fill('Quanto custa o treinamento empresarial completo de três dias?');
  const tested = page.waitForResponse(endpoint + '/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await tested).status()).toBe(200);
  await expect(simulator.getByRole('log')).toContainText('R$ 550,00 por curso completo de 3 dias');
  await page
    .locator('.assistant-toolbar')
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  const review = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
  await expect(
    review.getByRole('region', {
      name: 'Configuração completa para testar e publicar',
      exact: true,
    }),
  ).toContainText('Treinamento empresarial');
  await expect(review).toContainText('550,00');
  await review.getByLabel(/Conferi o rascunho salvo/).check();
  let releasePublication!: () => void;
  const publicationGate = new Promise<void>((resolve) => {
    releasePublication = resolve;
  });
  await page.route('**/api/settings/assistant/publish', async (route) => {
    await publicationGate;
    await route.continue();
  });
  let failConfirmation = true;
  await page.route('**/api/settings/assistant', async (route) => {
    if (route.request().method() === 'GET' && failConfirmation) {
      failConfirmation = false;
      await route.abort();
    } else await route.continue();
  });
  const published = page.waitForResponse(endpoint + '/publish');
  await review.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Publicar esta configuração no WhatsApp agora?', exact: true })
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  await expect(
    page.getByRole('status', { name: 'Status da publicação', exact: true }),
  ).toContainText('Ativando configuração');
  await expect(review.getByRole('button', { name: 'Publicando…', exact: true })).toBeDisabled();
  releasePublication();
  expect((await published).status()).toBe(200);
  await expect(
    page.getByRole('status', { name: 'Status da publicação', exact: true }),
  ).toContainText('Confirmação pendente');
  await expect(
    review.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }),
  ).toBeDisabled();
  await review.getByRole('button', { name: 'Consultar publicação', exact: true }).click();
  await expect(review).toContainText('confirmada no servidor');
  const active = await (await page.request.get(endpoint)).json();
  await expect(
    page.getByRole('status', { name: 'Status da publicação', exact: true }).locator('strong'),
  ).toHaveText(`Versão ${active.publishedVersion}`);
  await expect(
    page.getByRole('status', { name: 'Status da publicação', exact: true }),
  ).toContainText('Vale a partir da próxima mensagem');
  expect(active.publishedProfile.companyConfiguration).toEqual(draft.companyConfiguration);
  expect(active.publishedProfile.draftRevision).toBe(draft.revision);
  const catalog = await (await page.request.get(endpoint + '/catalog')).json();
  expect(catalog.entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Consultoria', priceCents: 15000 }),
      expect.objectContaining({
        name: 'Treinamento empresarial',
        priceCents: 55000,
        chargedBy: 'por curso completo',
        durationDays: 3,
      }),
    ]),
  );
});
