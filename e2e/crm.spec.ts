import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { createDatabase } from '@pulso/database';
test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');

const stages = [
  'Novo',
  'Em atendimento',
  'Aguardando orçamento',
  'Orçamento enviado',
  'Aguardando pagamento',
  'Comprovante enviado',
  'Comprou',
  'Sem interesse',
];

test('CRM persists contacts through the real API on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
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
  await page.getByRole('button', { name: /^＋ Novo contato$/ }).click();
  await page
    .getByRole('region', { name: 'Contatos', exact: true })
    .getByLabel('Nome', { exact: true })
    .fill('Cliente CRM');
  await page.getByLabel('Telefone', { exact: true }).fill('5511999998831');
  await page.getByRole('button', { name: 'Criar contato', exact: true }).click();
  await page.getByRole('button', { name: /^Cliente CRM/ }).click();
  await page.getByLabel('Nome do contato').fill('Cliente CRM atualizado');
  await expect(page.getByLabel('Nome do contato')).toHaveValue('Cliente CRM atualizado');
  await page.getByRole('checkbox', { name: 'Prioritário CRM', exact: true }).check();
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Cliente CRM atualizado/ })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await page.getByLabel('Buscar contatos').fill('+55 (11) 99999-8831');
  await expect(page.getByRole('button', { name: /^Cliente CRM atualizado/ })).toBeVisible();
  await page.getByLabel('Buscar contatos').fill('Prioritário CRM');
  await page.getByRole('button', { name: /^Cliente CRM atualizado/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Prioritário CRM', exact: true })).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('O quadro mostra o contato na Etapa que a IA definiu, sem ação manual de Etapa', async ({
  page,
}) => {
  const tenant = '60606060-6060-4060-8060-606060606061';
  const contact = '60606060-6060-4060-8060-606060606071';
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const database = createDatabase(process.env.TEST_DATABASE_URL!);
  const before = (
    await pool.query<{ stage: string }>('SELECT stage FROM contacts WHERE id=$1', [contact])
  ).rows[0]!.stage;
  try {
    await page.goto('/');
    await page.getByLabel('E-mail').fill('other@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('link', { name: 'CRM', exact: true }).click();
    for (const stage of stages)
      await expect(page.getByRole('region', { name: 'Etapa ' + stage, exact: true })).toBeVisible();

    await database.moveContactStageForAI(tenant, contact, 'Aguardando orçamento');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const card = page
      .getByRole('region', { name: 'Etapa Aguardando orçamento', exact: true })
      .locator(`[data-card-id="${contact}"]`);
    await expect(card).toBeVisible();

    // O quadro não tem Oportunidade, Ganho, Perdido, funil próprio nem arrastar.
    await expect(page.getByRole('button', { name: /^Mover cartão/ })).toHaveCount(0);
    await expect(page.getByText('Gerenciar cartão')).toHaveCount(0);
    await expect(page.getByText(/^(Ganho|Perdido)$/)).toHaveCount(0);
    await expect(page.getByText(/oportunidade/i)).toHaveCount(0);
    await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
    await expect(page.getByText('Funis e etapas')).toHaveCount(0);
    await expect(page.getByText('Criar cartões de teste')).toHaveCount(0);
  } finally {
    await pool.query('UPDATE contacts SET stage=$2 WHERE id=$1', [contact, before]);
    await database.close();
    await pool.end();
  }
});

test('O cartão diz de que item é o orçamento', async ({ page }) => {
  const contact = '60606060-6060-4060-8060-606060606071';
  await page.route('**/api/crm/board*', async (route) => {
    const response = await route.fetch();
    const board = await response.json();
    for (const column of board.columns ?? []) {
      for (const item of column.items) {
        if (item.contactId !== contact) continue;
        item.lastQuoteCents = 15000;
        item.lastQuoteItem = 'Ração Maximum';
      }
    }
    await route.fulfill({ response, json: board });
  });
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.locator(`[data-card-id="${contact}"] .crm-card-value`)).toHaveText(
    /^Orçamento de Ração Maximum: R\$\s150,00$/,
  );
});

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openCrm(page: Page) {
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
  await expect(page.locator('.crm .crm-col').first()).toBeVisible({ timeout: 15_000 });
}

function overflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

/** A coluna é faixa de fundo: sem borda, sem sombra e sem branco de cartão. */
async function expectFlatColumn(page: Page) {
  const style = await page
    .locator('.crm .crm-col')
    .first()
    .evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        border: computed.borderTopWidth,
        shadow: computed.boxShadow,
        background: computed.backgroundColor,
      };
    });
  expect(style.border).toBe('0px');
  expect(style.shadow).toBe('none');
  expect(style.background).not.toBe('rgb(255, 255, 255)');
  const nested = await page.evaluate(
    () =>
      Array.from(document.querySelectorAll('.crm-card')).filter(
        (card) => card.parentElement?.closest('.crm-card, .crm-panel, .crm-receipts') != null,
      ).length,
  );
  expect(nested).toBe(0);
}

