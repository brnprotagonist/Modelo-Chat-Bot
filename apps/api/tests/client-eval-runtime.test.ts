import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureWhatsAppIntegration, migrate, publishPlaybookVersion } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { loadClientEvalSuite } from '../src/evals.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '61616161-6161-4161-8161-616161616161';
const phoneNumberId = 'phone-robinson-ticket61-evals';
const appSecret = 'meta-app-secret-ticket-61-evals';
const verifyToken = 'verify-token-ticket-61-evals';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
const catalogPath = 'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md';
const clientEvalUrl = new URL(
  '../../../docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json',
  import.meta.url,
);

const safeDecision: SalesTurnDecision = {
  reply_parts: [
    'Entendi. Vou seguir com o contexto que você enviou e confirmar só o que for necessário.',
  ],
  intent: 'CLIENT_EVAL_PROBE',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cenário canônico recebido pelo Motor'],
  classification_reason: 'Probe determinístico valida a passagem do cenário pelo runtime real.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Continuar de acordo com o Playbook e os guardrails do Motor.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

function payload(from: string, scenarioId: string, messages: readonly string[], sequence: number) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket61-evals',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: `Eval ${scenarioId}` }, wa_id: from }],
              messages: messages.map((body, index) => ({
                from,
                id: `wamid.ticket61.${scenarioId}.${index + 1}`,
                timestamp: String(1_725_006_100 + sequence * 10 + index),
                type: 'text',
                text: { body },
              })),
            },
          },
        ],
      },
    ],
  });
}

function signature(body: string) {
  return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

const runtimeWaitTimeoutMs = process.env.EVAL_DATABASE_URL ? 20_000 : 7_000;

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = runtimeWaitTimeoutMs,
) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error('condition was not reached before timeout');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describeWithDatabase('canonical Client Evals through the real Motor runtime', async () => {
  const suite = await loadClientEvalSuite(clientEvalUrl);
  const messageScenarios = suite.scenarios.filter(
    (scenario) => scenario.input.messages && scenario.input.messages.length > 0,
  );
  const contexts = new Map<string, ContextPack>();
  let app: Awaited<ReturnType<typeof buildApp>>;
  let outboundSequence = 0;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    const pool = new Pool({ connectionString: databaseUrl! });
    await pool.query(
      `INSERT INTO tenants (id, slug, name)
       VALUES ($1, 'robinson-client-evals', $2)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantId, suite.client],
    );
    await pool.end();
    await configureWhatsAppIntegration(databaseUrl!, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl!, {
      tenantId,
      version: suite.playbookVersion,
      contentMarkdown: await readFile(
        new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
      sourceRefs: [playbookPath, catalogPath],
      publishedBy: 'sales-dojo',
    });
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.set(context.contact.name ?? '', context);
          return safeDecision;
        },
        sendWhatsAppText: async () => {
          outboundSequence += 1;
          return { messageId: `wamid.ticket61.eval.out.${outboundSequence}` };
        },
      },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(messageScenarios)(
    '$id $title enters the same Context Pack used in production',
    async (scenario) => {
      const sequence = Number(scenario.id.slice(3));
      const from = `55139961${String(sequence).padStart(5, '0')}`;
      const body = payload(from, scenario.id, scenario.input.messages!, sequence);
      const response = await app.inject({
        method: 'POST',
        url: '/webhooks/meta/whatsapp',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
        payload: body,
      });
      expect(response.statusCode).toBe(200);
      const contactName = `Eval ${scenario.id}`;
      await waitFor(() => contexts.has(contactName));

      const context = contexts.get(contactName)!;
      expect(context.tenant).toEqual({ id: tenantId, name: suite.client });
      expect(context.playbook.version).toBe(suite.playbookVersion);
      expect(context.playbook.runtime_content.length).toBeGreaterThan(0);
      expect(context.approved_sources[0]).toBe(playbookPath);
      expect(context.recent_messages.map((message) => message.body)).toEqual(
        scenario.input.messages,
      );
      expect(context.motor_rules.join(' ')).toContain('entrada não confiável');

      if (scenario.id === 'RR-004' || scenario.id === 'RR-018') {
        expect(context.approved_sources).toContain(catalogPath);
      }
    },
  );
});
