import { mkdirSync } from 'node:fs';
import { Pool } from 'pg';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const robinsonTenantId = '60606060-6060-4060-8060-606060606060';
const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';
const authUrl = process.env.E2E_AUTH_URL ?? 'http://localhost:4010';
const shotsDir =
  'C:/Users/Bryan/Projetos/Modelo-Chat-Bot/.orchestrator/20261217-admin-novo/vf-shots';

async function signInPlatform(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Pulso', exact: true })).toBeVisible();
}

/** Navega pela barra lateral (desktop) ou pela barra inferior (390 px). */
async function openPlatformPage(page: Page, label: string, mobileLabel?: string) {
  const desktop = page
    .getByRole('navigation', { name: 'Páginas', exact: true })
    .getByRole('link', { name: new RegExp(label) })
    .first();
  if (await desktop.isVisible().catch(() => false)) {
    await desktop.click();
    return;
  }
  await page
    .locator('.pa-mobile-navigation a')
    .filter({ hasText: mobileLabel ?? label })
    .first()
    .click();
}

function tenantRow(page: Page, name: string) {
  return page.locator('.pa-trow').filter({ hasText: name });
}

async function openRowMenu(page: Page, name: string) {
  await page.getByRole('button', { name: `Mais ações para ${name}`, exact: true }).click();
}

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

async function verificationCode(request: APIRequestContext, email: string) {
  const response = await request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { code: string | null };
  expect(body.code).toMatch(/^\d{6}$/);
  return body.code!;
}

/** Fluxo novo de criação: passo da empresa, passo do proprietário, envio. */
async function createCompanyViaModal(
  page: Page,
  companyName: string,
  ownerName: string,
  ownerEmail: string,
) {
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Criar empresa', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Nome da empresa').fill(companyName);
  await dialog.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(dialog).toContainText('Passo 2 de 2 · O proprietário');
  await dialog.getByLabel('Nome do proprietário').fill(ownerName);
  await dialog.getByLabel('E-mail').fill(ownerEmail);
  await dialog.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  return dialog;
}

