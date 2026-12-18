import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const api = 'http://localhost:3001';
const authUrl = 'http://localhost:4010';
const settings = `${api}/api/settings/assistant`;
const configurator = `${settings}/configurator`;
const password = 'segredo-preserva';
const businessSummary = 'Treinamento de segurança do trabalho para empresas.';
const objectiveText = 'Explicar o treinamento e coletar os dados do time.';
const instructionsText = 'Atenda de forma objetiva, sem prometer condições fora da política.';
const requiredCustomerData = 'Quantidade de pessoas e cidade.';
const handoffRules = 'Chamar uma pessoa quando o cliente pedir desconto.';

let pool: Pool;
let tenantId = '';
let companyName = '';

async function createSignupCompany(page: Page) {
  const email = `assistente-preserva-${Date.now()}@example.test`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.getByLabel('Seu nome').fill('Dona Preserva');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  const codeResponse = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const { code } = (await codeResponse.json()) as { code: string | null };
  if (!code) throw new Error(`signup code missing for ${email}`);
  await page.getByLabel('Código').fill(code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Criar empresa', exact: true })).toBeVisible();
  companyName = `Empresa Preserva ${Date.now()}`;
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
}

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  if (tenantId) {
    await pool.query('DELETE FROM billing_subscriptions WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM whatsapp_integrations WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
  }
  await pool.end();
});

test('configuradora parte do perfil publicado e preserva o rascunho ao responder a política comercial', async ({
  page,
}) => {
  await createSignupCompany(page);
  const tenant = await pool.query<{ id: string }>('SELECT id FROM tenants WHERE name = $1', [
    companyName,
  ]);
  tenantId = tenant.rows[0]!.id;
  const owner = await pool.query<{ auth_subject: string }>(
    "SELECT auth_subject FROM memberships WHERE tenant_id = $1 AND role = 'OWNER'",
    [tenantId],
  );
  const ownerSubject = owner.rows[0]!.auth_subject;
  // Perfil publicado completo, menos a pergunta de política comercial criada
  // pela release #467. É o estado real da Blessing no dia 2026-12-02.
  const companyConfiguration = {
    businessSummary,
    pricingPolicy: 'FIXED',
    requiredCustomerData,
    handoffRules,
    catalogEntries: [
      {
        kind: 'SERVICE',
        name: 'Treinamento',
        priceCents: 15000,
        currency: 'BRL',
        chargedBy: 'por sessão',
      },
    ],
  };
  await pool.query(
    `INSERT INTO assistant_drafts
      (tenant_id,assistant_name,personality,objective_text,instructions_text,
       company_configuration,revision,updated_by_auth_subject)
     VALUES ($1,'Joy','PROFESSIONAL_DIRECT',$2,$3,$4::jsonb,1,$5)
     ON CONFLICT (tenant_id) DO UPDATE SET
       assistant_name=EXCLUDED.assistant_name,
       personality=EXCLUDED.personality,
       objective_text=EXCLUDED.objective_text,
       instructions_text=EXCLUDED.instructions_text,
       company_configuration=EXCLUDED.company_configuration,
       revision=EXCLUDED.revision`,
    [tenantId, objectiveText, instructionsText, JSON.stringify(companyConfiguration), ownerSubject],
  );
  await pool.query(
    `INSERT INTO assistant_profile_versions
      (tenant_id,version,draft_revision,assistant_name,personality,objective_text,
       instructions_text,company_configuration,published_by_auth_subject)
     VALUES ($1,1,1,'Joy','PROFESSIONAL_DIRECT',$2,$3,$4::jsonb,$5)
     ON CONFLICT (tenant_id,version) DO UPDATE SET
       assistant_name=EXCLUDED.assistant_name,
       company_configuration=EXCLUDED.company_configuration`,
    [tenantId, objectiveText, instructionsText, JSON.stringify(companyConfiguration), ownerSubject],
  );
  await pool.query(
    `INSERT INTO assistant_profile_active(tenant_id,version) VALUES ($1,1)
     ON CONFLICT (tenant_id) DO UPDATE SET version=EXCLUDED.version`,
    [tenantId],
  );

  await page.reload();
  await page.getByRole('link', { name: 'Meu Assistente', exact: true }).click();
  const chat = page.getByRole('region', { name: 'Configuradora do assistente', exact: true });
  await expect(chat.getByLabel('Mensagem para a configuradora')).toBeVisible();
  await expect(chat).toContainText('Vamos revisar o assistente Joy');
  await expect(chat).not.toContainText('Vamos configurar sua empresa');
  await expect(chat).toContainText('Você dá desconto?');

  const saved = page.waitForResponse(
    (response) => response.url() === settings && response.request().method() === 'PUT',
  );
  const configured = page.waitForResponse(configurator + '/messages');
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill(
      'Política comercial: damos desconto de até 10% à vista no Pix; parcelamos em até 3x sem juros no cartão; não exigimos sinal.',
    );
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await configured).status()).toBe(200);
  const saveResponse = await saved;
  expect(saveResponse.status()).toBe(200);
  const payload = saveResponse.request().postDataJSON() as {
    assistantName: string;
    objectiveText: string;
    instructionsText: string;
    companyConfiguration: {
      businessSummary: string;
      pricingPolicy: string;
      requiredCustomerData: string;
      handoffRules: string;
      catalogEntries: Array<{ name: string; priceCents: number }>;
      commercialPolicy: {
        discount: { offered: boolean; maxPercentPix: number | null };
        installments: { offered: boolean; maxInstallments: number | null };
        deposit: { required: boolean; percent: number | null };
      };
    };
  };
  expect(payload.assistantName).toBe('Joy');
  expect(payload.objectiveText).toBe(objectiveText);
  expect(payload.instructionsText).toBe(instructionsText);
  expect(payload.companyConfiguration).toMatchObject({
    businessSummary,
    pricingPolicy: 'FIXED',
    requiredCustomerData,
    handoffRules,
    catalogEntries: [expect.objectContaining({ name: 'Treinamento', priceCents: 15000 })],
    commercialPolicy: {
      discount: { offered: true, maxPercentPix: 10 },
      installments: { offered: true, maxInstallments: 3, withInterest: false },
      deposit: { required: false, percent: null },
    },
  });
  const savedBody = (await saveResponse.json()) as { missingAssistantQuestions: string[] };
  expect(savedBody.missingAssistantQuestions).toEqual([]);

  const published = page.waitForResponse(settings + '/publish');
  await page
    .locator('.assistant-toolbar')
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  const review = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
  await review.getByLabel(/Conferi o rascunho salvo/).check();
  await review.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Publicar esta configuração no WhatsApp agora?', exact: true })
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  expect((await published).status()).toBe(200);

  const active = (await (await page.request.get(settings)).json()) as {
    publishedVersion: number;
    publishedProfile: { companyConfiguration: { catalogEntries: unknown[] } };
    missingAssistantQuestions: string[];
  };
  // A versão 1 veio do estado publicado que o cenário preparou; publicar cria a 2.
  expect(active.publishedVersion).toBe(2);
  expect(active.missingAssistantQuestions).toEqual([]);
  expect(active.publishedProfile.companyConfiguration.catalogEntries).toEqual([
    expect.objectContaining({ name: 'Treinamento', priceCents: 15000 }),
  ]);
});
