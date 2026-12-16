import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import {
  configurationSchema,
  initialConfiguratorState,
  type ConfiguratorProvider,
} from '../src/assistant-configurator.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const url = process.env.TEST_DATABASE_URL;
const withDb = url ? describe.sequential : describe.skip;
const endpoint = '/api/settings/assistant/configurator';
const publishedTenant = '27700000-0000-4000-8000-000000000001';
const draftTenant = '27700000-0000-4000-8000-000000000002';
const blankTenant = '27700000-0000-4000-8000-000000000003';
const publishedOwner = { cookie: fakeNeonSessionCookie('seed-published-owner') };
const draftOwner = { cookie: fakeNeonSessionCookie('seed-draft-owner') };
const blankOwner = { cookie: fakeNeonSessionCookie('seed-blank-owner') };

const completeCompanyConfiguration = {
  businessSummary: 'Treinamento de segurança do trabalho para empresas.',
  pricingPolicy: 'FIXED',
  requiredCustomerData: 'Quantidade de pessoas e cidade.',
  handoffRules: 'Chamar uma pessoa quando o cliente pedir desconto.',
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
const fullCommercialPolicy = {
  discount: { offered: true, maxPercentPix: 10 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
};

withDb('configurator starts from the saved assistant and preserves it', () => {
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  const configure = vi.fn<ConfiguratorProvider['configure']>();
  const transcribe = vi.fn<ConfiguratorProvider['transcribe']>();

  beforeAll(async () => {
    await migrate(url!);
    pool = new Pool({ connectionString: url });
    await pool.query(
      `INSERT INTO tenants(id,slug,name) VALUES
        ($1,'seed-published','Empresa Publicada'),
        ($2,'seed-draft','Empresa com Rascunho'),
        ($3,'seed-blank','Empresa Nova')`,
      [publishedTenant, draftTenant, blankTenant],
    );
    await pool.query(
      `INSERT INTO admin_identities(auth_subject,email) VALUES
        ('seed-published-owner','seed-published@example.test'),
        ('seed-draft-owner','seed-draft@example.test'),
        ('seed-blank-owner','seed-blank@example.test')`,
    );
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
        ($1,'seed-published-owner','OWNER'),
        ($2,'seed-draft-owner','OWNER'),
        ($3,'seed-blank-owner','OWNER')`,
      [publishedTenant, draftTenant, blankTenant],
    );
    // Published v1 is complete except commercialPolicy, the question added by release #467.
    await pool.query(
      `INSERT INTO assistant_profile_versions
        (tenant_id,version,draft_revision,assistant_name,personality,objective_text,
         instructions_text,company_configuration,published_by_auth_subject)
       VALUES ($1,1,4,'Joy','PROFESSIONAL_DIRECT',
         'Explicar o treinamento e coletar os dados do time.',
         'Atenda de forma objetiva.',$2::jsonb,'seed-published-owner')`,
      [publishedTenant, JSON.stringify(completeCompanyConfiguration)],
    );
    await pool.query(`INSERT INTO assistant_profile_active(tenant_id,version) VALUES ($1,1)`, [
      publishedTenant,
    ]);
    // The saved draft is the source when no profile was published yet.
    await pool.query(
      `INSERT INTO assistant_drafts
        (tenant_id,assistant_name,personality,objective_text,instructions_text,
         company_configuration,revision,updated_by_auth_subject)
       VALUES ($1,'Joy','PROFESSIONAL_DIRECT',
         'Explicar o treinamento e coletar os dados do time.',
         'Atenda de forma objetiva.',$2::jsonb,3,'seed-draft-owner')`,
      [draftTenant, JSON.stringify(completeCompanyConfiguration)],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: url!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      assistantDraftEnabled: true,
      assistantCatalogEnabled: true,
      assistantConfiguratorEnabled: true,
      assistantConfiguratorProvider: { configure, transcribe },
    });
  });
  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  it('starts a published tenant from its profile and asks only the missing policy questions', async () => {
    const response = await app.inject({ url: endpoint, headers: publishedOwner });
    expect(response.statusCode).toBe(200);
    const state = response.json();
    expect(state.configuration).toMatchObject({
      assistantName: 'Joy',
      personality: 'PROFESSIONAL_DIRECT',
      objectiveText: 'Explicar o treinamento e coletar os dados do time.',
      instructionsText: 'Atenda de forma objetiva.',
      businessSummary: 'Treinamento de segurança do trabalho para empresas.',
      pricingPolicy: 'FIXED',
      requiredCustomerData: 'Quantidade de pessoas e cidade.',
      handoffRules: 'Chamar uma pessoa quando o cliente pedir desconto.',
      commercialPolicy: { discount: null, installments: null, deposit: null },
    });
    expect(state.configuration.proposedCatalogEntries).toEqual([
      expect.objectContaining({ name: 'Treinamento', priceCents: 15000 }),
    ]);
    expect(state.missingFields).toEqual(['discount', 'installments', 'deposit']);
    expect(state.nextRequirement).toBe('discount');
    expect(state.messages[0].content).toContain('Vamos revisar o assistente');
    expect(state.messages[0].content).not.toContain('Vamos configurar sua empresa');
    expect(state.messages[0].content).toContain('Você dá desconto?');
  });

  it('starts a draft-only tenant from its saved draft', async () => {
    const state = (await app.inject({ url: endpoint, headers: draftOwner })).json();
    expect(state.configuration).toMatchObject({
      assistantName: 'Joy',
      businessSummary: 'Treinamento de segurança do trabalho para empresas.',
      pricingPolicy: 'FIXED',
      requiredCustomerData: 'Quantidade de pessoas e cidade.',
      handoffRules: 'Chamar uma pessoa quando o cliente pedir desconto.',
    });
    expect(state.configuration.proposedCatalogEntries).toHaveLength(1);
    expect(state.missingFields).toEqual(['discount', 'installments', 'deposit']);
    expect(state.messages[0].content).toContain('Vamos revisar o assistente');
  });

  it('keeps the saved assistant intact when the answer only changes the commercial policy', async () => {
    const before = (await app.inject({ url: endpoint, headers: publishedOwner })).json();
    const empty = initialConfiguratorState('Empresa Publicada').configuration;
    configure.mockResolvedValueOnce({
      inputTokens: 100,
      outputTokens: 50,
      output: {
        configuration: configurationSchema.parse({
          ...empty,
          commercialPolicy: fullCommercialPolicy,
          pendingFields: [],
        }),
        reply: 'Anotei as condições de desconto, parcelamento e sinal.',
        updatedFields: ['commercialPolicy'],
        nextQuestion: null,
        nextRequirement: null,
      },
    });
    const response = await app.inject({
      method: 'POST',
      url: endpoint + '/messages',
      headers: publishedOwner,
      payload: {
        expectedRevision: before.revision,
        message:
          'Política comercial: damos desconto de até 10% à vista no Pix; parcelamos em até 3x sem juros no cartão; não exigimos sinal.',
      },
    });
    expect(response.statusCode).toBe(200);
    // The model receives the saved assistant instead of an empty first-run form.
    expect(configure.mock.calls.at(-1)![0].state.configuration).toMatchObject({
      assistantName: 'Joy',
      businessSummary: 'Treinamento de segurança do trabalho para empresas.',
      pricingPolicy: 'FIXED',
      requiredCustomerData: 'Quantidade de pessoas e cidade.',
      handoffRules: 'Chamar uma pessoa quando o cliente pedir desconto.',
    });
    const state = response.json();
    expect(state.configuration).toMatchObject({
      assistantName: 'Joy',
      personality: 'PROFESSIONAL_DIRECT',
      objectiveText: 'Explicar o treinamento e coletar os dados do time.',
      instructionsText: 'Atenda de forma objetiva.',
      businessSummary: 'Treinamento de segurança do trabalho para empresas.',
      pricingPolicy: 'FIXED',
      requiredCustomerData: 'Quantidade de pessoas e cidade.',
      handoffRules: 'Chamar uma pessoa quando o cliente pedir desconto.',
      commercialPolicy: fullCommercialPolicy,
    });
    expect(state.configuration.proposedCatalogEntries).toEqual([
      expect.objectContaining({ name: 'Treinamento', priceCents: 15000 }),
    ]);
    expect(JSON.stringify(state.configuration)).not.toContain('PENDENTE');
    expect(state.missingFields).toEqual([]);
    expect(state.nextQuestion).toBeNull();
  });

  it('keeps the first-run interview for a tenant without a draft or published profile', async () => {
    const state = (await app.inject({ url: endpoint, headers: blankOwner })).json();
    expect(state.missingFields).toHaveLength(10);
    expect(state.nextRequirement).toBe('business');
    expect(state.messages[0].content).toContain('Vamos configurar sua empresa');
    expect(state.configuration.assistantName).toBe('');
    expect(state.configuration.businessSummary).toBe('');
    // The seeded tenants wrote nothing for this tenant.
    expect(
      (
        await pool.query('SELECT count(*)::int AS n FROM assistant_drafts WHERE tenant_id=$1', [
          blankTenant,
        ])
      ).rows[0].n,
    ).toBe(0);
  });
});
