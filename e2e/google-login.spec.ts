import { Pool } from 'pg';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';
const authUrl = process.env.E2E_AUTH_URL ?? 'http://localhost:4010';
const webOrigin = process.env.E2E_WEB_URL ?? 'http://localhost:5173';
const robinsonTenantId = '60606060-6060-4060-8060-606060606060';

const googleButton = (page: Page) => page.getByRole('button', { name: 'Continuar com Google' });

async function setGoogleAccount(
  request: APIRequestContext,
  identity: { email: string; name?: string; link?: boolean },
) {
  const response = await request.post(`${authUrl}/__e2e/google-account`, { data: identity });
  expect(response.ok()).toBeTruthy();
}

async function signInWithPassword(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
}

async function clickGoogle(page: Page) {
  await expect(googleButton(page)).toBeVisible();
  await googleButton(page).click();
}

async function createInvitation(
  page: Page,
  request: APIRequestContext,
  email: string,
): Promise<string> {
  const created = await page.request.post(`${apiUrl}/api/settings/invitations`, {
    headers: { origin: webOrigin, 'content-type': 'application/json' },
    data: { email, permissions: [] },
  });
  expect(created.status()).toBe(201);

  let url = '';
  await expect
    .poll(async () => {
      const response = await request.get(`${apiUrl}/__e2e/invites`);
      if (!response.ok()) return '';
      const invitations = (await response.json()) as Array<{ to: string; url: string }>;
      url = [...invitations].reverse().find((item) => item.to === email)?.url ?? '';
      return url;
    })
    .not.toBe('');
  return url;
}

async function signOutEverywhere(page: Page) {
  await page.request.post(`${apiUrl}/api/auth/sign-out`, {
    headers: { origin: webOrigin, 'content-type': 'application/json' },
    data: {},
  });
}

test('sem a capacidade ligada, o botão não aparece e a senha entra como hoje', async ({ page }) => {
  await page.route('**/api/auth/capabilities', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ google: false }),
    }),
  );
  const capability = page.waitForResponse((response) =>
    response.url().includes('/api/auth/capabilities'),
  );
  await page.goto('/');
  await capability;
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();
  await expect(googleButton(page)).toHaveCount(0);

  // Comportamento de hoje preservado: o formulário de e-mail e senha continua igual.
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
});

test('conta Google nova vai direto para Criar empresa, sem tela de código', async ({
  page,
  request,
}, testInfo) => {
  const email = `google-novo-${testInfo.retry}@example.test`;
  const company = `Padaria Google ${testInfo.retry}`;
  await setGoogleAccount(request, { email, name: 'Conta Google Nova' });

  await page.goto('/');
  await clickGoogle(page);

  await expect(page.getByRole('heading', { name: 'Criar empresa' })).toBeVisible();
  await expect(page.getByLabel('Código')).toHaveCount(0);
  await expect(page.getByText(`Entrando como ${email}`)).toBeVisible();

  await page.getByLabel('Nome da empresa').fill(company);
  await page.getByRole('button', { name: 'Criar empresa' }).click();
  await expect(page.getByRole('heading', { name: company })).toBeVisible();
});

test('conta de senha existente entra no próprio painel pelo Google', async ({ page, request }) => {
  await setGoogleAccount(request, { email: 'daniel-e2e@example.test' });

  await page.goto('/');
  await clickGoogle(page);
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();

  // O vínculo com o Google não tira a senha de uma conta que já tinha uma.
  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Minha conta' }).click();
  await expect(page.getByLabel('Senha atual')).toBeVisible();
});

test('quando o Neon não vincula, a tela pede a entrada por e-mail e senha', async ({
  page,
  request,
}) => {
  await setGoogleAccount(request, { email: 'daniel-e2e@example.test', link: false });

  await page.goto('/');
  await clickGoogle(page);

  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText(
    'Esta conta usa e-mail e senha — entre por aqui.',
  );
  expect((await page.request.get(`${apiUrl}/api/me`)).status()).toBe(401);
});

test('conta só Google mostra Minha conta sem o formulário de senha', async ({ page, request }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-google-only', 'google-only@example.test', 'Conta Só Google')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-google-only', 'MEMBER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [robinsonTenantId],
    );
  } finally {
    await pool.end();
  }
  await setGoogleAccount(request, { email: 'google-only@example.test' });

  await page.goto('/');
  await clickGoogle(page);
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();

  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Minha conta' }).click();
  await expect(page.getByText('Sua conta entra pelo Google e não tem senha.')).toBeVisible();
  await expect(page.getByLabel('Senha atual')).toHaveCount(0);
});

test('convite só entra na empresa quando o e-mail do Google é o convidado', async ({
  page,
  request,
}, testInfo) => {
  const invitedEmail = `google-convite-${testInfo.retry}@example.test`;
  await signInWithPassword(page);
  const inviteUrl = await createInvitation(page, request, invitedEmail);
  await signOutEverywhere(page);
  await setGoogleAccount(request, { email: invitedEmail, name: 'Convidado Google' });

  await page.goto(inviteUrl);
  await expect(
    page.getByText('Você foi convidado para acessar Robinson & Robinson Tapeçaria'),
  ).toBeVisible();
  await clickGoogle(page);

  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
  await expect(page.getByLabel('Código')).toHaveCount(0);
});

test('Google com outro e-mail não aceita o convite nem entra na empresa', async ({
  page,
  request,
}, testInfo) => {
  const invitedEmail = `google-convite-dono-${testInfo.retry}@example.test`;
  const intruderEmail = `google-intruso-${testInfo.retry}@example.test`;
  await signInWithPassword(page);
  const inviteUrl = await createInvitation(page, request, invitedEmail);
  await signOutEverywhere(page);
  await setGoogleAccount(request, { email: intruderEmail, name: 'Conta Intrusa' });

  await page.goto(inviteUrl);
  await clickGoogle(page);

  await expect(
    page.getByRole('heading', { name: `Este convite é para ${invitedEmail}` }),
  ).toBeVisible();
  await expect(page.getByText('A conta conectada usa outro e-mail.')).toBeVisible();

  const token = new URL(inviteUrl).hash.replace(/^#invite=/, '');
  const refused = await page.request.post(`${apiUrl}/api/invitations/accept`, {
    headers: { origin: webOrigin, 'content-type': 'application/json' },
    data: { token: decodeURIComponent(token) },
  });
  expect(refused.status()).toBe(403);
  expect(await refused.json()).toEqual({ error: 'invitation_email_mismatch' });

  const me = await page.request.get(`${apiUrl}/api/me`);
  expect(me.status()).toBe(403);
  expect(await me.json()).toEqual({ error: 'no_membership' });
});
