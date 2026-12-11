import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import {
  e2eCompleteCompanyConfiguration,
  publishSharedAssistantConfiguration,
} from './assistant-company.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const memberSubject = 'auth-e2e-team-member';
const tabNames = [
  'Dados',
  'WhatsApp',
  'Integrações',
  'Produtos e serviços',
  'Meu Assistente',
  'Pagamento',
  'Equipe',
  'Privacidade',
  'Assinatura',
];

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openProfile(page: Page) {
  await page.getByRole('button', { name: 'Perfil da empresa', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
}

async function openTab(page: Page, name: string) {
  const tab = page.getByRole('tab', { name });
  // No celular a aba escolhida abre o painel e esconde a lista de seções;
  // "Perfil da empresa" volta para a lista antes da próxima escolha.
  if (!(await tab.isVisible())) {
    await page.locator('.perfil-back').click();
  }
  await tab.click();
  await expect(page.getByRole('tabpanel')).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Mantém as configurações reais e troca só o estado do WhatsApp. */
async function mockWhatsAppSummary(page: Page, integrationCount: number) {
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    // Um reload troca o mock enquanto a busca real anda; o pedido antigo
    // pode já ter sido atendido pelo handler novo.
    await route
      .fulfill({
        response,
        body: JSON.stringify({
          ...body,
          whatsapp: { connected: integrationCount > 0, integrationCount },
        }),
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error) || !error.message.includes('already handled')) throw error;
      });
  });
}

async function asMember(run: () => Promise<void>) {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const previous = await pool.query(
    'SELECT role,is_active FROM memberships WHERE tenant_id=$1 AND auth_subject=$2',
    [tenantId, memberSubject],
  );
  await pool.query(
    "INSERT INTO memberships(tenant_id,auth_subject,role,is_active) VALUES ($1,$2,'MEMBER',true) ON CONFLICT(tenant_id,auth_subject) DO UPDATE SET role='MEMBER',is_active=true",
    [tenantId, memberSubject],
  );
  try {
    await run();
  } finally {
    if (previous.rowCount) {
      await pool.query(
        'UPDATE memberships SET role=$3,is_active=$4 WHERE tenant_id=$1 AND auth_subject=$2',
        [tenantId, memberSubject, previous.rows[0].role, previous.rows[0].is_active],
      );
    } else {
      await pool.query('DELETE FROM memberships WHERE tenant_id=$1 AND auth_subject=$2', [
        tenantId,
        memberSubject,
      ]);
    }
    await pool.end();
  }
}

test('Perfil da empresa replaces Configurações with nine tabs at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signIn(page);
  await page.goto('/#configuracoes');
  await expect(page.getByRole('heading', { name: 'Perfil da empresa' })).toBeVisible();
  expect(page.url()).toContain('#perfil');

  await expect(page.getByRole('tab')).toHaveCount(tabNames.length);
  for (const name of tabNames) {
    await expect(page.getByRole('tab', { name, exact: false })).toHaveCount(1);
  }
  for (const name of tabNames) {
    await openTab(page, name);
    await expect(page.getByText('Configurações', { exact: false })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  }

  await page.getByRole('button', { name: 'Mais', exact: true }).click();
  const more = page.getByRole('dialog', { name: 'Mais opções' });
  await expect(more.getByRole('button')).toHaveText(['Fechar']);
  await expect(more.getByRole('link')).toHaveText(['Hoje', 'Meu Assistente', 'Perfil da empresa']);
});

