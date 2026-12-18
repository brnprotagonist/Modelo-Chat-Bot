import { expect, test, type Page } from '@playwright/test';

/**
 * Prova de larguras (issue #392): percorre cada tela do painel em 320, 390,
 * 1280, 1440 e 1920 px, com e sem dados, e falha se houver rolagem horizontal,
 * elemento cortado fora da tela ou sobreposição inesperada.
 */
test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const WIDTHS = [320, 390, 1280, 1440, 1920] as const;
const EVIDENCE = 'docs/engineering/evidence/larguras';
const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3001';
const AUTH_URL = 'http://localhost:4010';
const SEED = {
  email: 'daniel-e2e@example.test',
  password: 'segredo-teste',
  name: 'Daniel Prado',
};
const STAMP = Date.now();
const FRESH = {
  email: `larguras-${STAMP}@example.test`,
  password: 'segredo-larguras-1A',
  name: 'Dona Larguras',
  company: 'Empresa Larguras',
};

const PROFILE_TABS = [
  'dados',
  'whatsapp',
  'integracoes',
  'produtos',
  'assistente',
  'pagamento',
  'equipe',
  'privacidade',
  'assinatura',
] as const;

type Surface = {
  name: string;
  path: string;
  kind?: 'painel' | 'acesso';
  prepare?: (page: Page, hasData: boolean) => Promise<void>;
};

const PANEL: Surface[] = [
  { name: 'hoje', path: '/#hoje' },
  { name: 'conversas', path: '/#conversas' },
  { name: 'crm', path: '/#crm' },
  { name: 'meu-assistente', path: '/#assistente' },
  ...PROFILE_TABS.map((tab) => ({ name: `perfil-${tab}`, path: `/#perfil/${tab}` })),
  { name: 'minha-conta', path: '/#minha-conta' },
  {
    name: 'primeiros-passos',
    path: '/#hoje',
    async prepare(page, hasData) {
      const list = page.locator('[data-testid^="first-steps"]:visible');
      if (!hasData) {
        await expect(list.first()).toBeVisible();
        return;
      }
      // Empresa fora do cadastro público não tem a lista (CONTEXT.md, Primeiros passos).
      await expect(page.locator('[data-testid^="first-steps"]')).toHaveCount(0);
    },
  },
];

async function waitReady(page: Page) {
  await page.waitForFunction(
    () =>
      !document.querySelector('[aria-busy="true"]') &&
      !document.querySelector('.ui-skeleton, .profile-skeleton, .today-queue-skeleton'),
    undefined,
    { timeout: 30_000 },
  );
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function signUp(page: Page, companyName: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.getByLabel('Seu nome').fill(FRESH.name);
  await page.getByLabel('E-mail').fill(FRESH.email);
  await page.getByLabel('Senha', { exact: true }).fill(FRESH.password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  const response = await page.request.get(
    `${AUTH_URL}/__e2e/email-otp?email=${encodeURIComponent(FRESH.email)}`,
  );
  const body = (await response.json()) as { code: string | null };
  if (!body.code) throw new Error(`código de cadastro ausente para ${FRESH.email}`);
  await page.getByLabel('Código').fill(body.code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
}

async function expectNoHorizontalScroll(page: Page, label: string) {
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

async function expectNothingClipped(page: Page, label: string) {
  const boxes = await page.evaluate(() => {
    const selectors = [
      'header.app-header',
      'aside.app-sidebar',
      'nav.app-nav',
      'nav.mobile-navigation',
      'main.app-main',
      '.ui-page',
      '.today-page',
    ];
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden'
      );
    };
    const describe = (element: Element) => {
      const className =
        typeof element.className === 'string'
          ? element.className.trim().split(/\s+/).slice(0, 2).join('.')
          : '';
      return `${element.tagName.toLowerCase()}${className ? `.${className}` : ''}`;
    };
    return selectors
      .flatMap((selector) => Array.from(document.querySelectorAll(selector)))
      .filter(visible)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          label: describe(element),
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        };
      });
  });
  const viewport = page.viewportSize()!.width;
  for (const box of boxes) {
    expect(box.left, `${label}: ${box.label} começa fora da tela`).toBeGreaterThanOrEqual(-1);
    expect(box.right, `${label}: ${box.label} termina fora da tela`).toBeLessThanOrEqual(
      viewport + 1,
    );
  }
}

