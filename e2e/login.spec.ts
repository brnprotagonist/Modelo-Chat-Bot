import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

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
  await expect(page.getByRole('region', { name: 'Hoje' })).toHaveAttribute('aria-busy', 'false');
}

test('Daniel signs in and sees only Robinson & Robinson', async ({ page }) => {
  await signIn(page);
  await expect(page.getByText('Daniel Prado')).toBeVisible();
  await expect(page.getByText('Outro Tenant')).toHaveCount(0);
});

test('a new WhatsApp message appears in Conversas through polling', async ({ page, request }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Conversas' }).click();
  await expect(
    page.locator('.page-title-row').getByRole('heading', { name: 'Conversas' }),
  ).toBeVisible();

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
    .getByRole('button', { name: 'Conversas' })
    .click();
  await page.getByRole('button', { name: new RegExp(contactName) }).click();
  await expect(page.getByLabel('Conversa aberta')).toContainText(contactName);
  await page.getByRole('button', { name: 'Ver contexto comercial' }).click();

  const takeover = page.getByRole('button', { name: 'Assumir conversa' });
  const takeoverBox = await takeover.boundingBox();
  expect(takeoverBox).not.toBeNull();
  expect(takeoverBox!.height).toBeGreaterThanOrEqual(44);
  await takeover.click();
  await expect(page.getByLabel('Contexto comercial')).toContainText('HUMAN_ACTIVE');

  await page.getByRole('button', { name: 'Voltar para conversa' }).click();
  const composer = page.locator('form.message-composer');
  const textarea = page.getByLabel('Responder como humano');
  const attach = page.getByRole('button', { name: 'Anexar arquivo' });
  const send = page.getByRole('button', { name: 'Enviar mensagem' });
  for (const control of [textarea, attach, send]) {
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

  await page.getByRole('button', { name: 'Ver contexto comercial' }).click();
  await page.getByRole('button', { name: 'Devolver para IA' }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText('AI_ACTIVE');

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('Métricas shows only the real selected-period baseline on desktop and mobile', async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Métricas' }).click();
  await expect(page.getByRole('heading', { name: 'Métricas' })).toBeVisible();
  await page.getByLabel('Período das métricas').selectOption('previous-month');

  const metric = (label: string) => page.locator('.metric-card').filter({ hasText: label });
  await expect(metric('Clientes atendidos no mês').getByText('4', { exact: true })).toBeVisible();
  await expect(metric('Fecharam com a gente').getByText('1', { exact: true })).toBeVisible();
  await expect(metric('Valor confirmado')).toContainText(/R\$\s*1\.200,00/);
  await expect(metric('Taxa orçamento → venda').getByText('50%', { exact: true })).toBeVisible();
  await expect(metric('Quote Ready no período').getByText('3', { exact: true })).toBeVisible();
  await expect(
    metric('Tempo mediano até Quote Ready').getByText('20 min', { exact: true }),
  ).toBeVisible();
  await expect(metric('Pagamentos pendentes')).toContainText(/R\$\s*800,00/);
  await expect(metric('Handoffs humanos').getByText('1', { exact: true })).toBeVisible();
  await expect(
    metric('Leads quentes sem próximo passo').getByText('1', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Principais motivos de perda' })).toBeVisible();
  await expect(page.getByText('Preço', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Sem comparação histórica: o primeiro período real do piloto forma o baseline.'),
  ).toBeVisible();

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

test('Configurações manages team access and keeps theme functional on desktop and mobile', async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Configurações' }).click();
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Conectado' })).toBeVisible();
  await expect(page.getByText('v0.4-e2e-ticket58', { exact: true })).toBeVisible();
  await expect(page.getByText('catalogo-aprovado', { exact: true })).toBeVisible();
  await expect(page.getByText('validacao-proprietario', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Política de retenção' })).toBeVisible();
  await expect(page.getByText('Mídia bruta')).toBeVisible();
  await expect(page.getByText('30 dias após o encerramento da oportunidade')).toBeVisible();
  await expect(page.getByText('Mensagens e transcrições')).toBeVisible();
  await expect(page.getByText('90 dias após o encerramento da oportunidade')).toBeVisible();
  await expect(page.getByText('Memória comercial estruturada')).toBeVisible();
  await expect(page.getByText('12 meses desde a última atividade')).toBeVisible();
  await expect(page.getByText('Logs técnicos comuns')).toBeVisible();
  await expect(page.getByText('Auditoria comercial crítica')).toBeVisible();
  await expect(page.getByText('Proprietário · acesso total', { exact: true })).toBeVisible();

  const theme = page.getByLabel('Tema do painel');
  await theme.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Adicionar integrante' })).toBeVisible();

  await theme.selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.emulateMedia({ colorScheme: 'dark' });
  await theme.selectOption('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.getByLabel('E-mail da conta administrativa').fill('e2e-team-member@example.test');
  await page.getByRole('button', { name: 'Adicionar integrante' }).click();
  const member = page.locator('.team-member').filter({ hasText: 'Membro E2E' });
  await expect(member).toBeVisible();
  await member.getByLabel('Assumir chat').check();
  await member.getByLabel('Gerenciar equipe').check();
  const savedPermissions = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().includes('/api/settings/team/auth-e2e-team-member/permissions'),
  );
  await member.getByRole('button', { name: 'Salvar permissões' }).click();
  expect((await savedPermissions).status()).toBe(200);

  await page.getByRole('link', { name: 'Conversas' }).click();
  await page.getByRole('link', { name: 'Configurações' }).click();
  const savedMember = page.locator('.team-member').filter({ hasText: 'Membro E2E' });
  await expect(savedMember.getByLabel('Assumir chat')).toBeChecked();
  await expect(savedMember.getByLabel('Gerenciar equipe')).toBeChecked();

  const playbookRequest = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().includes('/api/settings/playbook/change-request'),
  );
  await page.getByRole('button', { name: 'Solicitar alteração' }).click();
  expect((await playbookRequest).status()).toBe(201);
  await expect(page.getByText(/Último pedido em/)).toBeVisible();

  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const themeMobile = page.getByLabel('Tema do painel');
    await expect(themeMobile).toBeVisible();
    await expect(page.getByText('v0.4-e2e-ticket58', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Política de retenção' })).toBeVisible();

    const addMember = page.getByRole('button', { name: 'Adicionar integrante' });
    const save = savedMember.getByRole('button', { name: 'Salvar permissões' });
    const revoke = savedMember.getByRole('button', { name: 'Revogar acesso' });
    for (const control of [themeMobile, addMember, save, revoke]) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    for (const label of ['Assumir chat', 'Aprovar pagamentos', 'Visualizar orçamentos']) {
      const permission = savedMember.getByLabel(label).locator('..');
      const box = await permission.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  }

  const revoked = page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      response.url().includes('/api/settings/team/auth-e2e-team-member'),
  );
  await savedMember.getByRole('button', { name: 'Revogar acesso' }).click();
  expect((await revoked).status()).toBe(204);
  await expect(savedMember).toHaveCount(0);
});
