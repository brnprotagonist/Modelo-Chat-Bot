import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const endpoint = 'http://localhost:3001/api/settings/assistant/configurator';
const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'site');

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openConfigurator(page: Page) {
  await page.getByRole('link', { name: 'Assistente' }).click();
  const chat = page.getByRole('region', { name: 'Configuradora do assistente' });
  await expect(chat.getByLabel('Mensagem para a configuradora')).toBeVisible();
  return chat;
}

test.describe('estudar o site da empresa', () => {
  let server: Server;
  let siteUrl = '';

  test.beforeAll(async () => {
    server = createServer(async (request, response) => {
      const path = (request.url ?? '/').split('?')[0] ?? '/';
      const name = path === '/' ? 'index.html' : path.replace(/^\//, '');
      if (!/^[a-z0-9.-]+\.(?:html|txt)$/i.test(name)) {
        response.writeHead(404).end('not found');
        return;
      }
      try {
        const body = await readFile(join(fixture, name));
        response.writeHead(200, {
          'content-type': name.endsWith('.txt')
            ? 'text/plain; charset=utf-8'
            : 'text/html; charset=utf-8',
        });
        response.end(body);
      } catch {
        response.writeHead(404).end('not found');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    siteUrl = `http://127.0.0.1:${port}/`;
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
  });

  test('preenche o rascunho com "Vindo do site" e mantém o preço como confirmação', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1536, height: 1024 });
    await signIn(page);
    const current = await (await page.request.get(endpoint)).json();
    await page.request.delete(endpoint, { data: { expectedRevision: current.revision } });
    const beforeConfigurator = await (await page.request.get(endpoint)).json();
    const beforeAssistant = await (
      await page.request.get('http://localhost:3001/api/settings/assistant')
    ).json();
    const chat = await openConfigurator(page);

    const siteField = chat.getByLabel('Site da empresa', { exact: true });
    await expect(siteField).toBeVisible();
    await siteField.fill(siteUrl);
    const studied = page.waitForResponse((response) => response.url() === endpoint + '/site');
    await chat.getByRole('button', { name: 'Estudar site', exact: true }).click();
    expect((await studied).status()).toBe(200);

    await expect(chat).toContainText('Vi no site que');
    await expect(chat).toContainText('É isso mesmo?');
    await expect(chat.getByRole('region', { name: 'Conteúdo lido do site' })).toContainText(
      'Vindo do site',
    );
    await expect(chat.getByRole('region', { name: 'Conteúdo lido do site' })).toContainText(
      'Confirme este preço',
    );
    await expect(chat.getByRole('region', { name: 'Conteúdo lido do site' })).toContainText(
      'R$ 150 por sessão de avaliação',
    );

    await page.getByRole('button', { name: 'Ver ficha', exact: true }).click();
    const summary = page.getByRole('region', { name: 'Resumo da configuração' });
    await expect(summary).toContainText('Vindo do site');
    await expect(summary).toContainText('Confirme este preço');
    await expect(summary).toContainText('R$ 150 por sessão de avaliação');
    // Cenários anteriores deixam no mesmo tenant um rascunho diferente do publicado.
    // Esse rascunho é protegido como edição do dono, e a proposta do site espera o aceite.
    const useProposal = page.getByRole('button', { name: 'Usar proposta no rascunho' });
    if (await useProposal.isVisible()) await useProposal.click();
    await page.keyboard.press('Escape');

    // O rascunho salva sozinho e não carrega preço do site no catálogo.
    await expect(page.getByRole('status', { name: 'Estado do rascunho' })).toContainText(
      /Salv|Alterações/,
    );
    await expect
      .poll(async () => {
        const settings = await (
          await page.request.get('http://localhost:3001/api/settings/assistant')
        ).json();
        return settings.draft?.companyConfiguration?.catalogEntries ?? [];
      })
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Reforma de sofá', priceCents: null }),
        ]),
      );
    const assistant = await (
      await page.request.get('http://localhost:3001/api/settings/assistant')
    ).json();
    expect(assistant.publishedVersion).toBe(beforeAssistant.publishedVersion);
    expect(assistant.publishedProfile).toEqual(beforeAssistant.publishedProfile);
    expect(JSON.stringify(assistant.draft?.companyConfiguration ?? {})).not.toContain('R$ 150');

    const state = await (await page.request.get(endpoint)).json();
    // O tenant compartilhado já tem assistente salvo: o estudo do site não pode
    // trocar a política de preço do dono nem transformar preço do site em preço
    // fixo. Entrada nova (vinda do site) continua sem valor até o dono aprovar.
    expect(state.configuration.pricingPolicy).toBe(beforeConfigurator.configuration.pricingPolicy);
    const ownerPrices = new Map(
      (
        beforeConfigurator.configuration.proposedCatalogEntries as Array<{
          name: string;
          priceCents: number | null;
        }>
      ).map((item) => [item.name, item.priceCents]),
    );
    for (const item of state.configuration.proposedCatalogEntries as Array<{
      name: string;
      priceCents: number | null;
    }>) {
      expect(item.priceCents).toBe(ownerPrices.get(item.name) ?? null);
    }
    expect(state.site.host).toBe('127.0.0.1');
    expect(state.site.pagesRead).toBeGreaterThan(1);

    await page.screenshot({
      path: 'test-results/estudar-site-desktop.png',
      fullPage: true,
      animations: 'disabled',
    });
  });

  test('recusa endereço que não é http(s) com mensagem clara no Meu Assistente', async ({
    page,
  }) => {
    await signIn(page);
    const chat = await openConfigurator(page);
    await chat.getByLabel('Site da empresa', { exact: true }).fill('file:///etc/passwd');
    const refused = page.waitForResponse((response) => response.url() === endpoint + '/site');
    await chat.getByRole('button', { name: 'Estudar site', exact: true }).click();
    expect((await refused).status()).toBe(422);
    await expect(chat.getByRole('alert')).toContainText('http ou https');
  });

  test('no celular o campo e as marcas caem na largura da tela', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    // No celular o Meu Assistente fica na própria barra inferior; "Mais" só
    // reúne Perfil, notificações, tour e sair.
    await page.getByRole('link', { name: 'Assistente', exact: true }).click();
    const chat = page.getByRole('region', { name: 'Configuradora do assistente' });
    await expect(chat.getByLabel('Mensagem para a configuradora')).toBeVisible();
    await expect(chat.getByLabel('Site da empresa', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false,
    );
    await page.screenshot({
      path: 'test-results/estudar-site-mobile.png',
      fullPage: true,
      animations: 'disabled',
    });
  });
});
