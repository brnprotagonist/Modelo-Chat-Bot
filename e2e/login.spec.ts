import { createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { expect, test, type APIRequestContext } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';
const authUrl = process.env.E2E_AUTH_URL ?? 'http://localhost:4010';
const webOrigin = process.env.E2E_WEB_URL ?? 'http://localhost:5173';
const robinsonTenantId = '60606060-6060-4060-8060-606060606060';

async function verificationCode(request: APIRequestContext, email: string) {
  const response = await request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { code: string | null };
  expect(body.code).toMatch(/^\d{6}$/);
  return body.code!;
}

async function confirmEmailCode(page: import('@playwright/test').Page, code: string) {
  await page.getByLabel('Código').fill(code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
}

async function resetCode(request: APIRequestContext, email: string) {
  let code = '';
  await expect
    .poll(async () => {
      const response = await request.get(
        `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
      );
      if (!response.ok()) return '';
      const body = (await response.json()) as { resetCode?: string | null };
      code = body.resetCode ?? '';
      return code;
    })
    .toMatch(/^\d{6}$/);
  return code;
}

async function resetPasswordViaApi(request: APIRequestContext, email: string, password: string) {
  const origin = { origin: webOrigin, 'content-type': 'application/json' };
  const sent = await request.post(`${apiUrl}/api/auth/email-otp/send-verification-otp`, {
    headers: origin,
    data: { email, type: 'forget-password' },
  });
  expect(sent.ok()).toBeTruthy();
  const code = await resetCode(request, email);
  const reset = await request.post(`${apiUrl}/api/auth/email-otp/reset-password`, {
    headers: origin,
    data: { email, otp: code, password },
  });
  expect(reset.ok()).toBeTruthy();
}

async function openPasswordReset(page: import('@playwright/test').Page, email: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Esqueci a senha', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Redefinir senha', exact: true })).toBeVisible();
  // O e2e roda sem VITE_TURNSTILE_SITE_KEY: o widget não pode aparecer.
  await expect(page.getByTestId('turnstile-widget')).toHaveCount(0);
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Enviar código', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Se esse e-mail existir');
}

test('login de conta não confirmada abre o código e entra no painel', async ({ page, request }) => {
  const email = 'login-unverified@example.test';
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await pool.query(
    `INSERT INTO admin_identities (auth_subject, email, display_name)
     VALUES ('auth-login-unverified', $1, 'Login Sem Confirmar')
     ON CONFLICT (auth_subject) DO UPDATE
     SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    [email],
  );
  await pool.query(
    `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
     VALUES ($1, 'auth-login-unverified', 'MEMBER', true)
     ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
    [robinsonTenantId],
  );
  await pool.end();

  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${email}`)).toBeVisible();
  // A senha digitada continua em memória: o código certo entra sem pedir de novo.
  await expect(page.getByText(`Entrando como ${email}`)).toBeVisible();

  await confirmEmailCode(page, await verificationCode(request, email));
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
});

async function capturedInviteUrl(request: APIRequestContext, email: string) {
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

async function signIn(page: import('@playwright/test').Page) {
  page.on('pageerror', (error) =>
    console.error(`[browser:pageerror] ${error.stack ?? error.message}`),
  );
  page.on('requestfailed', (request) =>
    console.error(
      `[browser:requestfailed] ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`,
    ),
  );
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      console.error(`[browser:response] ${response.status()} ${response.url()}`);
    }
  });
  await page.goto('/#hoje');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

test('Daniel signs in and sees only Robinson & Robinson', async ({ page }) => {
  await signIn(page);
  await expect(page.getByText('Daniel Prado')).toBeVisible();
  await expect(page.getByText('Outro Tenant')).toHaveCount(0);
});

test('redefine a senha por código na mesma tela e entra com a nova senha', async ({
  page,
  request,
}) => {
  const email = 'platform-e2e@example.test';
  await openPasswordReset(page, email);
  await expect(page.getByText(`Entrando como ${email}`)).toBeVisible();

  await page.getByLabel('Código').fill(await resetCode(request, email));
  await page.getByLabel('Nova senha').fill('segredo-novo-372');
  await page.getByRole('button', { name: 'Redefinir senha', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Senha redefinida');

  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-novo-372');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  try {
    // exact: sem ele, o título casa também o "Carregando empresas…" da lista.
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
  } finally {
    // A senha do admin precisa voltar mesmo se a asserção falhar: sem isso,
    // os logins de plataforma dos testes seguintes quebram em cascata.
    await resetPasswordViaApi(request, email, 'segredo-teste');
  }
});

test('a session opened before the reset is refused by the backend afterwards', async ({
  browser,
  request,
}) => {
  const email = 'daniel-e2e@example.test';
  await resetPasswordViaApi(request, email, 'segredo-teste');

  const first = await browser.newContext();
  const firstPage = await first.newPage();
  await firstPage.goto('/');
  await firstPage.getByLabel('E-mail').fill(email);
  await firstPage.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await firstPage.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    firstPage.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
  expect((await firstPage.request.get(`${apiUrl}/api/me`)).status()).toBe(200);

  const second = await browser.newContext();
  const secondPage = await second.newPage();
  await openPasswordReset(secondPage, email);
  await secondPage.getByLabel('Código').fill('000000');
  await secondPage.getByLabel('Nova senha').fill('segredo-novo-372');
  await secondPage.getByRole('button', { name: 'Redefinir senha', exact: true }).click();
  await expect(secondPage.getByRole('alert')).toContainText('Código incorreto ou expirado');

  await secondPage.getByLabel('Código').fill(await resetCode(request, email));
  await secondPage.getByLabel('Nova senha').fill('segredo-novo-372');
  await secondPage.getByRole('button', { name: 'Redefinir senha', exact: true }).click();
  await expect(secondPage.getByRole('status')).toContainText('Senha redefinida');

  try {
    // A sessão da primeira janela morre no Neon Auth, não apenas na interface.
    expect((await firstPage.request.get(`${apiUrl}/api/me`)).status()).toBe(401);
    await firstPage.reload();
    await expect(firstPage.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();

    await secondPage.getByLabel('E-mail').fill(email);
    await secondPage.getByLabel('Senha', { exact: true }).fill('segredo-novo-372');
    await secondPage.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(
      secondPage.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
    ).toBeVisible();
  } finally {
    // A senha do Daniel é compartilhada pela suíte: volta mesmo se uma
    // asserção acima falhar, senão todos os logins seguintes quebram.
    await resetPasswordViaApi(request, email, 'segredo-teste');
    await first.close();
    await second.close();
  }
});

test('e-mail inexistente mostra a mesma mensagem neutra', async ({ page }) => {
  await openPasswordReset(page, 'nao-existe-372@example.test');
  await expect(page.getByRole('status')).toContainText('Se esse e-mail existir');
  await expect(page.getByLabel('Código')).toBeVisible();
  await expect(page.getByLabel('Nova senha')).toBeVisible();
});

test('a new WhatsApp message appears when the operator reopens Conversas', async ({
  page,
  request,
}) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toBeVisible();

  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-e2e',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '5513000000000',
                phone_number_id: 'phone-robinson-e2e',
              },
              contacts: [{ profile: { name: 'Ana E2E' }, wa_id: '5513777777777' }],
              messages: [
                {
                  from: '5513777777777',
                  id: 'wamid.e2e.ticket48',
                  timestamp: '1725000200',
                  type: 'text',
                  text: { body: 'Mensagem nova sem recarregar a página' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
  const webhook = await request.post(`${apiUrl}/webhooks/meta/whatsapp`, {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': `sha256=${signature}`,
    },
  });
  expect(webhook.ok()).toBeTruthy();

  await page.getByRole('button', { name: 'Pendências', exact: true }).click();
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await expect(page.getByText('Ana E2E')).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText('Mensagem nova sem recarregar a página')).toBeVisible();
});

test('Daniel opens a conversation and sees only the message history', async ({
  page,
  request,
}, testInfo) => {
  await signIn(page);
  const contactName = `Carlos E2E ${testInfo.retry}`;
  const whatsappUserId = `55137777777${88 + testInfo.retry}`;
  const inboundMessageId = `wamid.e2e.ticket50.${testInfo.retry}`;
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-e2e-ticket50',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '5513000000000',
                phone_number_id: 'phone-robinson-e2e',
              },
              contacts: [{ profile: { name: contactName }, wa_id: whatsappUserId }],
              messages: [
                {
                  from: whatsappUserId,
                  id: inboundMessageId,
                  timestamp: '1725000300',
                  type: 'text',
                  text: { body: 'Quero falar com uma pessoa' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
  const webhook = await request.post(`${apiUrl}/webhooks/meta/whatsapp`, {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': `sha256=${signature}`,
    },
  });
  expect(webhook.ok()).toBeTruthy();

  await page.setViewportSize({ width: 390, height: 700 });
  await page
    .getByRole('navigation', { name: 'Navegação mobile', exact: true })
    .getByRole('link', { name: 'Atendimento', exact: true })
    .click();
  await page.getByRole('button', { name: new RegExp(contactName) }).click();
  const chat = page.getByLabel('Conversa aberta');
  await expect(chat).toContainText(contactName);
  await expect(chat).toContainText('Quero falar com uma pessoa');
  await expect(page.getByRole('button', { name: 'Assumir conversa', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Responder como humano')).toHaveCount(0);
  await expect(chat.getByRole('textbox')).toHaveCount(0);
  await expect(chat.getByRole('button', { name: /^(Enviar|Responder)/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText('IA atendendo');
  await expect(page.getByRole('button', { name: 'Devolver para IA', exact: true })).toHaveCount(0);

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('Perfil da empresa invites a member with explicit permissions and keeps OWNER protected', async ({
  page,
  request,
}) => {
  const memberEmail = 'member-invite-e2e@example.test';
  await signIn(page);
  await page.getByRole('link', { name: 'Perfil da empresa', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Meu Assistente', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Versão publicada', exact: true })).toContainText(
    /Versão publicada em \d{2}\/\d{2} às \d{2}:\d{2}/,
  );
  await expect(page.getByText('v0.4-e2e-ticket58', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Privacidade', exact: true }).click();
  await expect(page.getByText('Política de retenção')).toBeVisible();
  await page.getByRole('tab', { name: 'Equipe', exact: true }).click();
  await expect(page.getByText('Proprietário · acesso total', { exact: true })).toBeVisible();

  await expect(page.getByLabel('Tema do painel')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const inviteForm = page.locator('form.team-invite-form');
  await inviteForm.getByLabel('E-mail do integrante').fill(memberEmail);
  await inviteForm.getByLabel('Assumir chat').check();
  await inviteForm.getByLabel('Visualizar orçamentos').check();
  await inviteForm.getByRole('button', { name: 'Gerar convite', exact: true }).click();

  const pendingInvite = page.locator('.pending-invite').filter({ hasText: memberEmail });
  await expect(pendingInvite).toBeVisible();
  await expect(pendingInvite.getByText('Assumir chat')).toBeVisible();
  await expect(pendingInvite.getByText('Visualizar orçamentos')).toBeVisible();
  await expect(
    pendingInvite.getByRole('button', { name: 'Renovar convite', exact: true }),
  ).toBeVisible();
  await expect(
    pendingInvite.getByRole('button', { name: 'Revogar convite', exact: true }),
  ).toBeVisible();

  const inviteUrl = await capturedInviteUrl(request, memberEmail);
  await page.goto(inviteUrl);
  await expect(
    page.getByText('Você foi convidado para acessar Robinson & Robinson Tapeçaria'),
  ).toBeVisible();
  await page.getByLabel('Nome').fill('Membro Convidado E2E');
  await page.getByLabel('Criar senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Criar acesso', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${memberEmail}`)).toBeVisible();
  await confirmEmailCode(page, await verificationCode(request, memberEmail));
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();

  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await page.locator('.conversation-card').first().click();
  await expect(page.getByLabel('Conversa aberta')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assumir conversa', exact: true })).toHaveCount(0);

  const paymentStatus = await page.evaluate(async (decisionUrl) => {
    const response = await fetch(decisionUrl, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ result: 'CONFIRMED', amountCents: 80000 }),
    });
    return response.status;
  }, `${apiUrl}/api/payment-verifications/a5000000-0000-4000-8000-000000000002/decision`);
  expect(paymentStatus).toBe(403);

  await page.getByRole('link', { name: 'Perfil da empresa', exact: true }).click();
  await page.getByRole('tab', { name: 'Equipe', exact: true }).click();
  await expect(page.getByText('Você não tem permissão para gerenciar a equipe.')).toBeVisible();

  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByLabel('Tema do painel')).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  }
});

test('o 6º login errado em 15 min mostra a espera e o login certo volta depois da janela', async ({
  page,
  request,
}) => {
  const email = 'rate-limit@example.test';
  const origin = { origin: webOrigin, 'content-type': 'application/json' };
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-rate-limit', $1, 'Limite de Tentativas')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [email],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-rate-limit', 'MEMBER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [robinsonTenantId],
    );
    await pool.query(`DELETE FROM access_rate_limits WHERE key LIKE 'sign-in:%'`);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await request.post(`${apiUrl}/api/auth/sign-in/email`, {
        headers: origin,
        data: { email, password: 'senha-errada' },
      });
      expect(response.status()).toBe(401);
    }

    await page.goto('/');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha', { exact: true }).fill('senha-errada');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText(
      /Muitas tentativas\. Tente de novo em \d+ minutos?\./,
    );

    // Vencida a janela, a credencial certa entra normalmente.
    await pool.query(
      `UPDATE access_rate_limits SET window_start = window_start - interval '16 minutes'
       WHERE key LIKE 'sign-in:%'`,
    );
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
    ).toBeVisible();
  } finally {
    await pool.query(`DELETE FROM access_rate_limits WHERE key LIKE 'sign-in:%'`);
    await pool.end();
  }
});

test('aborted login request restores the submit control with a recoverable error', async ({
  page,
}) => {
  await page.route('**/api/auth/sign-in/email', async (route) => {
    await route.abort('failed');
  });

  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();

  await expect(page.getByRole('alert')).toContainText(
    'Não foi possível conectar ao painel. Tente novamente.',
  );
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeEnabled();
});