test('Dados saves name, address, phone and business hours; only the OWNER edits', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const original = await pool.query<{ name: string }>('SELECT name FROM tenants WHERE id=$1', [
    tenantId,
  ]);
  const originalName = original.rows[0]!.name;
  await pool.query('DELETE FROM tenant_company_profiles WHERE tenant_id=$1', [tenantId]);
  try {
    await signIn(page);
    await openProfile(page);
    const form = page.locator('form.company-data-form');
    await expect(form.getByLabel('Nome da empresa')).toHaveValue(originalName);
    await expect(page.getByText('A IA continua respondendo 24 horas.')).toBeVisible();

    await form.getByLabel('Nome da empresa').fill(`${originalName} Matriz`);
    await form.getByLabel('Endereço').fill('Rua das Flores, 100 - Santos/SP');
    await form.getByLabel('Telefone').fill('(13) 3333-4444');
    await form.getByLabel('Segunda', { exact: true }).check();
    await form.getByLabel('Segunda abre às').fill('09:00');
    await form.getByLabel('Segunda fecha às').fill('17:30');
    await form.getByRole('button', { name: 'Salvar alterações' }).click();
    await expect(page.getByText('Dados da empresa salvos.')).toBeVisible();

    await page.reload();
    await expect(page.locator('.company-heading h1')).toHaveText(`${originalName} Matriz`);
    await expect(form.getByLabel('Endereço')).toHaveValue('Rua das Flores, 100 - Santos/SP');
    await expect(form.getByLabel('Telefone')).toHaveValue('(13) 3333-4444');
    await expect(form.getByLabel('Segunda', { exact: true })).toBeChecked();
    await expect(form.getByLabel('Segunda abre às')).toHaveValue('09:00');
    await expect(form.getByLabel('Segunda fecha às')).toHaveValue('17:30');
    await expect(form.getByLabel('Domingo', { exact: true })).not.toBeChecked();

    await form.getByLabel('Nome da empresa').fill(originalName);
    await form.getByRole('button', { name: 'Salvar alterações' }).click();
    await expect(page.getByText('Dados da empresa salvos.')).toBeVisible();
    await page.context().clearCookies();

    await asMember(async () => {
      await signIn(page, 'e2e-team-member@example.test');
      await openProfile(page);
      await expect(form.getByLabel('Endereço')).toHaveValue('Rua das Flores, 100 - Santos/SP');
      await expect(form.getByLabel('Endereço')).toBeDisabled();
      await expect(form.getByRole('button', { name: 'Salvar alterações' })).toHaveCount(0);
      await expect(
        form.getByText('Somente o proprietário pode alterar os dados da empresa.'),
      ).toBeVisible();
    });
  } finally {
    await pool.query('UPDATE tenants SET name=$2 WHERE id=$1', [tenantId, originalName]);
    await pool.query('DELETE FROM tenant_company_profiles WHERE tenant_id=$1', [tenantId]);
    await pool.end();
  }
});

test('WhatsApp shows number and status and Reconectar opens the link in the same tab', async ({
  page,
  context,
}) => {
  await signIn(page);
  await mockWhatsAppSummary(page, 1);
  await page.route('**/api/company-profile', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'Robinson & Robinson Tapeçaria',
        address: '',
        phone: '',
        businessHours: [],
        canEdit: true,
        whatsapp: { status: 'disconnected', number: '+55 13 99999-0352' },
      }),
    }),
  );
  const answers: Array<{ status: number; body: Record<string, string> }> = [
    { status: 402, body: { error: 'subscription_required' } },
    { status: 503, body: { error: 'reserve_empty' } },
    { status: 200, body: { url: 'http://localhost:5173/?conexao=e2e#perfil/whatsapp' } },
  ];
  await page.route('**/api/onboarding/whatsapp/connection', (route) => {
    const answer = answers.shift()!;
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body),
    });
  });

  await openProfile(page);
  await openTab(page, 'WhatsApp');
  const tab = page.getByRole('tabpanel');
  await expect(tab).toContainText('+55 13 99999-0352');
  await expect(tab).toContainText('Desconectado');
  await expect(tab).not.toContainText('Nenhum número conectado');
  await expect(tab).toContainText('Responder clientes não tem custo na Meta.');
  await expect(page.getByText(/kapso/i)).toHaveCount(0);

  const reconnect = tab.getByRole('button', { name: 'Reconectar' });
  const connectNow = async () => {
    await reconnect.click();
    await page
      .getByRole('dialog', { name: 'Antes de conectar' })
      .getByRole('button', { name: 'Conectar agora' })
      .click();
  };
  await connectNow();
  await expect(tab.getByRole('alert')).toHaveText(
    'Assine a Pulso na aba Assinatura para conectar o WhatsApp.',
  );
  await connectNow();
  await expect(tab.getByRole('alert')).toHaveText(
    'Estamos preparando sua conexão, avisaremos em breve.',
  );
  await connectNow();
  await page.waitForURL(/conexao=e2e/);
  expect(context.pages()).toHaveLength(1);
});

