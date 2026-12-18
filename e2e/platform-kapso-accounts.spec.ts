import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

type KapsoAccountStatus = 'available' | 'in_use' | 'disabled';

type MockAccount = {
  id: string;
  label: string;
  status: KapsoAccountStatus;
  apiKeyLast4: string;
  tenantId: string | null;
  tenantName: string | null;
  createdAt: string;
};

const seedAccounts: MockAccount[] = [
  {
    id: 'kapso-account-1',
    label: 'Conta Um',
    status: 'available',
    apiKeyLast4: '4321',
    tenantId: null,
    tenantName: null,
    createdAt: '2026-11-02T12:00:00.000Z',
  },
  {
    id: 'kapso-account-2',
    label: 'Conta Dois',
    status: 'in_use',
    apiKeyLast4: '9876',
    tenantId: '60606060-6060-4060-8060-606060606060',
    tenantName: 'Robinson & Robinson Tapeçaria',
    createdAt: '2026-11-03T12:00:00.000Z',
  },
  {
    id: 'kapso-account-3',
    label: 'Conta Reserva',
    status: 'available',
    apiKeyLast4: '5550',
    tenantId: null,
    tenantName: null,
    createdAt: '2026-11-04T12:00:00.000Z',
  },
  {
    id: 'kapso-account-4',
    label: 'Conta Antiga',
    status: 'disabled',
    apiKeyLast4: '1111',
    tenantId: null,
    tenantName: null,
    createdAt: '2026-11-05T12:00:00.000Z',
  },
];

/**
 * O fixture do Playwright não configura credenciais Kapso: as rotas da tela
 * são servidas aqui, mantendo os testes determinísticos.
 */
async function mockKapsoApi(page: Page) {
  const state = {
    accounts: structuredClone(seedAccounts),
    createRequests: [] as Array<{ label: string; apiKey: string }>,
    releaseRequests: [] as string[],
    failCreateWith: null as string | null,
  };

  await page.route('**/api/platform/kapso-accounts**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/api/platform/kapso-accounts' && method === 'GET') {
      await json(200, state.accounts);
      return;
    }

    if (path === '/api/platform/kapso-accounts' && method === 'POST') {
      const body = request.postDataJSON() as { label: string; apiKey: string };
      state.createRequests.push(body);
      if (state.failCreateWith) {
        await json(state.failCreateWith === 'kapso_key_invalid' ? 422 : 409, {
          error: state.failCreateWith,
        });
        return;
      }
      const account: MockAccount = {
        id: `kapso-account-${state.accounts.length + 1}`,
        label: body.label,
        status: 'available',
        apiKeyLast4: body.apiKey.slice(-4),
        tenantId: null,
        tenantName: null,
        createdAt: '2026-11-14T12:00:00.000Z',
      };
      state.accounts.push(account);
      await json(201, account);
      return;
    }

    const action = path.match(/^\/api\/platform\/kapso-accounts\/([^/]+)\/(disable|release)$/);
    if (action && method === 'POST') {
      const account = state.accounts.find((item) => item.id === action[1]);
      if (!account) {
        await json(404, { error: 'kapso_account_not_found' });
        return;
      }
      if (action[2] === 'disable') {
        if (account.status !== 'available') {
          await json(409, { error: 'kapso_account_in_use' });
          return;
        }
        account.status = 'disabled';
        await json(200, { status: 'disabled' });
        return;
      }
      state.releaseRequests.push(account.id);
      if (account.status !== 'in_use') {
        await json(409, { error: 'kapso_account_not_in_use' });
        return;
      }
      account.status = 'available';
      account.tenantId = null;
      account.tenantName = null;
      await json(200, { status: 'available' });
      return;
    }

    await route.continue();
  });

  return state;
}

async function signInPlatform(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
}

async function openKapsoPage(page: Page) {
  const desktop = page
    .getByRole('navigation', { name: 'Páginas', exact: true })
    .getByRole('link', { name: /^Contas Kapso/ })
    .first();
  if (await desktop.isVisible().catch(() => false)) {
    await desktop.click();
    return;
  }
  await page.locator('.pa-mobile-navigation a').filter({ hasText: 'Contas' }).first().click();
}

function accountRow(page: Page, label: string) {
  return page.locator('.pa-trow').filter({ hasText: label });
}

function reserveSummary(page: Page) {
  return page.locator('[aria-label="Resumo da reserva"]');
}