async function expectNoUnexpectedOverlap(page: Page, label: string) {
  const overlaps = await page.evaluate(() => {
    const selectors = [
      '[role="tab"]',
      '.ui-page-actions button',
      '.ui-page-actions a',
      '.ui-button[data-variant="primary"]',
      '[data-testid="today-metric"]',
      '[data-testid="today-queue-item"]',
    ].join(',');
    const describe = (element: Element) => {
      const text = (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const className =
        typeof element.className === 'string'
          ? element.className.trim().split(/\s+/).slice(0, 2).join('.')
          : '';
      return `${element.tagName.toLowerCase()}${className ? `.${className}` : ''}${text ? ` "${text}"` : ''}`;
    };
    const nodes = Array.from(document.querySelectorAll(selectors)).filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        style.opacity !== '0'
      );
    });
    const found: string[] = [];
    for (let first = 0; first < nodes.length; first += 1) {
      for (let second = first + 1; second < nodes.length; second += 1) {
        const a = nodes[first]!;
        const b = nodes[second]!;
        if (a.contains(b) || b.contains(a)) continue;
        const one = a.getBoundingClientRect();
        const two = b.getBoundingClientRect();
        const width = Math.min(one.right, two.right) - Math.max(one.left, two.left);
        const height = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top);
        if (width > 1 && height > 1) found.push(`${describe(a)} × ${describe(b)}`);
      }
    }
    return found;
  });
  expect(overlaps, `${label}: elementos sobrepostos`).toEqual([]);
}

async function expectLandmarks(page: Page, kind: 'painel' | 'acesso', label: string) {
  if (kind === 'acesso') {
    await expect(page.getByRole('heading').first(), `${label}: título ausente`).toBeVisible();
    return;
  }
  await expect(page.locator('header.app-header'), `${label}: cabeçalho ausente`).toBeVisible();
  await expect(page.locator('main'), `${label}: área principal ausente`).toBeVisible();
}

// Prints rollados no Git: uma por tela e largura com dados, mais o estado vazio
// em 390 e 1440 px. A prova (rolagem, corte e sobreposição) roda nas 5 larguras.
const EMPTY_PRINT_WIDTHS = [390, 1440];

function keepsPrint(width: number, hasData: boolean, alwaysPrint: boolean) {
  return alwaysPrint || hasData || EMPTY_PRINT_WIDTHS.includes(width);
}

type Target = { name: string; kind?: 'painel' | 'acesso' };

async function capture(
  page: Page,
  target: Target,
  width: number,
  hasData: boolean,
  alwaysPrint = false,
) {
  const { name } = target;
  const kind = target.kind ?? 'painel';
  const label = `${name} ${width}px ${hasData ? 'com dados' : 'sem dados'}`;
  await expectLandmarks(page, kind, label);
  await expectNoHorizontalScroll(page, label);
  await expectNothingClipped(page, label);
  await expectNoUnexpectedOverlap(page, label);
  if (keepsPrint(width, hasData, alwaysPrint)) {
    await page.screenshot({
      path: `${EVIDENCE}/${name}-${width}-${hasData ? 'com' : 'sem'}-dados.png`,
      fullPage: true,
      animations: 'disabled',
    });
  }
  return label;
}

let inviteUrl = '';