test('o funil fica numa linha, rola só para o lado e não corta Etapa em 1440 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await signIn(page);
  await openCrm(page);
  expect(await overflow(page)).toBe(false);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect.poll(() => page.locator('.crm .crm-col').count()).toBeGreaterThan(0);

  const pageBox = await page.locator('.crm .ui-page').boundingBox();
  const mainBox = await page.locator('.app-main-inner').boundingBox();
  expect(pageBox).not.toBeNull();
  expect(mainBox).not.toBeNull();
  expect(pageBox!.width).toBeGreaterThan(mainBox!.width - 60);

  await expectFlatColumn(page);
  expect(await overflow(page)).toBe(false);

  const board = page.getByRole('region', { name: 'Quadro de contatos por Etapa', exact: true });
  const boardBox = (await board.boundingBox())!;

  // Uma única linha na ordem do funil: todas as colunas começam no mesmo topo.
  const tops = await board
    .locator('.crm-col')
    .evaluateAll((columns) => columns.map((column) => column.getBoundingClientRect().top));
  expect(tops).toHaveLength(8);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);

  // O quadro rola na horizontal e nunca na vertical.
  const metrics = await board.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    snap: getComputedStyle(element).scrollSnapType,
  }));
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1);
  expect(metrics.snap).toContain('x');
  expect(await overflow(page)).toBe(false);

  // Como no design, o quadro rola direto, sem setas nem sombra de borda.
  await expect(page.getByRole('button', { name: 'Ver próximas Etapas', exact: true })).toHaveCount(
    0,
  );

  // Teclado: com o quadro em foco, ArrowRight rola para o lado.
  await board.focus();
  const beforeKey = await board.evaluate((element) => element.scrollLeft);
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => board.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(beforeKey);

  // No fim da linha a última Etapa aparece inteira.
  await board.evaluate((element) => {
    element.style.scrollBehavior = 'auto';
    element.scrollLeft = element.scrollWidth;
    element.style.scrollBehavior = '';
  });
  const lastStage = page.getByRole('region', { name: 'Etapa ' + stages.at(-1)!, exact: true });
  await expect
    .poll(async () => {
      const box = await lastStage.boundingBox();
      return box ? Math.round(box.x + box.width) : Number.POSITIVE_INFINITY;
    })
    .toBeLessThanOrEqual(boardBox.x + boardBox.width + 1);
  const last = (await lastStage.boundingBox())!;
  expect(last.x).toBeGreaterThanOrEqual(boardBox.x - 1);

  // Com menos movimento pedido, a animação de rolagem desliga.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await board.evaluate((element) => getComputedStyle(element).scrollBehavior)).toBe('auto');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // A captura mostra o começo do funil: da primeira Etapa em diante.
  await board.evaluate((element) => {
    element.style.scrollBehavior = 'auto';
    element.scrollLeft = 0;
    element.style.scrollBehavior = '';
    element.blur();
  });
  await expect.poll(() => board.evaluate((element) => element.scrollLeft)).toBe(0);
  await page.screenshot({ path: 'docs/engineering/evidence/crm-1440.png', fullPage: true });
});

