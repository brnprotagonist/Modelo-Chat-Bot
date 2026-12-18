import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires PostgreSQL and fake providers');
const endpoint = 'http://localhost:3001/api/settings/ai-usage';
const assistant = 'http://localhost:3001/api/settings/assistant';
const tenantId = '60606060-6060-4060-8060-606060606060';

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}
async function openUsage(page: Page) {
  await openProfile(page);
  await page.getByRole('tab', { name: 'Meu Assistente', exact: true }).click();
  const card = page.getByRole('region', { name: 'Consumo de IA', exact: true });
  await expect(card.getByRole('heading', { name: 'Consumo de IA', exact: true })).toBeVisible();
  const details = card.locator('details.ai-usage-details');
  await expect(details).toHaveCount(1);
  await expect(details).not.toHaveAttribute('open', /./);
  await expect(card.getByText('Ver consumo técnico', { exact: true })).toBeVisible();
  await expect(card.getByText('Tokens de entrada informados', { exact: true })).toBeHidden();
  return card;
}
async function openTechnical(card: Awaited<ReturnType<typeof openUsage>>) {
  await card.getByText('Ver consumo técnico', { exact: true }).click();
  await expect(card.getByText('Consultas registradas no mês', { exact: true })).toBeVisible();
}
async function setLimit(page: Page, monthlyCallLimit: number | null) {
  const current = await (await page.request.get(endpoint)).json();
  const response = await page.request.put(endpoint, {
    data: { monthlyCallLimit, revision: current.revision, expectedTenantId: current.tenantId },
  });
  expect(response.status(), await response.text()).toBe(200);
}

test('Owner pauses consultations, resumes explicitly and sees real recorded usage and the 80 percent warning', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page);
  await setLimit(page, null);
  try {
    const card = await openUsage(page);
    await openTechnical(card);
    await card.getByLabel('Sem limite mensal', { exact: true }).uncheck();
    await card.getByLabel('Limite mensal de consultas', { exact: true }).fill('0');
    await card.getByRole('button', { name: 'Salvar limite', exact: true }).click();
    await expect(card.getByRole('status')).toContainText('Limite salvo: 0 consultas');
    await expect(card).toContainText('Novas consultas de IA pausadas');
    const current = await (await page.request.get(assistant)).json();
    const saved = await page.request.put(assistant, {
      data: {
        assistantName: 'Lia Consumo',
        personality: 'FRIENDLY_CLOSE',
        objectiveText: 'Entender o pedido e encaminhar para atendimento.',
        instructionsText: 'Não prometa preço ou prazo sem confirmação.',
        revision: current.draft?.revision ?? 0,
      },
    });
    expect(saved.status()).toBe(200);
    const before = await (await page.request.get(endpoint)).json();
    await page.getByRole('link', { name: 'Meu Assistente', exact: true }).click();
    await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
    const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
    await simulator
      .getByRole('textbox', { name: 'Mensagem de teste', exact: true })
      .fill('Quero saber mais.');
    let response = page.waitForResponse(assistant + '/simulations');
    await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
    expect((await response).status()).toBe(429);
    await expect(simulator.getByRole('alert')).toContainText('limite mensal');
    await expect(
      simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true }),
    ).toHaveValue('Quero saber mais.');
    expect((await (await page.request.get(endpoint)).json()).usedCalls).toBe(before.usedCalls);

    const resume = await openUsage(page);
    await openTechnical(resume);
    await resume.getByLabel('Sem limite mensal', { exact: true }).check();
    await resume.getByRole('button', { name: 'Salvar limite', exact: true }).click();
    await expect(resume.getByRole('status')).toContainText('sem limite mensal');
    await page.getByRole('link', { name: 'Meu Assistente', exact: true }).click();
    await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
    await simulator
      .getByRole('textbox', { name: 'Mensagem de teste', exact: true })
      .fill('Consulta explícita após retomar.');
    response = page.waitForResponse(assistant + '/simulations');
    await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
    expect((await response).status()).toBe(200);
    await expect(simulator.getByRole('log')).toContainText('Oi! Para começarmos');
    let recorded = await (await page.request.get(endpoint)).json();
    expect(recorded.usedCalls).toBe(before.usedCalls + 1);
    // Explicit fake calls bring a fresh fixture to 4/5; no private or paid provider is used.
    while (recorded.usedCalls < 4) {
      const call = await page.request.post(assistant + '/simulations', {
        data: {
          revision: saved.ok()
            ? (await (await page.request.get(assistant)).json()).draft.revision
            : 0,
          messages: [{ role: 'user', content: 'Teste explícito de consumo.' }],
        },
      });
      expect(call.status()).toBe(200);
      recorded = await (await page.request.get(endpoint)).json();
    }
    await setLimit(page, Math.floor(recorded.usedCalls / 0.8));
    const updated = await openUsage(page);
    await openTechnical(updated);
    await expect(updated).toContainText('80% ou mais do limite mensal utilizado');
    await expect(updated).toContainText('Custo não informado');
    await expect(updated).toContainText('UTC');
    await expect(updated).toContainText('desde a ativação');
    await page.screenshot({
      path: 'docs/engineering/evidence/ai-usage/desktop.png',
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 375, height: 812 });
    const input = updated.getByLabel('Limite mensal de consultas', { exact: true });
    await input.focus();
    await page.keyboard.press('Tab');
    await expect(updated.getByRole('button', { name: 'Salvar limite', exact: true })).toBeFocused();
    for (const button of await updated.getByRole('button').all())
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false,
    );
    await page.screenshot({
      path: 'docs/engineering/evidence/ai-usage/mobile.png',
      fullPage: true,
      animations: 'disabled',
    });
  } finally {
    await setLimit(page, null);
  }
});

