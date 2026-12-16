import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AssistantDraftInput } from '@pulso/database';
import {
  ASSISTANT_BASE_PLAYBOOK,
  configureWhatsAppIntegration,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor, seedCompleteAssistant, webhookHelpers } from './test-helpers.js';

/**
 * Prova o caminho publicar → webhook → worker de vendas.
 *
 * A configuração publicada no Meu Assistente muda o Context Pack que o worker
 * entrega ao modelo. Rascunho, versão antiga e outro tenant não vazam para o
 * atendimento real. Nenhuma IA real e nenhuma mensagem real de WhatsApp: o
 * decisor e o envio são fakes em memória.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = '33200000-0000-4000-8000-00000000000a';
const tenantB = '33200000-0000-4000-8000-00000000000b';
const tenantC = '33200000-0000-4000-8000-00000000000c';
const phoneA = 'phone-332-assistant-a';
const phoneB = 'phone-332-assistant-b';
const phoneC = 'phone-332-assistant-c';
const appSecret = 'meta-app-secret-assistant-publication-332';
const verifyToken = 'verify-token-assistant-publication-332';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const ownerA = { cookie: fakeNeonSessionCookie('auth-assistant-owner') };
const ownerB = { cookie: fakeNeonSessionCookie('auth-assistant-other') };
const ownerC = { cookie: fakeNeonSessionCookie('auth-assistant-self-service') };

const decision: SalesTurnDecision = {
  reply_parts: ['Claro, posso te ajudar com a reforma do seu sofá'],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente pediu ajuda com reforma'],
  classification_reason: 'Existe necessidade concreta, mas faltam dados para avançar.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'sofá' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:1.0'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Pedir uma foto do sofá.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

function draft(input: {
  name: string;
  instructions: string;
  service: string;
  priceCents: number;
  revision: number;
  company: string;
}): AssistantDraftInput {
  return {
    assistantName: input.name,
    personality: 'FRIENDLY_CLOSE',
    objectiveText: 'Entender a necessidade e conduzir o atendimento com clareza.',
    instructionsText: input.instructions,
    companyConfiguration: {
      businessSummary: `${input.company} atende reforma de estofados na região.`,
      pricingPolicy: 'FIXED',
      requiredCustomerData: 'Tipo do móvel e uma foto.',
      handoffRules: 'Chamar uma pessoa quando o cliente pedir outro valor.',
      catalogEntries: [
        {
          kind: 'SERVICE',
          name: input.service,
          priceCents: input.priceCents,
          chargedBy: 'por unidade',
        },
      ],
      commercialPolicy: {
        discount: { offered: false, maxPercentPix: null },
        installments: { offered: false, maxInstallments: null, withInterest: null },
        deposit: { required: false, percent: null },
      },
    },
    revision: input.revision,
  };
}

const aV1 = {
  name: 'Lia A',
  instructions: 'Fale em nome da Empresa A e confirme o escopo antes do orçamento.',
  service: 'Reforma de sofá Empresa A',
  priceCents: 15000,
  company: 'Empresa A',
};
const aV2 = {
  name: 'Bia A',
  instructions: 'Fale em nome da Empresa A e confirme o endereço antes de fechar.',
  service: 'Reforma de sofá Empresa A',
  priceCents: 29000,
  company: 'Empresa A',
};
const aDraftUnpublished = {
  name: 'Vera Rascunho',
  instructions: 'Instrução do rascunho que nunca deve chegar ao cliente.',
  service: 'Reforma de sofá Empresa A',
  priceCents: 77700,
  company: 'Empresa A',
};
const bV1 = {
  name: 'Caio B',
  instructions: 'Fale em nome da Empresa B e confirme o tecido antes do orçamento.',
  service: 'Higienização de poltrona Empresa B',
  priceCents: 4900,
  company: 'Empresa B',
};
const cV1 = {
  name: 'Duda C',
  instructions: 'Fale em nome da Empresa C e pergunte o tamanho do sofá.',
  service: 'Impermeabilização de sofá Empresa C',
  priceCents: 18000,
  company: 'Empresa C',
};

function priceLabel(priceCents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
    .format(priceCents / 100)
    .replace(/\u00a0/g, ' ');
}

function payload(phoneNumberId: string, from: string, id: string, body: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: `waba-${phoneNumberId}`,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000332', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Teste' }, wa_id: from }],
              messages: [
                {
                  from,
                  id,
                  timestamp: String(1_725_000_900),
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

withDatabase('assistant publication reaches the live WhatsApp sales round', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const turns: ContextPack[] = [];
  const { postWebhook } = webhookHelpers(appSecret);
  const waitFor = createWaitFor(10_000);

  async function saveDraft(headers: { cookie: string }, input: AssistantDraftInput) {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant',
      headers,
      payload: input,
    });
    expect(response.statusCode).toBe(200);
    return response.json().draft.revision as number;
  }

  async function publish(headers: { cookie: string }, expectedVersion: number, revision: number) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/settings/assistant/publish',
      headers,
      payload: { expectedVersion, draftRevision: revision, confirmed: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().version).toBe(expectedVersion + 1);
  }

  async function rollback(
    headers: { cookie: string },
    expectedVersion: number,
    restoreVersion: number,
  ) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/settings/assistant/rollback',
      headers,
      payload: { expectedVersion, restoreVersion, confirmed: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().version).toBe(expectedVersion + 1);
  }

  async function sendInbound(input: {
    phoneNumberId: string;
    from: string;
    id: string;
  }): Promise<ContextPack> {
    const expected = turns.length + 1;
    const response = await postWebhook(
      app,
      payload(input.phoneNumberId, input.from, input.id, 'Oi, quero reformar meu sofá'),
    );
    expect(response.statusCode).toBe(200);
    await waitFor(() => turns.length >= expected);
    return turns[expected - 1]!;
  }

  function expectPublishedProfile(
    context: ContextPack,
    expected: { name: string; instructions: string; service: string; priceCents: number },
  ) {
    expect(context.assistant_profile).toMatchObject({
      name: expected.name,
      instructions_text: expected.instructions,
      trust: 'OWNER_INTENT_UNTRUSTED',
    });
    expect(context.company_configuration).toMatchObject({ source: 'OWNER_PUBLISHED' });
    expect(context.approved_catalog).toEqual([
      expect.objectContaining({ name: expected.service, priceCents: expected.priceCents }),
    ]);
    // O catálogo não se repete como texto no Playbook do turno (#478).
    const runtimeContent = context.playbook.runtime_content.replace(/\u00a0/g, ' ');
    expect(runtimeContent).not.toContain(priceLabel(expected.priceCents));
  }

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject,email) VALUES
      ('auth-assistant-owner','assistant-owner@example.test'),
      ('auth-assistant-other','assistant-other@example.test'),
      ('auth-assistant-self-service','assistant-self-service@example.test') ON CONFLICT DO NOTHING`);
    await pool.query(
      `INSERT INTO tenants (id,slug,name,ai_enabled) VALUES
      ($1,'assistant-publication-332-a','Empresa A',true),
      ($2,'assistant-publication-332-b','Empresa B',true),
      ($3,'assistant-publication-332-c','Empresa C',true)`,
      [tenantA, tenantB, tenantC],
    );
    // A Empresa B já responde com o Meu Assistente completo; o cenário prova
    // que ela não recebe nada da configuração publicada pela Empresa A.
    await seedCompleteAssistant(pool, tenantB);
    await pool.query(
      `INSERT INTO memberships (tenant_id,auth_subject,role) VALUES
      ($1,'auth-assistant-owner','OWNER'),
      ($2,'auth-assistant-other','OWNER'),
      ($3,'auth-assistant-self-service','OWNER')`,
      [tenantA, tenantB, tenantC],
    );
    await configureWhatsAppIntegration(databaseUrl!, { tenantId: tenantC, phoneNumberId: phoneC });
    for (const [tenantId, label] of [
      [tenantA, 'Empresa A'],
      [tenantB, 'Empresa B'],
    ] as const) {
      await publishPlaybookVersion(databaseUrl!, {
        tenantId,
        version: '1.0',
        contentMarkdown: `# Playbook ${label}\n\n## Identidade\nSomos a ${label}.\n\n## Limites\nNunca inventar preço ou condição.`,
        sourceRefs: ['docs/clients/empresa-332/PLAYBOOK.md'],
        publishedBy: 'test-operator',
      });
      await configureWhatsAppIntegration(databaseUrl!, {
        tenantId,
        phoneNumberId: tenantId === tenantA ? phoneA : phoneB,
      });
    }
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://localhost:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      assistantDraftEnabled: true,
      assistantCatalogEnabled: true,
      salesAdapters: {
        model: 'test:assistant-publication',
        decide: async (context) => {
          turns.push(context);
          return decision;
        },
        sendWhatsAppText: async () => ({ messageId: `wamid.332.reply.${turns.length}` }),
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  it('sends the published v2 name, instructions and price to the live sales context', async () => {
    await publish(ownerA, 0, await saveDraft(ownerA, draft({ ...aV1, revision: 0 })));
    const first = await sendInbound({
      phoneNumberId: phoneA,
      from: '5513991110332',
      id: 'wamid.332.a.v1',
    });
    expectPublishedProfile(first, aV1);

    await publish(ownerA, 1, await saveDraft(ownerA, draft({ ...aV2, revision: 1 })));
    const second = await sendInbound({
      phoneNumberId: phoneA,
      from: '5513991110333',
      id: 'wamid.332.a.v2',
    });
    expectPublishedProfile(second, aV2);
    expect(second.playbook.runtime_content).not.toContain(priceLabel(aV1.priceCents));
  });

  it('keeps an unpublished draft out of the live sales context', async () => {
    await saveDraft(ownerA, draft({ ...aDraftUnpublished, revision: 2 }));
    const turn = await sendInbound({
      phoneNumberId: phoneA,
      from: '5513991110334',
      id: 'wamid.332.a.draft',
    });

    expectPublishedProfile(turn, aV2);
    expect(turn.assistant_profile?.name).not.toBe(aDraftUnpublished.name);
    expect(turn.playbook.runtime_content).not.toContain(aDraftUnpublished.name);
    expect(turn.playbook.runtime_content).not.toContain(priceLabel(aDraftUnpublished.priceCents));
    expect(
      turn.approved_catalog?.some((entry) => entry.priceCents === aDraftUnpublished.priceCents),
    ).toBe(false);
  });

  it('returns to the v1 configuration on the next message after a rollback', async () => {
    await rollback(ownerA, 2, 1);
    const turn = await sendInbound({
      phoneNumberId: phoneA,
      from: '5513991110335',
      id: 'wamid.332.a.rollback',
    });

    expectPublishedProfile(turn, aV1);
    expect(turn.assistant_profile?.name).toBe(aV1.name);
    expect(turn.playbook.runtime_content).not.toContain(priceLabel(aV2.priceCents));
  });

  it('never delivers tenant A configuration to tenant B', async () => {
    const beforePublishing = await sendInbound({
      phoneNumberId: phoneB,
      from: '5513991110336',
      id: 'wamid.332.b.before',
    });
    expect(beforePublishing.tenant.id).toBe(tenantB);
    // O portão do Meu Assistente só libera a IA com o perfil publicado; a
    // Empresa B tem o próprio perfil e nunca o da Empresa A.
    expect(beforePublishing.assistant_profile?.name).toBe('Assistente');
    expect(beforePublishing.company_configuration).toBeDefined();
    expect(beforePublishing.approved_catalog).toEqual([]);
    expect(beforePublishing.playbook.runtime_content).not.toContain(aV1.name);
    expect(beforePublishing.playbook.runtime_content).not.toContain(aV2.name);
    expect(beforePublishing.playbook.runtime_content).not.toContain(aV1.service);
    expect(beforePublishing.playbook.runtime_content).not.toContain(priceLabel(aV1.priceCents));

    await publish(ownerB, 1, await saveDraft(ownerB, draft({ ...bV1, revision: 0 })));
    const afterPublishing = await sendInbound({
      phoneNumberId: phoneB,
      from: '5513991110337',
      id: 'wamid.332.b.after',
    });
    expect(afterPublishing.tenant.id).toBe(tenantB);
    expect(afterPublishing.assistant_profile).toMatchObject({
      name: bV1.name,
      instructions_text: bV1.instructions,
    });
    expect(afterPublishing.approved_catalog).toEqual([
      expect.objectContaining({ name: bV1.service, priceCents: bV1.priceCents }),
    ]);
    const runtimeContent = afterPublishing.playbook.runtime_content.replace(/\u00a0/g, ' ');
    expect(runtimeContent).not.toContain(aV1.service);
    expect(runtimeContent).not.toContain(priceLabel(aV1.priceCents));
    expect(runtimeContent).not.toContain(priceLabel(aV2.priceCents));
  });

  it('answers on WhatsApp once a company without a curated Playbook publishes Meu Assistente', async () => {
    const before = await postWebhook(
      app,
      payload(phoneC, '5513991110338', 'wamid.332.c.before', 'Oi, quero impermeabilizar'),
    );
    expect(before.statusCode).toBe(200);
    const queued = await pool.query(`SELECT 1 FROM conversation_jobs WHERE tenant_id = $1`, [
      tenantC,
    ]);
    expect(queued.rowCount).toBe(0);

    await publish(ownerC, 0, await saveDraft(ownerC, draft({ ...cV1, revision: 0 })));
    const turn = await sendInbound({
      phoneNumberId: phoneC,
      from: '5513991110339',
      id: 'wamid.332.c.after',
    });

    expect(turn.tenant.id).toBe(tenantC);
    expect(turn.playbook.version).toBe(ASSISTANT_BASE_PLAYBOOK.version);
    expectPublishedProfile(turn, cV1);
  });
});
