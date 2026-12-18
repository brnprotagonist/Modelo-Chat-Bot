import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Smoke do site público. O site é o `site.html` do Claude Design de 10/12 (docs/design/claude-design-20261210),
 * sem build, e prova: igualdade com o design (fora links reais, fontes locais e metadados), CTAs reais,
 * 320/390/1280/1440 sem overflow horizontal, nenhum erro de console e nenhuma requisição externa.
 */

const LANDING = fileURLToPath(new URL('../landing', import.meta.url));
const WIDTHS = [320, 390, 1280, 1440] as const;
const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

let server: Server;
let site = '';

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const requested = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/');
    const file = path.resolve(
      LANDING,
      `.${requested.endsWith('/') ? `${requested}index.html` : requested}`,
    );
    if (!file.startsWith(LANDING) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }
    response.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

type Loaded = { errors: string[]; failures: string[] };

async function open(page: Page, url = '/'): Promise<Loaded> {
  const errors: string[] = [];
  const failures: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`${site}${url}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { errors, failures };
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const sizes = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(sizes.document, `${label}: rolagem horizontal no documento`).toBeLessThanOrEqual(
    sizes.viewport + 1,
  );
  expect(sizes.body, `${label}: rolagem horizontal no corpo`).toBeLessThanOrEqual(
    sizes.viewport + 1,
  );
}

const DESIGN = fileURLToPath(new URL('../docs/design/claude-design-20261210', import.meta.url));
const PANEL = 'https://pulsozap.online/painel/';
const PRIVACY = 'https://pulsozap.online/privacidade/';

test('o site é o site.html do Claude Design, só com links reais e fontes locais', () => {
  const design = fs.readFileSync(path.join(DESIGN, 'site.html'), 'utf8');
  const site = fs.readFileSync(path.join(LANDING, 'index.html'), 'utf8');
  const strip = (html: string) => html.replace(/<head>[\s\S]*?<style>/, '<head><style>');
  const expected = strip(design)
    .replaceAll('href="entrar.html#criar"', `href="${PANEL}cadastro"`)
    .replaceAll('href="entrar.html"', `href="${PANEL}"`)
    .replace('<a href="index.html">Ver o painel</a>', `<a href="${PANEL}">Ver o painel</a>`)
    .replace(
      '<a href="#" data-soon>Política de privacidade</a>',
      `<a href="${PRIVACY}">Política de privacidade</a>`,
    )
    // O script inline do design virou site.js externo: a CSP do servidor
    // estático bloqueia script inline (ver static-server.test.ts).
    .replace(/<script>[\s\S]*?<\/script>/, '<script src="site.js" defer></script>');
  expect(strip(site)).toBe(expected);
  const designScript = design.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  expect(fs.readFileSync(path.join(LANDING, 'site.js'), 'utf8').trim()).toBe(designScript.trim());
  expect(fs.readFileSync(path.join(LANDING, 'pulso.css'), 'utf8')).toBe(
    fs.readFileSync(path.join(DESIGN, 'pulso.css'), 'utf8'),
  );
});

test('metadados, CTAs reais e nenhuma requisição externa', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(site) && !request.url().startsWith('data:'))
      external.push(request.url());
  });
  const { errors, failures } = await open(page);

  await expect(page).toHaveTitle('Pulso · Seu WhatsApp atendendo e vendendo com IA');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://pulsozap.online/',
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    'https://pulsozap.online/assets/pulso-share-whatsapp-20260916.jpg',
  );
  await expect(page.locator('h1')).toContainText('24 horas por dia');

  const hrefs = await page
    .locator('a[href]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  expect(hrefs.filter((href) => /entrar\.html|index\.html/.test(href))).toEqual([]);
  expect(hrefs.filter((href) => href === `${PANEL}cadastro`)).toHaveLength(7);
  expect(hrefs).toContain(PANEL);
  expect(hrefs).toContain(PRIVACY);

  expect(await page.evaluate(() => document.fonts.check('600 16px "Plus Jakarta Sans"'))).toBe(
    true,
  );
  expect(external).toEqual([]);
  expect(failures).toEqual([]);
  expect(errors).toEqual([]);
});

for (const width of WIDTHS) {
  test(`${width}px sem rolagem horizontal`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { errors } = await open(page);
    await expectNoHorizontalOverflow(page, `${width}px`);
    // Quem já tem conta entra pelo topo em qualquer largura, sem passar pelo Testar grátis.
    const login = page.locator('.nav-cta').getByRole('link', { name: 'Entrar', exact: true });
    await expect(login).toBeVisible();
    await expect(login).toHaveAttribute('href', PANEL);
    await expect(
      page.locator('.nav-cta').getByRole('link', { name: 'Testar grátis', exact: true }),
    ).toBeVisible();
    const burger = await page.locator('#burger').boundingBox();
    if (burger)
      expect(burger.x + burger.width, `${width}px: menu fora da tela`).toBeLessThanOrEqual(width);
    for (const id of ['recursos', 'como-funciona', 'integracoes', 'preco', 'duvidas']) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page, `${width}px #${id}`);
    }
    expect(errors).toEqual([]);
  });
}