test('temporary read errors retain the last data with a warning; revoked access clears it', async ({
  page,
}) => {
  await signIn(page);
  const card = await openUsage(page);
  await openTechnical(card);
  const initial = await card.getByLabel('Limite mensal de consultas', { exact: true }).inputValue();
  await page.route(
    '**/api/settings/ai-usage',
    (route) => route.fulfill({ status: 503, json: {} }),
    { times: 1 },
  );
  await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('Últimos dados preservados');
  await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveValue(initial);
  await page.route(
    '**/api/settings/ai-usage',
    (route) => route.fulfill({ status: 403, json: {} }),
    { times: 1 },
  );
  await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('Acesso indisponível');
  await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveCount(0);
  await expect(card.getByText('Consultas registradas no mês', { exact: true })).toHaveCount(0);
});

test('stale edits require refresh and never silently overwrite a newer saved ceiling', async ({
  page,
}) => {
  await signIn(page);
  await setLimit(page, null);
  try {
    const card = await openUsage(page);
    await openTechnical(card);
    await card.getByLabel('Sem limite mensal', { exact: true }).uncheck();
    await card.getByLabel('Limite mensal de consultas', { exact: true }).fill('9');
    await setLimit(page, 23);
    await card.getByRole('button', { name: 'Salvar limite', exact: true }).click();
    await expect(card.getByRole('alert')).toContainText('Atualize os dados');
    await expect(card.getByRole('button', { name: 'Salvar limite', exact: true })).toBeDisabled();
    expect((await (await page.request.get(endpoint)).json()).monthlyCallLimit).toBe(23);
    await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
    await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveValue('23');
  } finally {
    await setLimit(page, null);
  }
});

test('member can inspect usage without receiving budget controls', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const previous = await pool.query(
    'SELECT role,is_active FROM memberships WHERE tenant_id=$1 AND auth_subject=$2',
    [tenantId, 'auth-e2e-team-member'],
  );
  await pool.query(
    "INSERT INTO memberships(tenant_id,auth_subject,role,is_active) VALUES ($1,'auth-e2e-team-member','MEMBER',true) ON CONFLICT(tenant_id,auth_subject) DO UPDATE SET role='MEMBER',is_active=true",
    [tenantId],
  );
  try {
    await signIn(page, 'e2e-team-member@example.test');
    const card = await openUsage(page);
    await openTechnical(card);
    await expect(card).toContainText('Somente o proprietário pode alterar o limite');
    await expect(card.getByRole('button', { name: 'Salvar limite', exact: true })).toHaveCount(0);
    await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveCount(0);
  } finally {
    if (previous.rowCount)
      await pool.query(
        'UPDATE memberships SET role=$3,is_active=$4 WHERE tenant_id=$1 AND auth_subject=$2',
        [tenantId, 'auth-e2e-team-member', previous.rows[0].role, previous.rows[0].is_active],
      );
    else
      await pool.query('DELETE FROM memberships WHERE tenant_id=$1 AND auth_subject=$2', [
        tenantId,
        'auth-e2e-team-member',
      ]);
    await pool.end();
  }
});

