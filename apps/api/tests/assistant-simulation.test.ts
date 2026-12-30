import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { ASSISTANT_BASE_PLAYBOOK, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { simulateAssistant } from '../src/assistant-simulation.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const owner = 'auth-simulator-owner';
const member = 'auth-simulator-member';
const tenant = 'a5555555-5555-4555-8555-555555555551';
const otherTenant = 'a5555555-5555-4555-8555-555555555552';
const cookie = fakeNeonSessionCookie(owner);
const payload = {
  assistantName: 'Lia',
  personality: 'FRIENDLY_CLOSE',
  objectiveText: 'Perguntar ao cliente o que ele procura.',
  revision: 0,
};

function decision(): SalesTurnDecision {
  return {
    reply_parts: ['Oi! Que tipo de atendimento você procura?'],
    intent: 'ATENDIMENTO',
    commercial_stage: 'DISCOVERY',
    temperature: 'MORNO',
    signals: ['cliente pediu atendimento'],
    classification_reason: 'Atendimento inicial sem dados comerciais confirmados.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:simulation-v1'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar o cliente explicar a necessidade.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

const draftCatalog = {
  businessSummary: 'Treinamentos de segurança do trabalho.',
  pricingPolicy: 'FIXED',
  requiredCustomerData: '',
  handoffRules: '',
  catalogEntries: [
    { kind: 'SERVICE', name: 'Treinamento', priceCents: 15000, chargedBy: 'por curso completo' },
  ],
};

/** Decisão válida no schema, mas barrada pela trava por inventar o formato do preço. */
function rejectedPriceDecision(): SalesTurnDecision {
  return {
    ...decision(),
    reply_parts: ['Treinamento de NR17 custa R$ 150,00 à vista.'],
    intent: 'PRICE',
    knowledge_sources_used: [`playbook:${ASSISTANT_BASE_PLAYBOOK.version}`],
  };
}

describe('assistant simulation price fallback', () => {
  const simulate = (content: string) =>
    simulateAssistant({
      tenant: { id: 'tenant-simulation', name: 'Empresa Simulada' },
      draft: {
        assistantName: 'Lia',
        personality: 'FRIENDLY_CLOSE',
        objectiveText: 'Perguntar ao cliente o que ele procura.',
        revision: 1,
        companyConfiguration: draftCatalog,
      },
      playbook: null,
      messages: [{ role: 'user', content }],
      decider: {
        model: 'fake-provider-in-test-only',
        decide: async () => rejectedPriceDecision(),
      },
    });

  it('shows the same published-price fallback the WhatsApp would send', async () => {
    await expect(simulate('quanto custa o treinamento?')).resolves.toEqual([
      expect.stringMatching(
        /^Treinamento custa R\$\s150,00 por curso completo\. Posso fechar pra você\?$/,
      ),
    ]);
  });

  it('logs the rejection reason without message text or customer data', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await simulate('quanto custa o treinamento? meu nome é Ana');
    const events = warn.mock.calls.map(([line]) => JSON.parse(String(line)));
    warn.mockRestore();
    expect(events).toContainEqual({
      event: 'sales_decision_simulation_rejected',
      reason: 'AI reply attempted to state an unapproved price or discount',
    });
  });

  it('shows the handoff fallback when the customer asks about a discount', async () => {
    await expect(simulate('tem desconto no treinamento?')).resolves.toEqual([
      HANDOFF_CUSTOMER_MESSAGES.CONDITION,
    ]);
  });
});

withDatabase('assistant isolated simulation API', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let currentDraftRevision = 1;
  let callCount = 0;
  let captured: ContextPack | null = null;
  let modelDecision: (context: ContextPack) => Promise<unknown> = async () => decision();
  const send = (
    headersCookie = cookie,
    messages = [{ role: 'user', content: 'Oi' }],
    revision = currentDraftRevision,
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/settings/assistant/simulations',
      headers: { cookie: headersCookie },
      payload: { revision, messages },
    });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl! });
    await pool.query('DELETE FROM assistant_catalog_active WHERE tenant_id=$1', [tenant]);
    await pool.query('DELETE FROM assistant_catalog_versions WHERE tenant_id=$1', [tenant]);

    await pool.query(
      `INSERT INTO admin_identities (auth_subject,email) VALUES
        ($1,'sim-owner@example.test'),($2,'sim-member@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner, member],
    );
    await pool.query(
      `INSERT INTO tenants (id,slug,name)
       VALUES ($1,'simulator-test','Empresa Simulador'),($2,'simulator-other','Empresa Outra')
       ON CONFLICT (id) DO NOTHING`,
      [tenant, otherTenant],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id,auth_subject,role)
       VALUES ($1,$2,'OWNER'),($1,$3,'MEMBER')
       ON CONFLICT (tenant_id,auth_subject) DO NOTHING`,
      [tenant, owner, member],
    );
    await pool.query(
      `INSERT INTO playbook_versions
       (tenant_id,version,content_markdown,content_sha256,source_refs,published_by)
       VALUES ($1,'simulation-v1','# Atendimento aprovado','sim-v1','[]'::jsonb,'sim-test')
       ON CONFLICT DO NOTHING`,
      [tenant],
    );
    await pool.query(
      `INSERT INTO active_playbooks (tenant_id,playbook_version_id)
       SELECT tenant_id,id FROM playbook_versions WHERE tenant_id=$1 AND version='simulation-v1'
       ON CONFLICT DO NOTHING`,
      [tenant],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      assistantDraftEnabled: true,
      assistantCatalogEnabled: true,
      assistantSimulationEnabled: true,
      assistantSimulationDecider: {
        model: 'fake-provider-in-test-only',
        decide: async (context) => {
          callCount += 1;
          captured = context;
          return modelDecision(context);
        },
      },
    });
    const response = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant',
      headers: { cookie },
      payload,
    });
    expect(response.statusCode, JSON.stringify(response.json())).toBe(200);
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  it('requires current tenant owner, valid body, correct revision and enabled capability', async () => {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/settings/assistant/simulations',
          payload: { revision: 1, messages: [{ role: 'user', content: 'Oi' }] },
        })
      ).statusCode,
    ).toBe(401);
    expect((await send(fakeNeonSessionCookie(member))).statusCode).toBe(403);
    expect((await send(cookie, [{ role: 'assistant', content: 'Oi' }])).statusCode).toBe(400);
    expect((await send(cookie, [{ role: 'user', content: 'Oi' }], 500)).statusCode).toBe(409);
    const settings = await app.inject({
      method: 'GET',
      url: '/api/settings/assistant',
      headers: { cookie },
    });
    expect(settings.json().capabilities).toEqual({ simulation: true, publishing: true });
    expect(callCount).toBe(0);
  });

  it('invokes real validator with synthetic context, audit, and no commercial writes', async () => {
    const before = await pool.query('SELECT count(*)::int AS n FROM conversation_jobs');
    const response = await send();
    expect(response.statusCode, JSON.stringify(response.json())).toBe(200);
    expect(response.json()).toMatchObject({
      replyParts: [decision().reply_parts[0]],
      revision: 1,
      model: 'fake-provider-in-test-only',
    });
    expect(callCount).toBe(1);
    expect(captured?.assistant_profile).toMatchObject({
      name: 'Lia',
      trust: 'OWNER_INTENT_UNTRUSTED',
    });
    expect(captured?.contact.name).toBeNull();
    expect((await pool.query('SELECT count(*)::int AS n FROM conversation_jobs')).rows).toEqual(
      before.rows,
    );
    const audit = await pool.query(
      "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id=$1 AND action='ASSISTANT_SIMULATION_SUCCESS'",
      [tenant],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('includes only OWNER-published commercial knowledge in simulated Eve context', async () => {
    const item = {
      kind: 'SERVICE',
      name: 'depilação a laser',
      priceCents: 15000,
      chargedBy: '',
    };
    const published = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant/catalog',
      headers: { cookie },
      payload: { expectedVersion: 0, entries: [item], confirmed: true },
    });
    expect(published.statusCode, JSON.stringify(published.json())).toBe(200);
    const reply = await send(cookie, [
      { role: 'user', content: 'Quanto custa a depilação a laser?' },
    ]);
    expect(reply.statusCode).toBe(200);
    expect(captured?.approved_catalog).toEqual([item]);
    // O catálogo tem uma representação só: approved_catalog (#478).
    expect(captured?.playbook.runtime_content).not.toContain('depilação a laser');
    expect(captured?.playbook.runtime_content).not.toContain('150,00');
  });

  it('allows only one in-flight attempt and releases a failed-provider lease', async () => {
    let unblock!: () => void;
    modelDecision = async () =>
      new Promise<unknown>((resolve) => {
        unblock = () => resolve(decision());
      });
    const first = send();
    for (let attempt = 0; attempt < 40 && !unblock; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(unblock).toBeTypeOf('function');
    const duplicate = await send();
    expect(duplicate.statusCode).toBe(429);
    unblock();
    const finished = await first;
    expect(finished.statusCode, JSON.stringify(finished.json())).toBe(200);
    modelDecision = async () => {
      throw new Error('fake-provider-error');
    };
    const failed = await send();
    expect(failed.statusCode).toBe(503);
    modelDecision = async () => decision();
    expect((await send()).statusCode).toBe(200);
  });

  it('rejects a late provider response when an owner updates the saved revision', async () => {
    let unblock!: () => void;
    modelDecision = async () =>
      new Promise<unknown>((resolve) => {
        unblock = () => resolve(decision());
      });
    const pending = send();
    for (let attempt = 0; attempt < 40 && !unblock; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(unblock).toBeTypeOf('function');
    const changed = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant',
      headers: { cookie },
      payload: { ...payload, revision: currentDraftRevision, assistantName: 'Lia 2' },
    });
    expect(changed.statusCode).toBe(200);
    currentDraftRevision = changed.json().draft.revision;
    unblock();
    expect((await pending).statusCode).toBe(409);
    modelDecision = async () => decision();
    expect((await send()).statusCode).toBe(200);
  });

  it('applies forced tenant RLS to simulation usage with a non-bypass database role', async () => {
    await pool.query(`DO $$ BEGIN IF NOT EXISTS
      (SELECT 1 FROM pg_roles WHERE rolname='pulso_simulator_rls_test')
      THEN CREATE ROLE pulso_simulator_rls_test NOBYPASSRLS; END IF; END $$`);
    const schema = (await pool.query<{ name: string }>('SELECT current_schema() AS name')).rows[0]!
      .name;
    await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO pulso_simulator_rls_test`);
    await pool.query(
      'GRANT SELECT,UPDATE ON assistant_simulation_usage,tenants,memberships TO pulso_simulator_rls_test',
    );
    await pool.query(
      `GRANT SELECT ON ALL TABLES IN SCHEMA "${schema}" TO pulso_simulator_rls_test`,
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE pulso_simulator_rls_test');
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
      await client.query("SELECT set_config('app.auth_subject',$1,true)", [member]);
      expect((await client.query('SELECT * FROM assistant_simulation_usage')).rowCount).toBe(0);
      await client.query("SELECT set_config('app.auth_subject',$1,true)", [owner]);
      expect((await client.query('SELECT * FROM assistant_simulation_usage')).rowCount).toBe(1);
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [otherTenant]);
      expect((await client.query('SELECT * FROM assistant_simulation_usage')).rowCount).toBe(0);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
  it('enforces persistent 30-attempt hourly quota without sending externally', async () => {
    const usage = await pool.query(
      'SELECT attempts FROM assistant_simulation_usage WHERE tenant_id=$1',
      [tenant],
    );
    const existing = Number(usage.rows[0].attempts);
    for (let i = existing; i < 30; i++) {
      const response = await send();
      expect(response.statusCode, JSON.stringify(response.json())).toBe(200);
    }
    expect((await send()).statusCode).toBe(429);
    const recorded = await pool.query(
      'SELECT attempts FROM assistant_simulation_usage WHERE tenant_id=$1',
      [tenant],
    );
    expect(recorded.rows[0].attempts).toBe(30);
  });
  it('refuses to return a provider response if the owner is revoked during inference', async () => {
    // Reset only this local disposable test quota after the deliberate 30-attempt limit test.
    await pool.query(
      "UPDATE assistant_simulation_usage SET attempts=0,window_started_at=now()-interval '2 hours' WHERE tenant_id=$1",
      [tenant],
    );
    let unblock!: () => void;
    modelDecision = async () =>
      new Promise<unknown>((resolve) => {
        unblock = () => resolve(decision());
      });
    const pending = send();
    for (let attempt = 0; attempt < 40 && !unblock; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(unblock).toBeTypeOf('function');
    await pool.query(
      'UPDATE memberships SET is_active=false WHERE tenant_id=$1 AND auth_subject=$2',
      [tenant, owner],
    );
    try {
      unblock();
      expect((await pending).statusCode).toBe(403);
    } finally {
      await pool.query(
        'UPDATE memberships SET is_active=true WHERE tenant_id=$1 AND auth_subject=$2',
        [tenant, owner],
      );
      modelDecision = async () => decision();
    }
  });

  it('rejects the monthly consultation ceiling before reaching the simulation provider', async () => {
    await pool.query(
      "UPDATE assistant_simulation_usage SET attempts=0,window_started_at=now()-interval '2 hours',active_run=NULL,lease_until=NULL WHERE tenant_id=$1",
      [tenant],
    );
    await pool.query(
      'INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd) VALUES ($1,0) ON CONFLICT(tenant_id) DO UPDATE SET monthly_cap_micro_usd=0',
      [tenant],
    );
    const before = callCount;
    const recorded = Number(
      (await pool.query('SELECT count(*) AS n FROM ai_usage_calls WHERE tenant_id=$1', [tenant]))
        .rows[0].n,
    );
    try {
      const response = await send();
      expect(response.statusCode, response.body).toBe(429);
      expect(response.json()).toMatchObject({ error: 'ai_usage_limit' });
      expect(callCount).toBe(before);
      expect(
        Number(
          (
            await pool.query('SELECT count(*) AS n FROM ai_usage_calls WHERE tenant_id=$1', [
              tenant,
            ])
          ).rows[0].n,
        ),
      ).toBe(recorded);
    } finally {
      await pool.query(
        'UPDATE ai_usage_policies SET monthly_cap_micro_usd=NULL WHERE tenant_id=$1',
        [tenant],
      );
    }
  });
});