test('platform admin adds, disables and releases Kapso accounts without storing the key', async ({
  page,
}) => {
  const state = await mockKapsoApi(page);
  await signInPlatform(page);
  await openKapsoPage(page);

  await expect(page.getByRole('heading', { name: 'Contas Kapso', exact: true })).toBeVisible();
  await expect(reserveSummary(page)).toContainText('Reserva em dia');
  await expect(reserveSummary(page)).toContainText('1 em uso · 2 livres · 4 no total');

  await expect(accountRow(page, 'Conta Um')).toContainText('Disponível');
  await expect(accountRow(page, 'Conta Um')).toContainText('•••• 4321');
  await expect(accountRow(page, 'Conta Um')).toContainText('02/11/2026');
  await expect(accountRow(page, 'Conta Dois')).toContainText('Em uso');
  await expect(accountRow(page, 'Conta Dois')).toContainText('•••• 9876');
  await expect(accountRow(page, 'Conta Dois')).toContainText('Robinson & Robinson Tapeçaria');
  await expect(accountRow(page, 'Conta Antiga')).toContainText('Desativada');
  await expect(accountRow(page, 'Conta Antiga')).toContainText('•••• 1111');

  await page.getByRole('button', { name: 'Adicionar conta', exact: true }).click();
  const addDialog = page.getByRole('dialog', { name: 'Adicionar conta Kapso', exact: true });
  await expect(addDialog).toBeVisible();
  const keyInput = addDialog.getByLabel('Chave de API');
  await expect(keyInput).toHaveAttribute('type', 'password');
  await addDialog.getByLabel('Nome da conta').fill('Conta Quatro');
  await keyInput.fill('chave-nova-5555');
  await addDialog.getByRole('button', { name: 'Mostrar a chave', exact: true }).click();
  await expect(keyInput).toHaveAttribute('type', 'text');
  await addDialog.getByRole('button', { name: 'Esconder a chave', exact: true }).click();
  await expect(keyInput).toHaveAttribute('type', 'password');
  await addDialog.getByRole('button', { name: 'Cadastrar conta', exact: true }).click();

  await expect(addDialog).toContainText('Conta cadastrada');
  await expect(addDialog).toContainText('Conta Quatro entrou na reserva.');
  await expect(addDialog.locator('code')).toContainText('•••• 5555');
  await expect(addDialog).not.toContainText('chave-nova-5555');
  expect(state.createRequests).toEqual([{ label: 'Conta Quatro', apiKey: 'chave-nova-5555' }]);
  await addDialog
    .locator('.pa-modal-foot')
    .getByRole('button', { name: 'Fechar', exact: true })
    .click();

  await expect(accountRow(page, 'Conta Quatro')).toContainText('•••• 5555');
  await expect(reserveSummary(page)).toContainText('1 em uso · 3 livres · 5 no total');
  await expect(page.locator('main')).not.toContainText('chave-nova-5555');

  state.failCreateWith = 'kapso_key_invalid';
  await page.getByRole('button', { name: 'Adicionar conta', exact: true }).click();
  const invalidDialog = page.getByRole('dialog', { name: 'Adicionar conta Kapso', exact: true });
  const invalidKeyInput = invalidDialog.getByLabel('Chave de API');
  await invalidDialog.getByLabel('Nome da conta').fill('Conta Inválida');
  await invalidKeyInput.fill('chave-invalida-0000');
  await invalidDialog.getByRole('button', { name: 'Cadastrar conta', exact: true }).click();
  await expect(invalidDialog.getByRole('alert')).toContainText(
    'A Kapso não aceitou esta chave de API. Confira a chave e tente novamente.',
  );
  await expect(invalidKeyInput).toHaveValue('');
  await expect(accountRow(page, 'Conta Inválida')).toHaveCount(0);
  expect(state.createRequests).toHaveLength(2);
  state.failCreateWith = null;
  await invalidDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();

  await page.getByRole('button', { name: 'Desativar conta Conta Um', exact: true }).click();
  await expect(page.getByText(/Conta "Conta Um" desativada\./)).toBeVisible();
  await expect(accountRow(page, 'Conta Um')).toContainText('Desativada');
  await expect(reserveSummary(page)).toContainText('1 em uso · 2 livres · 5 no total');
  await expect(
    page.getByRole('button', { name: 'Desativar conta Conta Um', exact: true }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Liberar conta Conta Dois', exact: true }).click();
  const releaseDialog = page.getByRole('dialog', { name: 'Liberar Conta Dois?', exact: true });
  await expect(releaseDialog).toContainText(
    'O número de WhatsApp da empresa será desconectado na Kapso.',
  );
  await releaseDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(releaseDialog).toHaveCount(0);
  await expect(accountRow(page, 'Conta Dois')).toContainText('Em uso');
  expect(state.releaseRequests).toHaveLength(0);

  await page.getByRole('button', { name: 'Liberar conta Conta Dois', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Liberar Conta Dois?', exact: true })
    .getByRole('button', { name: 'Liberar conta', exact: true })
    .click();
  await expect(
    page.getByText(/Conta "Conta Dois" liberada e disponível na reserva\./),
  ).toBeVisible();
  await expect(accountRow(page, 'Conta Dois')).toContainText('Disponível');
  await expect(accountRow(page, 'Conta Dois')).toContainText('Livre para a próxima empresa');
  await expect(reserveSummary(page)).toContainText('0 em uso · 3 livres · 5 no total');
  expect(state.releaseRequests).toEqual(['kapso-account-2']);
});

test('a tenant owner never sees the Kapso accounts screen', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /^Contas Kapso/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Contas Kapso', exact: true })).toHaveCount(0);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('Kapso accounts stay usable without horizontal scrolling', async ({ page }) => {
    await mockKapsoApi(page);
    await signInPlatform(page);
    await openKapsoPage(page);

    await expect(page.getByRole('heading', { name: 'Contas Kapso', exact: true })).toBeVisible();
    await expect(reserveSummary(page)).toContainText('1 em uso · 2 livres · 4 no total');
    await expect(accountRow(page, 'Conta Dois')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Liberar conta Conta Dois', exact: true }),
    ).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