test('a delayed consumption response cannot populate a new company session', async ({ page }) => {
  await signIn(page);
  let release!: () => void;
  let captured!: () => void;
  let delivered!: () => void;
  let hold = true;
  const waiting = new Promise<void>((r) => {
    release = r;
  });
  const fetched = new Promise<void>((r) => {
    captured = r;
  });
  const completed = new Promise<void>((r) => {
    delivered = r;
  });
  await page.route('**/api/settings/ai-usage', async (route) => {
    if (!hold || route.request().method() !== 'GET') return route.continue();
    hold = false;
    const response = await route.fetch();
    captured();
    await waiting;
    await route.fulfill({ response });
    delivered();
  });
  try {
    await openProfile(page);
    await page.getByRole('tab', { name: 'Meu Assistente', exact: true }).click();
    await fetched;
    await page.context().clearCookies();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByLabel('E-mail', { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('E-mail', { exact: true }).fill('other@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();
    const card = await openUsage(page);
    await openTechnical(card);
    await card.getByLabel('Sem limite mensal', { exact: true }).uncheck();
    await card.getByLabel('Limite mensal de consultas', { exact: true }).fill('71');
    release();
    await completed;
    await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveValue('71');
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('an unavailable initial reading never invents zero consumption or an unlimited budget', async ({
  page,
}) => {
  await signIn(page);
  await page.route('**/api/settings/ai-usage', (route) => route.fulfill({ status: 503, json: {} }));
  await openProfile(page);
  await page.getByRole('tab', { name: 'Meu Assistente', exact: true }).click();
  const card = page.getByRole('region', { name: 'Consumo de IA', exact: true });
  await expect(card.getByRole('alert')).toContainText('Não foi possível atualizar');
  await expect(card.getByText('Consultas registradas no mês', { exact: true })).toHaveCount(0);
  await expect(card.getByLabel('Sem limite mensal', { exact: true })).toHaveCount(0);
});

test('an uncertain save requires a read before another write and reveals the acknowledged server value', async ({
  page,
}) => {
  await signIn(page);
  await setLimit(page, null);
  try {
    const card = await openUsage(page);
    await openTechnical(card);
    await card.getByLabel('Sem limite mensal', { exact: true }).uncheck();
    await card.getByLabel('Limite mensal de consultas', { exact: true }).fill('11');
    let writes = 0;
    await page.route('**/api/settings/ai-usage', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      writes++;
      const saved = await route.fetch();
      expect(saved.status()).toBe(200);
      await route.fulfill({ status: 503, json: {} });
    });
    await card.getByRole('button', { name: 'Salvar limite', exact: true }).click();
    await expect(card.getByRole('alert')).toContainText(
      'Não foi possível confirmar o limite salvo',
    );
    await expect(card.getByRole('button', { name: 'Salvar limite', exact: true })).toBeDisabled();
    expect(writes).toBe(1);
    await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
    await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveValue('11');
    await expect(card.getByRole('button', { name: 'Salvar limite', exact: true })).toBeEnabled();
    expect(writes).toBe(1);
    await page.unroute('**/api/settings/ai-usage');
  } finally {
    await setLimit(page, null);
  }
});

test('a login changed in another tab cannot replace consumption under the previous company header', async ({
  page,
}) => {
  await signIn(page);
  const original = await (await page.request.get('http://localhost:3001/api/me')).json();
  const card = await openUsage(page);
  // Keep the old /me response, reproducing a refresh that has not observed the new cookie yet.
  await page.route('**/api/me', (route) => route.fulfill({ status: 200, json: original }));
  await page.context().clearCookies();
  const otherTab = await page.context().newPage();
  try {
    await signIn(otherTab, 'other@example.test');
    const other = await (await otherTab.request.get(endpoint)).json();
    expect(other.tenantId).not.toBe(original.tenant.id);
    await page.bringToFront();
    await expect(page.locator('.app-header')).toContainText(original.tenant.name);
    await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
    await expect(card.getByRole('alert')).toContainText('A empresa ativa mudou');
    await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Consultas registradas no mês', { exact: true })).toHaveCount(0);
  } finally {
    await otherTab.close();
  }
});

for (const method of ['GET', 'PUT']) {
  test('a suspended company clears private metrics and controls on ' + method, async ({ page }) => {
    await signIn(page);
    const card = await openUsage(page);
    await page.route('**/api/settings/ai-usage', (route) => {
      if (route.request().method() !== method) return route.continue();
      return route.fulfill({ status: 423, json: { error: 'tenant_suspended' } });
    });
    if (method === 'GET') {
      await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
    } else {
      await openTechnical(card);
      await card.getByLabel('Sem limite mensal', { exact: true }).uncheck();
      await card.getByLabel('Limite mensal de consultas', { exact: true }).fill('15');
      await card.getByRole('button', { name: 'Salvar limite', exact: true }).click();
    }
    await expect(card.getByRole('alert')).toContainText('suspensa');
    await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Consultas registradas no mês', { exact: true })).toHaveCount(0);
  });
}