test('the WhatsApp tab shows the same single state as the side menu footer', async ({ page }) => {
  const footer = page.locator('.app-sidebar-status-copy');
  const tab = page.getByRole('region', { name: 'Conexão do WhatsApp' });
  const mockProfile = (whatsapp: { status: string; number: string | null }) =>
    page.route('**/api/company-profile', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'Robinson & Robinson Tapeçaria',
          address: '',
          phone: '',
          businessHours: [],
          canEdit: true,
          whatsapp,
        }),
      }),
    );

  await signIn(page);
  await expect(footer).toHaveText('Conectado');
  await openProfile(page);
  await openTab(page, 'WhatsApp');
  await expect(tab).toContainText('Conectado');
  await expect(tab).toContainText('Ainda não informado pela Meta');
  await expect(tab).not.toContainText('Nenhum número conectado');
  await expect(tab.getByTestId('ui-badge')).toHaveText('Conectado');

  await page.unroute('**/api/company-profile');
  await page.unroute('**/api/settings');
  await mockProfile({ status: 'connected', number: '+55 13 99999-0352' });
  await mockWhatsAppSummary(page, 1);
  await page.reload();
  await expect(footer).toHaveText('Conectado');
  await openProfile(page);
  await openTab(page, 'WhatsApp');
  await expect(tab).toContainText('Conectado');
  await expect(tab).toContainText('+55 13 99999-0352');
  await expect(tab.getByTestId('ui-badge')).toHaveText('Conectado');

  await page.unroute('**/api/company-profile');
  await page.unroute('**/api/settings');
  await mockProfile({ status: 'not_connected', number: null });
  await mockWhatsAppSummary(page, 0);
  // A sonda da abertura do painel tem prioridade no rodapé: ela também diz
  // que não há número, senão o canal real da semente responderia conectado.
  await page.route('**/api/whatsapp/health-check', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ state: 'never', checkedAt: null, reason: null }),
    }),
  );
  await page.reload();
  await expect(footer).toHaveText('Nenhum número conectado');
  await openProfile(page);
  await openTab(page, 'WhatsApp');
  await expect(tab).toContainText('Nenhum número conectado');
  await expect(tab.getByTestId('ui-badge')).toHaveText('Nenhum número conectado');
  // O mock de /api/settings busca a resposta real; uma busca em andamento no
  // fim do teste não pode vazar para o teste seguinte.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a self-service company with the trial over explains the pause when reconnecting', async ({
  page,
}) => {
  await signIn(page);
  await page.route('**/api/company-profile', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'Robinson & Robinson Tapeçaria',
        address: '',
        phone: '',
        businessHours: [],
        canEdit: true,
        whatsapp: { status: 'disconnected', number: '+55 13 99999-0352' },
      }),
    }),
  );
  await page.route('**/api/setup-assistant', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        selfService: true,
        step: 'subscribe_connect',
        billingEnabled: false,
        facts: { trial: { startedAt: null, endsAt: null, active: false, expired: true } },
      }),
    }),
  );
  await page.route('**/api/onboarding/whatsapp/connection', (route) =>
    route.fulfill({
      status: 402,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'subscription_required' }),
    }),
  );

  await openProfile(page);
  await openTab(page, 'WhatsApp');
  await page.getByRole('button', { name: 'Reconectar' }).click();
  await page
    .getByRole('dialog', { name: 'Antes de conectar' })
    .getByRole('button', { name: 'Conectar agora' })
    .click();
  await expect(page.getByRole('tabpanel').getByRole('alert')).toHaveText(
    'Seu teste grátis acabou. A IA e a conexão ficam pausadas até a assinatura.',
  );
});