test.beforeAll(async ({ browser }) => {
  const fresh = await browser.newContext();
  const freshPage = await fresh.newPage();
  await signUp(freshPage, FRESH.company);
  await fresh.close();

  const invite = await browser.newContext();
  const invitePage = await invite.newPage();
  const invitee = `larguras-convite-${STAMP}@example.test`;
  await signIn(invitePage, SEED.email, SEED.password);
  await invitePage
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link', { name: 'Perfil da empresa', exact: true })
    .click();
  await invitePage.getByRole('tab', { name: 'Equipe', exact: true }).click();
  const form = invitePage.locator('form.team-invite-form');
  await form.getByLabel('E-mail do integrante').fill(invitee);
  await form.getByRole('button', { name: 'Gerar convite', exact: true }).click();
  await expect(invitePage.locator('.pending-invite').filter({ hasText: invitee })).toBeVisible();
  const response = await invite.request.get(`${API_URL}/__e2e/invites`);
  const invitations = (await response.json()) as Array<{ to: string; url: string }>;
  inviteUrl = invitations.find((item) => item.to === invitee)?.url ?? '';
  expect(inviteUrl, 'convite gerado para a tela de convite').not.toBe('');
  await invite.close();
});

test.describe('painel com dados', () => {
  for (const width of WIDTHS) {
    test(`todas as telas em ${width}px`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: width < 1000 ? 820 : 1000 });
      await signIn(page, SEED.email, SEED.password);
      for (const surface of PANEL) {
        await test.step(surface.name, async () => {
          await page.goto(surface.path);
          await waitReady(page);
          if (surface.prepare) await surface.prepare(page, true);
          await capture(page, surface, width, true);
        });
      }
    });
  }
});

test.describe('painel sem dados (empresa nova)', () => {
  for (const width of WIDTHS) {
    test(`todas as telas em ${width}px`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: width < 1000 ? 820 : 1000 });
      await signIn(page, FRESH.email, FRESH.password);
      for (const surface of PANEL) {
        await test.step(surface.name, async () => {
          await page.goto(surface.path);
          await waitReady(page);
          if (surface.prepare) await surface.prepare(page, false);
          await capture(page, surface, width, false);
        });
      }
    });
  }
});

test.describe('telas de acesso', () => {
  for (const width of WIDTHS) {
    test(`entrada, cadastro, código, redefinir e convite em ${width}px`, async ({
      page,
      browser,
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: width < 1000 ? 820 : 1000 });

      await page.goto('/');
      await expect(
        page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
      ).toBeVisible();
      await capture(page, { name: 'acesso-login', kind: 'acesso' }, width, false, true);

      await page.getByRole('button', { name: 'Esqueci a senha', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Redefinir senha', exact: true }),
      ).toBeVisible();
      await capture(page, { name: 'acesso-redefinir', kind: 'acesso' }, width, false, true);

      await page.goto('/');
      await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Crie sua conta', exact: true }),
      ).toBeVisible();
      await capture(page, { name: 'acesso-cadastro', kind: 'acesso' }, width, false, true);

      await page.getByLabel('Seu nome').fill(FRESH.name);
      await page.getByLabel('E-mail').fill(`codigo-${width}-${STAMP}@example.test`);
      await page.getByLabel('Senha', { exact: true }).fill(FRESH.password);
      await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
      ).toBeVisible();
      await capture(page, { name: 'acesso-codigo', kind: 'acesso' }, width, false, true);

      const invite = await browser.newContext();
      const invitePage = await invite.newPage();
      await invitePage.setViewportSize({ width, height: width < 1000 ? 820 : 1000 });
      await invitePage.goto(inviteUrl);
      await expect(invitePage.getByRole('heading', { name: /^Você foi convidado/ })).toBeVisible();
      await capture(invitePage, { name: 'acesso-convite', kind: 'acesso' }, width, false, true);
      await invite.close();
    });
  }
});

test('matriz completa', () => {
  const panel = PANEL.length * WIDTHS.length * 2;
  const access = 5 * WIDTHS.length;
  const prints = PANEL.length * WIDTHS.length + PANEL.length * EMPTY_PRINT_WIDTHS.length + access;
  console.log(
    `larguras: ${panel} telas do painel + ${access} de acesso = ${panel + access} provas; ${prints} prints`,
  );
  expect(panel).toBe(150);
  expect(access).toBe(25);
  expect(prints).toBe(130);
});
