import fs from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Smoke do site público (D17). Serve `landing/` como o Cloudflare Pages serve,
 * sem build, e prova: metadados atuais, CTAs reais, FAQ por teclado, 320/390/1280/1440
 * sem overflow horizontal, nenhum erro de console e nenhuma animação com reduced motion.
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

test('metadados, favicon e conteúdo do site estão atuais', async ({ page }) => {
  const { errors, failures } = await open(page);

  await expect(page).toHaveTitle('Pulso | Atendimento inteligente');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');

  const head = await page.evaluate(() => {
    const meta = (selector: string) =>
      document.querySelector(selector)?.getAttribute('content') ?? '';
    return {
      description: meta('meta[name="description"]'),
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? '',
      ogTitle: meta('meta[property="og:title"]'),
      ogDescription: meta('meta[property="og:description"]'),
      ogImage: meta('meta[property="og:image"]'),
      ogImageAlt: meta('meta[property="og:image:alt"]'),
      ogUrl: meta('meta[property="og:url"]'),
      twitter: meta('meta[name="twitter:card"]'),
      twitterImage: meta('meta[name="twitter:image"]'),
      favicon: document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '',
    };
  });

  expect(head.description.length).toBeGreaterThan(40);
  expect(head.canonical).toBe('https://pulso-ewb.pages.dev/');
  expect(head.ogUrl).toBe(head.canonical);
  expect(head.ogTitle).toBe('Pulso | Atendimento inteligente');
  expect(head.ogDescription.length).toBeGreaterThan(40);
  expect(head.ogImage).toBe('https://pulso-ewb.pages.dev/assets/pulso-share-whatsapp-20260916.jpg');
  expect(head.ogImageAlt.length).toBeGreaterThan(10);
  expect(head.twitter).toBe('summary_large_image');
  expect(head.twitterImage).toBe(head.ogImage);
  expect(head.favicon).toBe('assets/pulso-mark.svg');

  const favicon = await page.request.get(`${site}/${head.favicon}`);
  expect(favicon.status()).toBe(200);
  const share = await page.request.get(`${site}/assets/pulso-share-whatsapp-20260916.jpg`);
  expect(share.status()).toBe(200);

  const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  expect(text).not.toMatch(/R\$/);
  expect(text).not.toMatch(/Playbook/);
  expect(text).not.toMatch(/\b7 dias grátis\b/);
  expect(text).toContain('Testar grátis');

  const sections = [
    'topo',
    'produto',
    'como-funciona',
    'na-pratica',
    'seguranca',
    'funil',
    'integracoes',
    'duvidas',
    'final',
  ];
  for (const id of sections) {
    await expect(page.locator(`#${id}`)).toHaveCount(1);
  }

  expect(failures, 'nenhum asset quebrado').toEqual([]);
  expect(errors, 'nenhum erro de console').toEqual([]);
});

test('o hero aponta para o cadastro real e o painel', async ({ page }) => {
  await open(page);

  await expect(page.locator('.hero-copy a.cta')).toHaveAttribute(
    'href',
    'https://pulsoadm.dashblock.fun/cadastro',
  );
  await expect(page.locator('.nav .nav-cta a.btn-line')).toHaveAttribute(
    'href',
    'https://pulsoadm.dashblock.fun/',
  );
  await expect(page.locator('.nav .nav-cta a.cta')).toHaveAttribute(
    'href',
    'https://pulsoadm.dashblock.fun/cadastro',
  );
  await expect(page.locator('#final a.cta')).toHaveAttribute(
    'href',
    'https://pulsoadm.dashblock.fun/cadastro',
  );
});

for (const width of WIDTHS) {
  test(`site em ${width}px sem overflow horizontal e sem erro de console`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 1000 ? 820 : 1000 });
    const { errors, failures } = await open(page);

    await expect(page.locator('#hero-title')).toBeVisible();
    await expect(page.locator('#duvidas-title')).toBeVisible();
    await expectNoHorizontalOverflow(page, `site ${width}px`);

    await page.locator('#duvidas').scrollIntoViewIfNeeded();
    await page.locator('#final').scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page, `site ${width}px após rolar`);

    if (width < 880) {
      await page.locator('#burger').click();
      await expect(page.locator('#nav-links')).toBeVisible();
      await expectNoHorizontalOverflow(page, `menu aberto em ${width}px`);
      await page.keyboard.press('Escape');
      await expect(page.locator('#nav-links')).toBeHidden();
    }

    expect(failures, `${width}px: nenhum asset quebrado`).toEqual([]);
    expect(errors, `${width}px: nenhum erro de console`).toEqual([]);
  });
}

test('FAQ abre e fecha pelo teclado', async ({ page }) => {
  await open(page);

  const first = page.locator('#faq-button-1');
  const firstPanel = page.locator('#faq-panel-1');
  const second = page.locator('#faq-button-2');
  const secondPanel = page.locator('#faq-panel-2');

  await expect(firstPanel).toBeHidden();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  await expect(firstPanel).toBeVisible();
  await expect(firstPanel).toContainText('O cliente continua falando com sua empresa');

  await page.keyboard.press('ArrowDown');
  await expect(second).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await expect(secondPanel).toBeVisible();
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await expect(firstPanel).toBeHidden();

  await page.keyboard.press('Escape');
  await expect(second).toHaveAttribute('aria-expanded', 'false');
  await expect(secondPanel).toBeHidden();
});

test('com reduced motion nada fica animando', async ({ browser }) => {
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 1000 },
  });
  const page = await context.newPage();
  const { errors } = await open(page);

  await expect(page.locator('#hero-title')).toBeVisible();
  await page.waitForTimeout(600);

  const running = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((animation) => animation.playState === 'running')
      .map((animation) => {
        const target = (
          animation as Animation & { animationName?: string; effect?: KeyframeEffect | null }
        ).effect?.target;
        return `${(animation as Animation & { animationName?: string }).animationName ?? 'transition'}:${
          target instanceof Element ? target.className || target.tagName : 'unknown'
        }`;
      }),
  );
  expect(running, 'nenhuma animação em execução').toEqual([]);

  const blobAnimation = await page.evaluate(() => {
    const blob = document.querySelector('.hero-bg .b1');
    return blob ? getComputedStyle(blob).animationName : 'missing';
  });
  expect(blobAnimation).toBe('none');

  const rotatingWord = () => page.locator('.rot .on').innerText();
  const first = await rotatingWord();
  await page.waitForTimeout(3000);
  expect(await rotatingWord()).toBe(first);

  expect(errors, 'nenhum erro de console').toEqual([]);
  await context.close();
});
