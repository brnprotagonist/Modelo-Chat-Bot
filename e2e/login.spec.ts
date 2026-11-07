import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

async function capturedInviteUrl(request: APIRequestContext, email: string) {
  let url = '';
  await expect
    .poll(async () => {
      const response = await request.get('http://localhost:3001/__e2e/invites');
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
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
  await page.getByRole('button', { name: 'Pendências', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

test('Daniel signs in and sees only Robinson & Robinson', async ({ page }) => {
  await signIn(page);
  await expect(page.getByText('Daniel Prado')).toBeVisible();
  await expect(page.getByText('Outro Tenant')).toHaveCount(0);
});

test('an existing account can define a password from the login screen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Esqueci ou quero definir minha senha' }).click();
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByRole('button', { name: 'Enviar link para definir senha' }).click();
  await expect(page.getByRole('status')).toContainText('Se esse e-mail existir');

  await page.goto('/?reset=1&token=reset-token-e2e');
  await expect(page.getByRole('heading', { name: 'Definir nova senha' })).toBeVisible();
  await page.getByLabel('Nova senha', { exact: true }).fill('segredo-teste');
  await page.getByLabel('Confirmar nova senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Salvar senha' }).click();
  await expect(page.getByRole('status')).toContainText('Senha definida');

  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
});

test('a new WhatsApp message appears when the operator reopens Conversas', async ({
  page,
  request,
}) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Atendimento' }).click();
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
  const webhook = await request.post('http://localhost:3001/webhooks/meta/whatsapp', {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': `sha256=${signature}`,
    },
  });
  expect(webhook.ok()).toBeTruthy();

  await page.getByRole('button', { name: 'Pendências' }).click();
  await page.getByRole('link', { name: 'Atendimento' }).click();
  await expect(page.getByText('Ana E2E')).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText('Mensagem nova sem recarregar a página')).toBeVisible();
});