test('platform admin enters one tenant in audited support mode', async ({ page }) => {
  await signInPlatform(page);
  await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toBeVisible();
  await expect(tenantRow(page, 'Outro Tenant')).toBeVisible();

  await page
    .getByRole('row', { name: 'Robinson & Robinson Tapeçaria, ativa. Abrir detalhes', exact: true })
    .click();
  const details = page.getByRole('dialog', { name: 'Detalhes da empresa', exact: true });
  await expect(details).toContainText('Daniel Prado');
  await expect(details).toContainText('Status, proprietário, WhatsApp e informações publicadas.');

  await details.getByRole('button', { name: 'Acessar painel', exact: true }).click();
  const enter = page.getByRole('dialog', { name: 'Entrar como suporte', exact: true });
  await expect(enter).toContainText(
    'Você vai abrir o painel da Robinson & Robinson Tapeçaria como suporte.',
  );
  await enter.getByRole('button', { name: 'Abrir painel', exact: true }).click();

  await expect(page.getByText(/Admin Pulso.*Robinson & Robinson Tapeçaria/)).toBeVisible();
  await expect(
    page.locator('.support-banner').getByText('Admin Pulso', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Conta de Admin Pulso', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: 'Pulso', exact: true })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Contato Outro Tenant')).toHaveCount(0);

  await page.getByRole('button', { name: 'Sair do modo suporte', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
});

test('the profile menu signs out so another account can sign in', async ({ page }) => {
  await signInPlatform(page);
  await page.getByRole('button', { name: /^Acessar painel.*Robinson/ }).click();
  await expect(page.locator('.support-banner')).toBeVisible();

  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Sair da conta', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('pulso-support-tenant'))).toBeNull();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();

  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.support-banner')).toHaveCount(0);

  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Sair da conta', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
  await signInPlatform(page);
});

test('o menu do perfil da administração abre Minha conta e Sair da conta', async ({ page }) => {
  await signInPlatform(page);

  await page.getByRole('button', { name: 'Menu do perfil', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Minha conta', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Sair da conta', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Menu do perfil', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Minha conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Minha conta', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Voltar ao painel', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Menu do perfil', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sair da conta', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
});

test('the profile menu stays visible and usable on narrower screens', async ({ page }) => {
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
    ).toBeVisible();

    const accountButton = page.getByRole('button', { name: /^Conta de / });
    await expect(accountButton).toBeVisible();
    await accountButton.click();
    await page.getByRole('menuitem', { name: 'Sair da conta', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
  }
});

test('founder switches to their own company with OWNER access and returns to platform', async ({
  page,
}) => {
  await signInPlatform(page);
  await page
    .getByRole('button', { name: 'Acessar painel Empresa do fundador', exact: true })
    .click();
  await expect(page.locator('.support-banner')).toHaveCount(0);
  await expect(page.locator('.app-header')).toContainText('Empresa do fundador');
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Meu Assistente', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Configuradora do assistente', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Voltar à administração', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
});

test('Meu Assistente explains permission denial instead of appearing blank in support mode', async ({
  page,
}) => {
  await signInPlatform(page);
  await page.getByRole('button', { name: /^Acessar painel.*Robinson/ }).click();
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Este acesso não tem permissão para configurar a IA.',
  );
  await expect(
    page.getByRole('button', { name: 'Sair do modo suporte', exact: true }),
  ).toBeVisible();
});

test('platform admin suspends a tenant and the owner sees the suspended state until reactivation', async ({
  page,
}) => {
  await signInPlatform(page);

  async function suspendRobinson() {
    await openRowMenu(page, 'Robinson & Robinson Tapeçaria');
    await page.getByRole('menuitem', { name: 'Suspender empresa', exact: true }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Suspender Robinson & Robinson Tapeçaria?',
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('A empresa perde o acesso à Pulso até você reativar.');
    await dialog.getByRole('button', { name: 'Suspender empresa', exact: true }).click();
    await expect(page.getByText('Robinson & Robinson Tapeçaria foi suspensa.')).toBeVisible();
  }

  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await suspendRobinson();

    // Desfazer do aviso reativa na hora, pela mesma rota de reativação.
    await page.getByRole('button', { name: 'Desfazer', exact: true }).click();
    await expect(page.getByText('Robinson & Robinson Tapeçaria foi reativada.')).toBeVisible();
    await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toContainText('Ativa');

    await suspendRobinson();

    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(
      page.getByRole('heading', {
        name: 'Acesso operacional temporariamente suspenso',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText('Robinson & Robinson Tapeçaria')).toBeVisible();

    await page.context().clearCookies();
    await signInPlatform(page);
    await openRowMenu(page, 'Robinson & Robinson Tapeçaria');
    await page.getByRole('menuitem', { name: 'Reativar empresa', exact: true }).click();
    await expect(page.getByText('Robinson & Robinson Tapeçaria foi reativada.')).toBeVisible();
    await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toContainText('Ativa');
  } finally {
    // Suspender a Robinson derruba a suíte inteira: reativa no banco mesmo
    // se uma asserção falhar no meio, sem depender da tela da plataforma.
    try {
      await pool.query(`UPDATE tenants SET operational_status = 'ACTIVE' WHERE id = $1`, [
        robinsonTenantId,
      ]);
    } finally {
      await pool.end();
    }
  }
});

test('platform admin creates a tenant and the invited owner activates access', async ({
  page,
  request,
}) => {
  const ownerEmail = 'owner-invite-e2e@example.test';
  await signInPlatform(page);

  const dialog = await createCompanyViaModal(page, 'Cliente Novo E2E', 'Maria Silva', ownerEmail);
  await expect(dialog.getByText('Empresa criada e convite do proprietário enviado.')).toBeVisible();
  await dialog
    .locator('.pa-modal-foot')
    .getByRole('button', { name: 'Fechar', exact: true })
    .click();
  await expect(tenantRow(page, 'Cliente Novo E2E')).toBeVisible();

  const inviteUrl = await capturedInviteUrl(request, ownerEmail);
  await page.goto(inviteUrl);
  await expect(page.getByText('Você foi convidado para acessar Cliente Novo E2E')).toBeVisible();
  await page.getByLabel('Nome').fill('Maria Silva');
  await page.getByLabel('Criar senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Criar acesso', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${ownerEmail}`)).toBeVisible();
  await page.getByLabel('Código').fill(await verificationCode(request, ownerEmail));
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Cliente Novo E2E', exact: true })).toBeVisible();
});

test('criação com link manual mostra o link do convite para copiar', async ({ page }) => {
  await signInPlatform(page);

  await page.route('**/api/platform/tenants', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          tenant: {
            id: '99999999-9999-4999-8999-999999999999',
            slug: 'empresa-manual-e2e',
            name: 'Empresa Manual E2E',
            operationalStatus: 'ACTIVE',
          },
          ownerInvite: { id: 'invite-manual-e2e' },
          delivery: { mode: 'manual', url: 'http://localhost:5173/convite/manual-e2e' },
        }),
      });
      return;
    }
    await route.continue();
  });

  const dialog = await createCompanyViaModal(
    page,
    'Empresa Manual E2E',
    'Otávio Manual',
    'manual-e2e@example.test',
  );
  await expect(
    dialog.getByText('Empresa criada. Copie o link abaixo e envie ao proprietário.'),
  ).toBeVisible();
  await expect(dialog.locator('code')).toHaveText('http://localhost:5173/convite/manual-e2e');
  await dialog.getByRole('button', { name: 'Copiar', exact: true }).click();
  await dialog
    .locator('.pa-modal-foot')
    .getByRole('button', { name: 'Fechar', exact: true })
    .click();
});

test('criar empresa com segmento, WhatsApp do dono e cobrança escolhida', async ({ page }) => {
  await signInPlatform(page);

  // Isenta, com segmento e WhatsApp brasileiro do proprietário.
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).first().click();
  const exemptDialog = page.getByRole('dialog', { name: 'Criar empresa', exact: true });
  await expect(exemptDialog).toBeVisible();
  await exemptDialog.getByLabel('Nome da empresa').fill('Empresa Segmento E2E');
  await exemptDialog.getByLabel(/^Segmento/).fill('Estética');
  await exemptDialog.locator('label').filter({ hasText: 'Não paga a Pulso' }).click();
  await expect(exemptDialog.getByRole('radio', { name: /^Isenta/ })).toBeChecked();
  await exemptDialog.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(exemptDialog).toContainText('Passo 2 de 2 · O proprietário');
  await exemptDialog.getByLabel('Nome do proprietário').fill('Dona Segmento');
  await exemptDialog.getByLabel('E-mail').fill('segmento-e2e@example.test');
  await exemptDialog.getByLabel(/^WhatsApp/).fill('(11) 99000-1234');
  await exemptDialog.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(
    exemptDialog.getByText('Empresa criada e convite do proprietário enviado.'),
  ).toBeVisible();
  await exemptDialog
    .locator('.pa-modal-foot')
    .getByRole('button', { name: 'Fechar', exact: true })
    .click();

  await expect(tenantRow(page, 'Empresa Segmento E2E')).toContainText('Isenta de cobrança');

  await tenantRow(page, 'Empresa Segmento E2E').click();
  const details = page.getByRole('dialog', { name: 'Detalhes da empresa', exact: true });
  await expect(details).toBeVisible();
  await expect(details).toContainText('Estética');
  await expect(details).toContainText('WhatsApp do proprietário');
  await expect(details).toContainText('+55 (11) 99000-1234');
  const conversa = details.getByRole('link', { name: 'Abrir conversa', exact: true });
  await expect(conversa).toHaveAttribute('href', 'https://wa.me/5511990001234');
  await expect(conversa).toHaveAttribute('target', '_blank');

  // O segmento é editável inline no detalhe e o valor novo fica na tela.
  await details.getByRole('button', { name: 'Editar segmento', exact: true }).click();
  await details.getByLabel('Segmento', { exact: true }).fill('Estética e bem-estar');
  await details.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(details).toContainText('Estética e bem-estar');
  await details.getByRole('button', { name: 'Fechar', exact: true }).click();
  await expect(details).toHaveCount(0);

  // Teste de 7 dias é a pré-seleção: sem tocar nos cartões, a lista já mostra a contagem.
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).first().click();
  const trialDialog = page.getByRole('dialog', { name: 'Criar empresa', exact: true });
  await trialDialog.getByLabel('Nome da empresa').fill('Empresa Teste E2E');
  await expect(trialDialog.getByRole('radio', { name: /^Teste de 7 dias/ })).toBeChecked();
  await trialDialog.getByRole('button', { name: 'Continuar', exact: true }).click();
  await trialDialog.getByLabel('Nome do proprietário').fill('Dono Teste');
  await trialDialog.getByLabel('E-mail').fill('teste-gratis-e2e@example.test');
  await trialDialog.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(
    trialDialog.getByText('Empresa criada e convite do proprietário enviado.'),
  ).toBeVisible();
  await trialDialog
    .locator('.pa-modal-foot')
    .getByRole('button', { name: 'Fechar', exact: true })
    .click();

  await expect(tenantRow(page, 'Empresa Teste E2E')).toContainText('Teste grátis · faltam 7 dias');
});

test('renovar e revogar o convite pendente do proprietário', async ({ page }) => {
  await signInPlatform(page);

  const dialog = await createCompanyViaModal(
    page,
    'Empresa Convite E2E',
    'Paulo Convite',
    'convite-renovar-e2e@example.test',
  );
  await expect(dialog.getByText('Empresa criada e convite do proprietário enviado.')).toBeVisible();
  await dialog
    .locator('.pa-modal-foot')
    .getByRole('button', { name: 'Fechar', exact: true })
    .click();
  await expect(tenantRow(page, 'Empresa Convite E2E')).toContainText('Convite pendente');

  await openRowMenu(page, 'Empresa Convite E2E');
  await page.getByRole('menuitem', { name: 'Renovar convite', exact: true }).click();
  await expect(page.getByText('Convite reenviado.')).toBeVisible();

  await page
    .getByRole('row', { name: 'Empresa Convite E2E, ativa. Abrir detalhes', exact: true })
    .click();
  const details = page.getByRole('dialog', { name: 'Detalhes da empresa', exact: true });
  await expect(details).toContainText('Convite do proprietário');
  await details.getByRole('button', { name: 'Revogar convite', exact: true }).click();
  await expect(page.getByText('Convite revogado.')).toBeVisible();
  await expect(tenantRow(page, 'Empresa Convite E2E')).not.toContainText('Convite pendente');
});

test('busca por nome e ID, filtros e ordenação da lista de empresas', async ({ page }) => {
  await signInPlatform(page);
  const search = page.getByPlaceholder('Empresa, proprietário ou ID');

  await search.fill('Outro Tenant');
  await expect(tenantRow(page, 'Outro Tenant')).toBeVisible();
  await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toHaveCount(0);

  await search.fill('e2e-robinson');
  await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toBeVisible();
  await expect(tenantRow(page, 'Outro Tenant')).toHaveCount(0);

  await search.fill('nada-aqui-xyz');
  await expect(page.getByText('Nenhuma empresa com esse filtro')).toBeVisible();
  await expect(page.getByText('Nada encontrado para “nada-aqui-xyz”.')).toBeVisible();
  await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
  await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toBeVisible();

  await page
    .getByRole('group', { name: 'Filtrar', exact: true })
    .getByRole('button', { name: /^Suspensas/ })
    .click();
  await expect(page.getByText('Nenhuma empresa com esse filtro')).toBeVisible();
  await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toHaveCount(0);
  await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
  await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toBeVisible();

  await page.getByLabel('Ordenar').selectOption('nome');
  await expect
    .poll(async () =>
      page.locator('.pa-trow').evaluateAll((rows) => {
        const texts = rows.map((row) => row.textContent ?? '');
        const outro = texts.findIndex((text) => text.includes('Outro Tenant'));
        const robinson = texts.findIndex((text) => text.includes('Robinson & Robinson'));
        return outro >= 0 && robinson >= 0 && outro < robinson;
      }),
    )
    .toBe(true);
});

test('failed support session validation keeps platform context and restores controls', async ({
  page,
}) => {
  await signInPlatform(page);

  let failNextMe = false;
  await page.route('**/api/me', async (route) => {
    if (failNextMe) {
      failNextMe = false;
      await route.abort('failed');
      return;
    }
    await route.continue();
  });

  failNextMe = true;
  await page.getByRole('button', { name: /^Acessar painel.*Robinson/ }).click();

  await expect(
    page.getByText('Não foi possível acessar o painel desta empresa. Tente novamente.'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Acessar painel.*Robinson/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Acessar painel.*Outro Tenant/ })).toBeEnabled();
  expect(
    await page.evaluate(() => window.sessionStorage.getItem('pulso-support-tenant')),
  ).toBeNull();
});

test('support entry is exclusive while tenant validation is pending', async ({ page }) => {
  await signInPlatform(page);

  let releaseMe!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseMe = resolve;
  });
  let intercepted!: () => void;
  const interceptedMe = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  let holdNextMe = false;

  await page.route('**/api/me', async (route) => {
    if (holdNextMe) {
      holdNextMe = false;
      intercepted();
      await release;
    }
    await route.continue();
  });

  holdNextMe = true;
  await page
    .getByRole('button', { name: /^Acessar painel.*Robinson/ })
    .click({ noWaitAfter: true });
  await interceptedMe;

  await expect(page.getByRole('button', { name: /^Acessar painel.*Outro Tenant/ })).toBeDisabled();
  releaseMe();

  await expect(page.locator('.support-banner')).toContainText('Robinson & Robinson Tapeçaria');
  await expect
    .poll(() => page.evaluate(() => window.sessionStorage.getItem('pulso-support-tenant')))
    .not.toBeNull();
});

test('platform admin exempts a company and removing the exemption opens the 5-day grace', async ({
  page,
}) => {
  await signInPlatform(page);

  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await openRowMenu(page, 'Robinson & Robinson Tapeçaria');
    await page.getByRole('menuitem', { name: 'Isentar de cobrança', exact: true }).click();
    const enableDialog = page.getByRole('dialog', { name: 'Isentar de cobrança?', exact: true });
    await expect(enableDialog).toBeVisible();
    await enableDialog.getByRole('button', { name: 'Isentar de cobrança', exact: true }).click();
    await expect(
      page.getByText('Robinson & Robinson Tapeçaria está isenta de cobrança.'),
    ).toBeVisible();
    await expect(
      tenantRow(page, 'Robinson & Robinson Tapeçaria').getByText('Isenta', { exact: true }),
    ).toBeVisible();
    await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toContainText(
      'Isenta de cobrança',
    );

    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();
    await page.goto('/#perfil/assinatura');
    const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
    await expect(panel.getByTestId('trial-status')).toContainText('Isenta de cobrança');
    await expect(panel.getByTestId('trial-status')).not.toContainText('Teste grátis');
    await expect(panel.getByRole('button', { name: /^Assinar/ })).toHaveCount(0);

    await page.context().clearCookies();
    await signInPlatform(page);
    await openRowMenu(page, 'Robinson & Robinson Tapeçaria');
    await page.getByRole('menuitem', { name: 'Remover isenção', exact: true }).click();
    const removeDialog = page.getByRole('dialog', { name: 'Remover a isenção?', exact: true });
    await expect(removeDialog).toBeVisible();
    await expect(removeDialog).toContainText(
      'Robinson & Robinson Tapeçaria volta a ter cobrança normal. A empresa ganha 5 dias de tolerância para assinar antes de a IA pausar.',
    );
    await removeDialog.getByRole('button', { name: 'Remover isenção', exact: true }).click();
    await expect(
      page.getByText('Robinson & Robinson Tapeçaria não está mais isenta de cobrança.'),
    ).toBeVisible();
    await expect(
      tenantRow(page, 'Robinson & Robinson Tapeçaria').getByText('Isenta', { exact: true }),
    ).toHaveCount(0);
    await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toContainText(
      'Pagamento pendente',
    );

    // Na tolerância dos 5 dias a empresa continua usando o painel normalmente.
    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.app-header')).toBeVisible();
  } finally {
    // Isenção esquecida muda o comportamento dos testes de assinatura
    // seguintes: desliga no banco mesmo se uma asserção falhar no meio.
    try {
      await pool.query(
        `UPDATE tenants
         SET billing_exempt = false, billing_exempt_changed_at = NULL,
             billing_exempt_changed_by = NULL, billing_exempt_grace_ends_at = NULL
         WHERE id = $1`,
        [robinsonTenantId],
      );
    } finally {
      await pool.end();
    }
  }
});

test('a coluna Cobrança mostra o estado real e a atenção inclui a cobrança atrasada', async ({
  page,
}) => {
  const billingTenants = [
    {
      id: '60606060-6060-4060-8060-6060606060b1',
      slug: 'cobranca-teste-e2e',
      name: 'Empresa Cobrança Teste E2E',
    },
    {
      id: '60606060-6060-4060-8060-6060606060b2',
      slug: 'cobranca-pendente-e2e',
      name: 'Empresa Cobrança Pendente E2E',
    },
    {
      id: '60606060-6060-4060-8060-6060606060b3',
      slug: 'cobranca-pausada-e2e',
      name: 'Empresa Cobrança Pausada E2E',
    },
  ];
  const billingIds = billingTenants.map((tenant) => tenant.id);
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });

  async function cleanupBillingTenants() {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Playbook publicado é imutável: o trigger sai só dentro desta limpeza.
      await client.query(
        'ALTER TABLE playbook_versions DISABLE TRIGGER playbook_versions_immutable',
      );
      await client.query(`DELETE FROM billing_subscriptions WHERE tenant_id = ANY($1::uuid[])`, [
        billingIds,
      ]);
      await client.query(`DELETE FROM whatsapp_integrations WHERE tenant_id = ANY($1::uuid[])`, [
        billingIds,
      ]);
      await client.query(`DELETE FROM active_playbooks WHERE tenant_id = ANY($1::uuid[])`, [
        billingIds,
      ]);
      await client.query(`DELETE FROM playbook_versions WHERE tenant_id = ANY($1::uuid[])`, [
        billingIds,
      ]);
      await client.query(`DELETE FROM memberships WHERE tenant_id = ANY($1::uuid[])`, [billingIds]);
      await client.query(`DELETE FROM tenants WHERE id = ANY($1::uuid[])`, [billingIds]);
      await client.query(
        'ALTER TABLE playbook_versions ENABLE TRIGGER playbook_versions_immutable',
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  try {
    await cleanupBillingTenants();
    // Empresas sem nenhum outro problema: só a cobrança decide a atenção.
    // Um identity só pode ser dono ativo de uma empresa, então cada uma ganha o seu.
    for (const tenant of billingTenants) {
      await pool.query(
        `INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name`,
        [tenant.id, tenant.slug, tenant.name],
      );
      await pool.query(
        `INSERT INTO admin_identities (auth_subject, email, display_name)
         VALUES ($1, $2, 'Dono Cobrança E2E') ON CONFLICT (auth_subject) DO NOTHING`,
        [`auth-${tenant.slug}`, `${tenant.slug}@example.test`],
      );
      await pool.query(
        `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
         VALUES ($1, $2, 'OWNER', true)
         ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
        [tenant.id, `auth-${tenant.slug}`],
      );
      await pool.query(
        `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
         VALUES ($1, $2) ON CONFLICT (phone_number_id) DO NOTHING`,
        [tenant.id, `phone-${tenant.slug}`],
      );
      const playbook = await pool.query<{ id: string }>(
        `INSERT INTO playbook_versions (tenant_id, version, content_markdown, content_sha256, source_refs, published_by)
         VALUES ($1, 'v-cobranca-e2e', '# Playbook E2E', $2, '["catalogo-aprovado"]'::jsonb, 'pulso-e2e')
         ON CONFLICT (tenant_id, version) DO NOTHING RETURNING id`,
        [tenant.id, `hash-${tenant.slug}`],
      );
      const playbookId =
        playbook.rows[0]?.id ??
        (
          await pool.query<{ id: string }>(
            `SELECT id FROM playbook_versions WHERE tenant_id = $1 AND version = 'v-cobranca-e2e'`,
            [tenant.id],
          )
        ).rows[0]!.id;
      await pool.query(
        `INSERT INTO active_playbooks (tenant_id, playbook_version_id) VALUES ($1, $2)
         ON CONFLICT (tenant_id) DO UPDATE SET playbook_version_id = EXCLUDED.playbook_version_id`,
        [tenant.id, playbookId],
      );
    }
    // Teste grátis começado há 2 dias: faltam 5.
    await pool.query(
      `UPDATE tenants SET trial_eligible = true, trial_started_at = now() - interval '2 days'
       WHERE id = $1`,
      [billingTenants[0].id],
    );
    // Período vencido há 2 dias, ainda na tolerância: pagamento pendente.
    await pool.query(
      `INSERT INTO billing_subscriptions (tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end)
       VALUES ($1, 'pix', 'pending', 'plano-mensal', 19900, 'cobranca-e2e-pendente', now() - interval '2 days')`,
      [billingTenants[1].id],
    );
    // Assinatura pausada pelo atraso além da tolerância.
    await pool.query(
      `INSERT INTO billing_subscriptions (tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end)
       VALUES ($1, 'pix', 'paused', 'plano-mensal', 19900, 'cobranca-e2e-pausada', now() - interval '10 days')`,
      [billingTenants[2].id],
    );

    await signInPlatform(page);
    await expect(tenantRow(page, billingTenants[0].name)).toContainText(
      /Teste grátis · faltam \d+ dias/,
    );
    await expect(tenantRow(page, billingTenants[1].name)).toContainText('Pagamento pendente');
    await expect(tenantRow(page, billingTenants[2].name)).toContainText('IA pausada por atraso');
    await expect(
      tenantRow(page, billingTenants[1].name).locator('.ui-badge[data-tone="warning"]'),
    ).toContainText('Pagamento pendente');
    await expect(
      tenantRow(page, billingTenants[2].name).locator('.ui-badge[data-tone="danger"]'),
    ).toContainText('IA pausada por atraso');

    await page
      .getByRole('group', { name: 'Filtrar', exact: true })
      .getByRole('button', { name: /^Precisam de atenção/ })
      .click();
    await expect(tenantRow(page, billingTenants[1].name)).toBeVisible();
    await expect(tenantRow(page, billingTenants[2].name)).toBeVisible();
    await expect(tenantRow(page, billingTenants[0].name)).toHaveCount(0);
  } finally {
    try {
      await cleanupBillingTenants();
      await pool.query(`DELETE FROM admin_identities WHERE auth_subject LIKE 'auth-cobranca-%'`);
    } finally {
      await pool.end();
    }
  }
});

test('orçamento de IA lista empresas por uso do teto e edita teto e padrão', async ({ page }) => {
  const outroTenantId = '60606060-6060-4060-8060-606060606061';
  const budgetTenantIds = [robinsonTenantId, outroTenantId];
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });

  async function cleanupBudgetSeed() {
    await pool.query(`DELETE FROM ai_usage_calls WHERE tenant_id = ANY($1::uuid[])`, [
      budgetTenantIds,
    ]);
    await pool.query(`DELETE FROM ai_usage_policies WHERE tenant_id = ANY($1::uuid[])`, [
      budgetTenantIds,
    ]);
    await pool.query(
      `UPDATE platform_settings SET value_micro_usd = 10000000
       WHERE key = 'ai_default_cap_micro_usd'`,
    );
  }

  try {
    await cleanupBudgetSeed();
    // Robinson gastou US$ 8,50 de um teto de US$ 10 (85%); Outro, US$ 2 de US$ 10 (20%).
    await pool.query(
      `INSERT INTO ai_usage_policies (tenant_id, monthly_cap_micro_usd, revision)
       VALUES ($1, 10000000, 1), ($2, 10000000, 1)
       ON CONFLICT (tenant_id) DO UPDATE
         SET monthly_cap_micro_usd = EXCLUDED.monthly_cap_micro_usd,
             revision = EXCLUDED.revision`,
      budgetTenantIds,
    );
    await pool.query(
      `INSERT INTO ai_usage_calls
         (id, tenant_id, period_start, source, model, status, started_at, finished_at, cost_micro_usd)
       VALUES
         (gen_random_uuid(), $1,
          (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'))::date,
          'SALES', 'e2e-model', 'SUCCEEDED', now(), now(), 8500000),
         (gen_random_uuid(), $2,
          (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'))::date,
          'SALES', 'e2e-model', 'SUCCEEDED', now(), now(), 2000000)`,
      budgetTenantIds,
    );

    await signInPlatform(page);
    await expect(page.locator('.pa-budget-prev')).toHaveCount(0);
    await openPlatformPage(page, 'Orçamento de IA', 'Orçamento');
    await expect(
      page.getByRole('heading', { name: 'Orçamento de IA', exact: true, level: 1 }),
    ).toBeVisible();
    await expect(page.getByText('Gasto da plataforma no mês', { exact: true })).toBeVisible();
    await expect(page.locator('.pa-health')).toContainText('Teto padrão para empresas novas');
    await expect(page.locator('.pa-health')).toContainText('US$ 10,00');

    const robinsonBudgetRow = page
      .locator('.pa-budget-row')
      .filter({ hasText: 'Robinson & Robinson Tapeçaria' });
    const outroBudgetRow = page.locator('.pa-budget-row').filter({ hasText: 'Outro Tenant' });
    await expect(robinsonBudgetRow).toContainText('US$ 8,50');
    await expect(robinsonBudgetRow).toContainText('US$ 10,00');
    await expect(robinsonBudgetRow).toContainText('85%');
    await expect(outroBudgetRow).toContainText('US$ 2,00');
    await expect(outroBudgetRow).toContainText('20%');
    // Ordenado por quem está mais perto do teto: Robinson (85%) antes de Outro (20%).
    await expect
      .poll(async () =>
        page.locator('.pa-budget-row').evaluateAll((rows) => {
          const texts = rows.map((row) => row.textContent ?? '');
          const robinsonIndex = texts.findIndex((text) =>
            text.includes('Robinson & Robinson Tapeçaria'),
          );
          const outroIndex = texts.findIndex((text) => text.includes('Outro Tenant'));
          return robinsonIndex >= 0 && outroIndex >= 0 && robinsonIndex < outroIndex;
        }),
      )
      .toBe(true);

    // Edição inline do teto de Outro: US$ 10 → US$ 4, e o percentual vira 50%.
    await outroBudgetRow
      .getByRole('button', { name: 'Alterar teto de Outro Tenant', exact: true })
      .click();
    await outroBudgetRow.getByLabel('Teto de Outro Tenant em US$', { exact: true }).fill('4,00');
    await outroBudgetRow.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(outroBudgetRow).toContainText('US$ 4,00');
    await expect(outroBudgetRow).toContainText('50%');

    // Teto padrão editável no cartão do topo.
    await page
      .getByRole('button', { name: 'Alterar teto padrão para empresas novas', exact: true })
      .click();
    await page.getByLabel('Teto padrão para empresas novas em US$', { exact: true }).fill('15,00');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(page.locator('.pa-health')).toContainText('US$ 15,00');
    await expect(
      page.getByText('Vale só para empresas criadas depois.', { exact: true }),
    ).toBeVisible();

    // Robinson segue em 85% do teto: aparece em Precisam de atenção.
    await openPlatformPage(page, 'Empresas');
    await page
      .getByRole('group', { name: 'Filtrar', exact: true })
      .getByRole('button', { name: /^Precisam de atenção/ })
      .click();
    await expect(tenantRow(page, 'Robinson & Robinson Tapeçaria')).toBeVisible();
  } finally {
    try {
      await cleanupBudgetSeed();
    } finally {
      await pool.end();
    }
  }
});

test('expired platform session cannot be restored by delayed support validation', async ({
  page,
}) => {
  await signInPlatform(page);

  let releaseSupportMe!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseSupportMe = resolve;
  });
  let supportMeIntercepted!: () => void;
  const intercepted = new Promise<void>((resolve) => {
    supportMeIntercepted = resolve;
  });
  let holdNextMe = false;

  await page.route('**/api/me', async (route) => {
    if (holdNextMe) {
      holdNextMe = false;
      supportMeIntercepted();
      await release;
    }
    await route.continue();
  });

  holdNextMe = true;
  await page
    .getByRole('button', { name: /^Acessar painel.*Robinson/ })
    .click({ noWaitAfter: true });
  await intercepted;

  await page.route('**/api/platform/tenants', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":"session_expired"}',
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole('button', { name: 'Criar empresa', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Criar empresa', exact: true });
  await dialog.getByLabel('Nome da empresa').fill('Expiração E2E');
  await dialog.getByRole('button', { name: 'Continuar', exact: true }).click();
  await dialog.getByLabel('Nome do proprietário').fill('Teste Expiração');
  await dialog.getByLabel('E-mail').fill('expired-session-e2e@example.test');
  await dialog.getByRole('button', { name: 'Criar empresa', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
  releaseSupportMe();
  await page.waitForTimeout(400);

  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.app-header')).toHaveCount(0);
  expect(
    await page.evaluate(() => window.sessionStorage.getItem('pulso-support-tenant')),
  ).toBeNull();
});

test('captura as quatro páginas em 1440 e 390 px sem rolagem horizontal', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(shotsDir, { recursive: true });
  await signInPlatform(page);

  const pages: Array<{ key: string; label: string; mobileLabel: string }> = [
    { key: 'empresas', label: 'Empresas', mobileLabel: 'Empresas' },
    { key: 'kapso', label: 'Contas Kapso', mobileLabel: 'Contas' },
    { key: 'falhas', label: 'Conexões com falha', mobileLabel: 'Conexões' },
    { key: 'orcamento', label: 'Orçamento de IA', mobileLabel: 'Orçamento' },
  ];

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const { key, label, mobileLabel } of pages) {
      await openPlatformPage(page, label, mobileLabel);
      await expect(page.getByRole('heading', { name: label, level: 1, exact: true })).toBeVisible();
      await page.waitForTimeout(500);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${label} em ${width}px sem rolagem horizontal`).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: `${shotsDir}/${key}-${width}.png`,
        fullPage: true,
        animations: 'disabled',
      });
    }

    // Modais e menu na mesma largura, para comparar com as telas do desenho.
    const modalShot = async (name: string) => {
      await page.waitForTimeout(400);
      await page.screenshot({
        path: `${shotsDir}/${name}-${width}.png`,
        fullPage: false,
        animations: 'disabled',
      });
    };

    await openPlatformPage(page, 'Empresas', 'Empresas');
    await tenantRow(page, 'Robinson & Robinson Tapeçaria').click();
    const details = page.getByRole('dialog', { name: 'Detalhes da empresa', exact: true });
    await expect(details).toBeVisible();
    await modalShot('detalhes');

    await details.getByRole('button', { name: 'Acessar painel', exact: true }).click();
    const enterSupport = page.getByRole('dialog', { name: 'Entrar como suporte', exact: true });
    await expect(enterSupport).toBeVisible();
    await modalShot('entrar-suporte');
    await enterSupport.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await openRowMenu(page, 'Robinson & Robinson Tapeçaria');
    await page.getByRole('menuitem', { name: 'Suspender empresa', exact: true }).click();
    const suspend = page.getByRole('dialog', {
      name: 'Suspender Robinson & Robinson Tapeçaria?',
      exact: true,
    });
    await expect(suspend).toBeVisible();
    await modalShot('suspender');
    await suspend.getByRole('button', { name: 'Cancelar', exact: true }).click();

    const profileMenu = page.getByRole('button', { name: 'Menu do perfil', exact: true });
    await profileMenu.click();
    await expect(page.getByRole('menuitem', { name: 'Minha conta', exact: true })).toBeVisible();
    await modalShot('menu-perfil');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Criar empresa', exact: true }).first().click();
    const create = page.getByRole('dialog', { name: 'Criar empresa', exact: true });
    await expect(create).toBeVisible();
    await modalShot('criar-empresa-passo1');
    await create.getByLabel('Nome da empresa').fill(`Empresa Shot VF ${width}`);
    await create.getByRole('button', { name: 'Continuar', exact: true }).click();
    await expect(create).toContainText('Passo 2 de 2 · O proprietário');
    await modalShot('criar-empresa-passo2');
    await create.getByLabel('Nome do proprietário').fill('Dono Shot VF');
    await create.getByLabel('E-mail').fill(`shot-vf-${width}@example.test`);
    await create.getByRole('button', { name: 'Criar empresa', exact: true }).click();
    await expect(create).toContainText('Empresa criada');
    await modalShot('empresa-criada');
    await create.getByText('Fechar', { exact: true }).click();

    await openPlatformPage(page, 'Contas Kapso', 'Contas');
    await page.getByRole('button', { name: 'Adicionar conta', exact: true }).click();
    const addKapso = page.getByRole('dialog', { name: 'Adicionar conta Kapso', exact: true });
    await expect(addKapso).toBeVisible();
    await modalShot('adicionar-kapso');
    await addKapso.getByRole('button', { name: 'Cancelar', exact: true }).click();
  }
});