test('o card do cliente abre em pop-up e salva o nome do contato', async ({ page }) => {
  const contact = '60606060-6060-4060-8060-606060606071';
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const before = (
    await pool.query<{ display_name: string; display_name_edited: boolean }>(
      'SELECT display_name, display_name_edited FROM contacts WHERE id=$1',
      [contact],
    )
  ).rows[0]!;
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/');
    await page.getByLabel('E-mail').fill('other@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('link', { name: 'CRM', exact: true }).click();
    const card = page.locator(`.crm [data-card-id="${contact}"]`);
    await expect(card).toBeVisible({ timeout: 15_000 });

    // Clicar no corpo do card abre o card do cliente, não só a conversa.
    await card.locator('.crm-card-interest').click();
    const popup = page.getByRole('dialog');
    await expect(popup).toContainText('Próximo passo');
    await expect(popup).toContainText('Etapa');
    await expect(popup).toContainText('Cliente quer reformar o sofá.');
    const disclosure = popup.locator('details.crm-contact-reason');
    await expect(disclosure).toHaveJSProperty('open', false);
    await expect(disclosure.getByText('Classificação E2E do card.')).toBeHidden();
    await disclosure.locator('summary').click();
    await expect(disclosure).toHaveJSProperty('open', true);
    await expect(disclosure.getByText('Classificação E2E do card.')).toBeVisible();
    const name = popup.getByLabel('Nome do contato');
    await expect(name).toHaveValue(before.display_name);
    await page.screenshot({
      path: 'docs/engineering/evidence/crm-card-1440.png',
      animations: 'disabled',
    });
    await name.fill('Cliente editado no card');
    const saved = page.waitForResponse(
      (r) => r.url().endsWith(`/api/crm/contacts/${contact}`) && r.request().method() === 'PUT',
    );
    await popup.getByRole('button', { name: 'Salvar contato', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(popup).toHaveCount(0);
    await expect(card).toContainText('Cliente editado no card');

    // O botão com o nome também abre o card, e Esc fecha sem salvar.
    await card
      .getByRole('button', { name: 'Abrir card de Cliente editado no card', exact: true })
      .click();
    await expect(
      page.getByRole('dialog', { name: 'Cliente editado no card', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await pool.query('UPDATE contacts SET display_name=$2, display_name_edited=$3 WHERE id=$1', [
      contact,
      before.display_name,
      before.display_name_edited,
    ]);
    await pool.end();
  }
});

test('no celular o funil mostra uma Etapa por vez, sem rolagem horizontal da página', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openCrm(page);

  // A coluna ocupa a largura do quadro: uma Etapa por tela, com as abas por cima.
  const board = page.getByRole('region', { name: 'Quadro de contatos por Etapa', exact: true });
  const boardBox = await board.boundingBox();
  const columnBox = await page.locator('.crm .crm-col[data-active]').boundingBox();
  expect(boardBox).not.toBeNull();
  expect(columnBox).not.toBeNull();
  expect(Math.abs(columnBox!.width - boardBox!.width)).toBeLessThan(20);

  const tabs = page.getByRole('navigation', { name: 'Etapas do funil', exact: true });
  await expect(tabs.getByRole('tab')).toHaveCount(8);

  await expectFlatColumn(page);
  expect(await overflow(page)).toBe(false);

  // O quadro não rola: só a Etapa ativa aparece, e a página não cresce para o lado.
  // A coluna entra com translateX (crm-col-in) e o scrollWidth inclui o
  // deslocamento da animação; o poll espera assentar sem afrouxar o limite.
  await expect
    .poll(async () => {
      const metrics = await board.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));
      return metrics.scrollWidth - metrics.clientWidth;
    })
    .toBeLessThanOrEqual(1);
  await expect(page.locator('.crm .crm-col:visible')).toHaveCount(1);

  await page.screenshot({ path: 'docs/engineering/evidence/crm-390.png', fullPage: true });

  // As abas trocam a Etapa visível, como no design.
  await tabs.getByRole('tab', { name: /^Comprou/ }).click();
  await expect(tabs.getByRole('tab', { name: /^Comprou/ })).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.crm .crm-col[data-active]')).toHaveAttribute(
    'aria-label',
    'Etapa Comprou',
  );
  expect(await page.locator('.crm .crm-col:visible').count()).toBe(1);
  expect(await overflow(page)).toBe(false);

  // 320 px: o cartão continua legível e o documento não cresce.
  await page.setViewportSize({ width: 320, height: 812 });
  await tabs.getByRole('tab', { name: /^Novo/ }).click();
  await expect(page.locator('.crm .crm-col[data-active] .crm-card').first()).toBeVisible();
  expect(await overflow(page)).toBe(false);
});

test('o funil mostra esqueleto, erro com Tentar de novo e vazio que ensina', async ({ page }) => {
  let fail = true;
  await page.route('**/api/crm/board**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (fail) return route.fulfill({ status: 500, json: {} });
    return route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByTestId('ui-skeleton').first()).toBeVisible();

  // Erro honesto com Tentar de novo; o quadro volta ao pedir de novo.
  await expect(page.getByTestId('ui-error-state')).toContainText(
    'Não foi possível carregar o funil',
  );
  fail = false;
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(page.locator('.crm .crm-col').first()).toBeVisible({ timeout: 15_000 });

  // Vazio que ensina: a busca sem resultado explica o que fazer.
  await page.getByLabel('Buscar no quadro').fill('busca-sem-resultado');
  await expect(page.getByTestId('ui-empty-state')).toContainText('Nenhum contato com essa busca');
  await page.getByRole('button', { name: 'Limpar busca', exact: true }).click();
  await expect(page.locator('.crm .crm-col').first()).toBeVisible({ timeout: 15_000 });
  await page.unrouteAll({ behavior: 'wait' });
});