test('Daniel assumes, replies, and returns a conversation to AI', async ({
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
  const webhook = await request.post('http://localhost:3001/webhooks/meta/whatsapp', {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': `sha256=${signature}`,
    },
  });
  expect(webhook.ok()).toBeTruthy();

  await page.setViewportSize({ width: 390, height: 700 });
  await page
    .getByRole('navigation', { name: 'Navegação mobile' })
    .getByRole('button', { name: 'Atendimento' })
    .click();
  await page.getByRole('button', { name: new RegExp(contactName) }).click();
  const chat = page.getByLabel('Conversa aberta');
  await expect(chat).toContainText(contactName);
  await expect(chat).toContainText('Assuma a conversa para responder.');

  const takeover = chat.getByRole('button', { name: 'Assumir conversa' });
  const takeoverBox = await takeover.boundingBox();
  expect(takeoverBox).not.toBeNull();
  expect(takeoverBox!.height).toBeGreaterThanOrEqual(44);

  await page.getByRole('button', { name: 'Ver contato' }).click();
  await expect(
    page.getByLabel('Contexto comercial').getByRole('button', { name: 'Assumir conversa' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Voltar para conversa' }).click();
  await takeover.click();

  const composer = page.locator('form.message-composer');
  const textarea = page.getByLabel('Responder como humano');
  const send = page.getByRole('button', { name: 'Enviar', exact: true });
  for (const control of [textarea, send]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(composer).toBeVisible();

  await textarea.fill('Oi, aqui é o Daniel. Como posso te ajudar?');
  await send.click();
  await expect(
    page.getByLabel('Conversa aberta').getByText('Oi, aqui é o Daniel. Como posso te ajudar?'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Ver contato' }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText('Atendimento humano');
  await page.getByRole('button', { name: 'Devolver para IA' }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText('Com assistente');

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('Métricas shows only the real selected-period baseline on desktop and mobile', async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Relatórios' }).click();
  await expect(page.getByRole('heading', { name: 'Relatórios' })).toBeVisible();
  await page.getByLabel('Período das métricas').selectOption('previous-month');

  const metric = (label: string) => page.locator('.metric-card').filter({ hasText: label });
  await expect(metric('Clientes atendidos no mês').getByText('4', { exact: true })).toBeVisible();
  await expect(metric('Fecharam com a gente').getByText('1', { exact: true })).toBeVisible();
  await expect(metric('Valor confirmado')).toContainText(/R\$\s*1\.200,00/);
  await expect(metric('Taxa orçamento → venda').getByText('50%', { exact: true })).toBeVisible();
  await expect(
    metric('Pedidos prontos para orçamento').getByText('3', { exact: true }),
  ).toBeVisible();
  await expect(
    metric('Tempo até o pedido ficar pronto').getByText('20 min', { exact: true }),
  ).toBeVisible();
  await expect(metric('Pagamentos pendentes')).toContainText(/R\$\s*800,00/);
  await expect(metric('Atendimentos transferidos').getByText('1', { exact: true })).toBeVisible();
  await expect(
    metric('Leads quentes sem próximo passo').getByText('1', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Principais motivos de perda' })).toBeVisible();
  await expect(page.getByText('Preço', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Sem comparação histórica: o primeiro período real do piloto forma o baseline.'),
  ).toHaveCount(0);

  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const period = page.getByLabel('Período das métricas');
    await expect(period).toBeVisible();
    const periodBox = await period.boundingBox();
    expect(periodBox).not.toBeNull();
    expect(periodBox!.height).toBeGreaterThanOrEqual(44);
    await expect(metric('Valor confirmado')).toContainText(/R\$\s*1\.200,00/);
    await expect(page.getByRole('heading', { name: 'Principais motivos de perda' })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  }
});

test('Configurações invites a member with explicit permissions and keeps OWNER protected', async ({
  page,
  request,
}) => {
  const memberEmail = 'member-invite-e2e@example.test';
  await signIn(page);
  await page.getByRole('button', { name: 'Configurações da empresa', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Número cadastrado' })).toBeVisible();
  await expect(page.getByText('A conexão operacional ainda precisa ser verificada.')).toBeVisible();
  await expect(page.getByText('v0.4-e2e-ticket58', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Política de retenção' })).toBeVisible();
  await expect(page.getByText('Proprietário · acesso total', { exact: true })).toBeVisible();

  await expect(page.getByLabel('Tema do painel')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const inviteForm = page.locator('form.team-invite-form');
  await inviteForm.getByLabel('E-mail do integrante').fill(memberEmail);
  await inviteForm.getByLabel('Assumir chat').check();
  await inviteForm.getByLabel('Visualizar orçamentos').check();
  await inviteForm.getByRole('button', { name: 'Gerar convite' }).click();

  const pendingInvite = page.locator('.pending-invite').filter({ hasText: memberEmail });
  await expect(pendingInvite).toBeVisible();
  await expect(pendingInvite.getByText('Assumir chat')).toBeVisible();
  await expect(pendingInvite.getByText('Visualizar orçamentos')).toBeVisible();
  await expect(pendingInvite.getByRole('button', { name: 'Renovar convite' })).toBeVisible();
  await expect(pendingInvite.getByRole('button', { name: 'Revogar convite' })).toBeVisible();

  const inviteUrl = await capturedInviteUrl(request, memberEmail);
  await page.goto(inviteUrl);
  await expect(
    page.getByText('Você foi convidado para acessar Robinson & Robinson Tapeçaria'),
  ).toBeVisible();
  await page.getByLabel('Nome').fill('Membro Convidado E2E');
  await page.getByLabel('Criar senha').fill('segredo-teste');
  await page.getByLabel('Confirmar senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Criar acesso' }).click();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();

  await page.getByRole('link', { name: 'Atendimento' }).click();
  await page
    .locator('.conversation-filters')
    .getByRole('button', { name: 'IA', exact: true })
    .click();
  await page.locator('.conversation-card').first().click();
  await page.getByRole('button', { name: 'Assumir conversa' }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText('Atendimento humano');

  const paymentStatus = await page.evaluate(async () => {
    const response = await fetch(
      'http://localhost:3001/api/payment-verifications/a5000000-0000-4000-8000-000000000002/decision',
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ result: 'CONFIRMED', amountCents: 80000 }),
      },
    );
    return response.status;
  });
  expect(paymentStatus).toBe(403);

  await page.getByRole('button', { name: 'Configurações da empresa', exact: true }).click();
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

test('aborted login request restores the submit control with a recoverable error', async ({
  page,
}) => {
  await page.route('**/api/auth/sign-in/email', async (route) => {
    await route.abort('failed');
  });

  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page.getByRole('alert')).toContainText(
    'Não foi possível conectar ao painel. Tente novamente.',
  );
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeEnabled();
});