test('Produtos e serviços adds, edits and publishes services through the pop-up', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  // O catálogo aceita 20 itens e este cenário publica 2 a cada rodada sem
  // remover. Sem devolver o catálogo ao estado inicial, a 11ª rodada (ou rodadas
  // de outras specs somadas) encontra o botão "Adicionar serviço" desabilitado.
  let catalogBefore: { active: number | null; latest: number } | undefined;
  try {
    const activeBefore = await pool.query<{ version: number }>(
      'SELECT version FROM assistant_catalog_active WHERE tenant_id = $1',
      [tenantId],
    );
    const latestBefore = await pool.query<{ version: number }>(
      'SELECT COALESCE(MAX(version), 0) AS version FROM assistant_catalog_versions WHERE tenant_id = $1',
      [tenantId],
    );
    catalogBefore = {
      active: activeBefore.rows[0]?.version ?? null,
      latest: latestBefore.rows[0]!.version,
    };
    // A publicação isolada de catálogo é recusada com configuração integrada
    // ativa (`hasIntegratedPublishedProfile`). Limpa a configuração só durante
    // este cenário e devolve a completa ao final: o portão do Meu Assistente lê
    // o perfil publicado e pausaria a IA nas specs seguintes sem ela.
    await publishSharedAssistantConfiguration(pool, tenantId, null);
    await signIn(page);
    await openProfile(page);
    await openTab(page, 'Produtos e serviços');
    const catalog = page.locator('.assistant-catalog');
    await expect(
      catalog.getByRole('heading', { name: 'Produtos e serviços da empresa' }),
    ).toBeVisible();

    await expect(catalog.getByLabel('Conte a novidade em suas palavras')).toHaveCount(0);
    const list = catalog.getByRole('list', { name: 'Serviços do catálogo' });

    async function publish(name: string) {
      await catalog.getByRole('button', { name: 'Adicionar serviço', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Adicionar serviço' });
      await dialog.getByLabel('Nome do serviço').fill(name);
      await dialog.getByLabel('Preço em reais', { exact: true }).fill('150');
      await dialog.getByLabel('Base do preço', { exact: true }).selectOption('UNIT');
      await dialog.getByRole('button', { name: 'Salvar serviço' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(list).toContainText(name);
      await expect(catalog.getByText('Alterações ainda não publicadas')).toBeVisible();
      await catalog.getByLabel(/Confirmo os preços e autorizo a publicação/).check();
      await catalog.getByRole('button', { name: 'Publicar catálogo no WhatsApp' }).click();
      const notice = catalog.getByText(/Versão \d+ publicada/);
      await expect(notice).toBeVisible();
      return Number(/Versão (\d+) publicada/.exec((await notice.textContent()) ?? '')![1]);
    }

    const first = await publish(`Limpeza de sofá e2e ${Date.now()}`);
    const carpet = `Limpeza de tapete e2e ${Date.now()}`;
    const second = await publish(carpet);
    expect(second).toBe(first + 1);
    await expect(catalog.getByRole('heading', { name: 'Preparar meu atendimento' })).toHaveCount(0);
    await expect(catalog.getByText('Preparar meu atendimento', { exact: true })).toHaveCount(0);
    await expect(catalog.getByRole('button', { name: 'Preparar atendimento seguro' })).toHaveCount(
      0,
    );
    await expect(catalog).toContainText(`Versão ativa: ${second}`);

    await catalog.getByRole('button', { name: `Editar ${carpet}` }).click();
    const editor = page.getByRole('dialog', { name: 'Editar serviço' });
    await expect(editor.getByLabel('Nome do serviço')).toHaveValue(carpet);
    await editor.getByLabel('Preço em reais', { exact: true }).fill('180');
    await editor.getByRole('button', { name: 'Salvar serviço' }).click();
    await expect(list.getByRole('listitem').filter({ hasText: carpet })).toContainText('180,00');
    await catalog.getByRole('button', { name: `Remover ${carpet}` }).click();
    await page
      .getByRole('dialog', { name: `Remover "${carpet}"?` })
      .getByRole('button', { name: 'Remover', exact: true })
      .click();
    await expect(list).not.toContainText(carpet);
    await catalog.getByRole('button', { name: 'Descartar alterações' }).click();
    await expect(list.getByRole('listitem').filter({ hasText: carpet })).toContainText('150,00');
    await expect(catalog.getByText('Alterações ainda não publicadas')).toHaveCount(0);
    const history = catalog.getByRole('region', { name: 'Histórico do catálogo' });
    await expect(
      history.getByRole('option', { name: new RegExp(`^Versão ${first} `) }),
    ).toHaveCount(1);

    const active = (await (
      await page.request.get('http://localhost:3001/api/settings/assistant/catalog')
    ).json()) as { version: number; entries: Array<{ name: string; priceCents: number | null }> };
    expect(active.version).toBe(second);
    expect(active.entries).toContainEqual(
      expect.objectContaining({ name: carpet, priceCents: 15000 }),
    );
  } finally {
    await publishSharedAssistantConfiguration(pool, tenantId, e2eCompleteCompanyConfiguration);
    if (catalogBefore) {
      if (catalogBefore.active === null) {
        await pool.query('DELETE FROM assistant_catalog_active WHERE tenant_id = $1', [tenantId]);
      } else {
        await pool.query('UPDATE assistant_catalog_active SET version = $2 WHERE tenant_id = $1', [
          tenantId,
          catalogBefore.active,
        ]);
      }
      await pool.query(
        'DELETE FROM assistant_catalog_versions WHERE tenant_id = $1 AND version > $2',
        [tenantId, catalogBefore.latest],
      );
    }
    await pool.end();
  }
});

test('Meu Assistente tab shows the active version, the publisher and an open button', async ({
  page,
}) => {
  await signIn(page);
  const active = (await (
    await page.request.get('http://localhost:3001/api/settings/assistant')
  ).json()) as {
    publishedVersion: number;
    publishedProfile: { assistantName: string; publishedBy: string };
  };
  expect(active.publishedVersion).toBeGreaterThan(0);
  await openProfile(page);
  await openTab(page, 'Meu Assistente');
  const tab = page.getByRole('region', { name: 'Versão publicada' });
  await expect(tab).toContainText(`Versão ${active.publishedVersion} ativa no WhatsApp`);
  await expect(tab).toContainText(/Versão publicada em \d{2}\/\d{2} às \d{2}:\d{2}/);
  await expect(tab).toContainText('Daniel Prado');
  await expect(tab).not.toContainText('Nenhuma versão publicada ainda');
  await expect(tab).not.toContainText('v0.4-e2e-ticket58');
  await tab.getByRole('link', { name: 'Abrir Meu Assistente' }).click();
  await expect(page).toHaveURL(/#assistente$/);
});

test('Pagamento, Equipe and Assinatura keep their permissions', async ({ page }) => {
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Pagamento');
  await expect(page.getByRole('button', { name: 'Adicionar chave' })).toBeVisible();
  await openTab(page, 'Equipe');
  await expect(page.getByRole('button', { name: 'Gerar convite' })).toBeVisible();
  await openTab(page, 'Assinatura');
  await expect(page.getByRole('region', { name: 'Assinatura' })).toBeVisible();
  await page.context().clearCookies();

  await asMember(async () => {
    await signIn(page, 'e2e-team-member@example.test');
    await openProfile(page);
    await openTab(page, 'Pagamento');
    await expect(
      page.getByText('Somente o proprietário pode alterar as chaves de pagamento.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Adicionar chave' })).toHaveCount(0);
    await openTab(page, 'Equipe');
    await expect(page.getByText('Você não tem permissão para gerenciar a equipe.')).toBeVisible();
    await openTab(page, 'Assinatura');
    await expect(page.getByRole('region', { name: 'Assinatura' })).toHaveCount(0);
    await expect(page.getByText('Somente o proprietário gerencia a assinatura.')).toBeVisible();
  });
});

test('with billing off the Assinatura tab explains it and no panel page calls billing', async ({
  page,
}) => {
  test.skip(process.env.E2E_BILLING_ENABLED === '1', 'the billing-on environment has the route');
  const billingRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/billing/')) billingRequests.push(path);
  });

  await signIn(page);
  for (const path of ['/#hoje', '/#conversas', '/#crm', '/#pendencias', '/#assistente']) {
    await page.goto(path);
    await expect(page.locator('.app-shell')).toBeVisible();
  }
  await openProfile(page);
  await openTab(page, 'Assinatura');

  const panel = page.getByRole('region', { name: 'Assinatura' });
  await expect(panel.getByTestId('ui-empty-state')).toContainText(
    'A assinatura ainda não está disponível nesta conta.',
  );
  await expect(panel).toContainText('Fale com a Pulso');
  await expect(panel).not.toContainText('Nenhuma assinatura ativa');
  await expect(panel).not.toContainText('Assinar o plano');
  await expect(panel.getByLabel('Nome', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Gerar Pix' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(billingRequests).toEqual([]);
});

test('with billing off a failed subscription load offers Tentar de novo', async ({ page }) => {
  test.skip(process.env.E2E_BILLING_ENABLED === '1', 'the billing-on environment has the route');
  await page.route('**/api/setup-assistant', (route) => route.fulfill({ status: 500, body: '' }));
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Assinatura');

  const panel = page.getByRole('region', { name: 'Assinatura' });
  await expect(panel).toContainText('Não foi possível carregar a assinatura.');
  await expect(panel.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();

  await page.unroute('**/api/setup-assistant');
  await panel.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(panel.getByTestId('ui-empty-state')).toContainText(
    'A assinatura ainda não está disponível nesta conta.',
  );
});

test('the alert links /perfil and /conectar open the profile and its WhatsApp tab', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signIn(page);

  await page.goto('/perfil');
  await expect(page.getByRole('heading', { name: 'Perfil da empresa' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Dados' })).toHaveAttribute('aria-selected', 'true');

  await page.goto('/perfil?aba=pagamento');
  // No celular a aba escolhida abre o painel; o painel nomeia a seção.
  await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'tab-pagamento');

  await page.goto('/conectar');
  await expect(page.getByRole('heading', { name: 'Perfil da empresa' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Conexão do WhatsApp' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('every tab has a skeleton, an empty state and a retryable error', async ({ page }) => {
  await signIn(page);

  await page.route('**/api/company-profile', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    try {
      await route.continue();
    } catch {
      // O teste já avançou e desfez a rota; a requisição não precisa mais dele.
    }
  });
  await openProfile(page);
  await expect(
    page.getByRole('tabpanel').getByRole('status', { name: 'Carregando' }).first(),
  ).toBeVisible();
  await page.unroute('**/api/company-profile');

  await page.route('**/api/company-profile', (route) => route.fulfill({ status: 500, body: '' }));
  await openTab(page, 'WhatsApp');
  const tab = page.getByRole('tabpanel');
  await expect(tab.getByTestId('ui-error-state')).toBeVisible();
  await tab.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(tab.getByTestId('ui-error-state')).toBeVisible();
  await page.unroute('**/api/company-profile');

  await page.route('**/api/settings', (route) => route.fulfill({ status: 500, body: '' }));
  await page.reload();
  await openProfile(page);
  for (const name of ['Meu Assistente', 'Pagamento', 'Equipe', 'Privacidade']) {
    await openTab(page, name);
    await expect(tab.getByTestId('ui-error-state')).toBeVisible();
    await expect(tab.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
  }
  await page.unroute('**/api/settings');

  await page.route('**/api/company-profile', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'Robinson & Robinson Tapeçaria',
        address: '',
        phone: '',
        businessHours: [],
        canEdit: true,
        whatsapp: { status: 'not_connected', number: null },
      }),
    }),
  );
  await page.route('**/api/settings', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        canManageTeam: true,
        canManagePaymentMethods: true,
        canEditPaymentNotIdentifiedText: true,
        canRequestPlaybookChange: true,
        viewerPermissions: [],
        whatsapp: { connected: false, integrationCount: 0 },
        paymentMethods: [],
        paymentNotIdentifiedText: '',
        retention: {
          rawMediaDaysAfterOpportunityClose: 0,
          messagesDaysAfterOpportunityClose: 0,
          commercialMemoryMonthsAfterLastActivity: 0,
          technicalLogsDays: 0,
          criticalAuditMonths: 0,
        },
        playbook: null,
        team: [],
        pendingInvites: [],
      }),
    }),
  );
  await page.route('**/api/settings/assistant', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            enabled: true,
            canEdit: false,
            draft: null,
            publishedVersion: 0,
            publishedProfile: null,
            publishedHistory: [],
          }),
        })
      : route.continue(),
  );
  await page.reload();
  await openProfile(page);
  await openTab(page, 'Dados');
  await expect(tab.getByText('Fechado')).toHaveCount(7);
  await openTab(page, 'WhatsApp');
  await expect(tab).toContainText('Nenhum número conectado');
  await openTab(page, 'Meu Assistente');
  await expect(tab.getByTestId('ui-empty-state')).toContainText('Nenhuma versão publicada ainda');
  await openTab(page, 'Pagamento');
  await expect(tab.getByTestId('ui-empty-state')).toContainText('Nenhuma chave Pix cadastrada');
  await openTab(page, 'Equipe');
  await expect(tab).toContainText('Nenhum convite pendente.');
});

test('prints every tab at 390 and 1440 and never scrolls sideways', async ({ page }) => {
  await signIn(page);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openProfile(page);
    for (const name of tabNames) {
      await openTab(page, name);
      await expectNoHorizontalOverflow(page);
      await page.screenshot({
        path: `docs/engineering/evidence/perfil-${name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z]+/g, '-')}-${width}.png`,
        fullPage: true,
        animations: 'disabled',
      });
    }
  }
  for (const width of [320, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await openProfile(page);
    for (const name of tabNames) {
      await openTab(page, name);
      await expectNoHorizontalOverflow(page);
    }
  }
});
