import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { CatalogInterpret } from '../src/assistant-catalog-interpret.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = '24900000-0000-4000-8000-000000000001';
const memberId = 'auth-assistant-member';
const ownerId = 'auth-assistant-owner';

type ModelAnswer = CatalogInterpret | 'error' | 'invalid';
let answer: ModelAnswer = 'error';
let calls = 0;

const provider = {
  async configure() {
    throw new Error('not used');
  },
  async interpretService() {
    calls += 1;
    if (answer === 'error') throw new Error('model_unavailable');
    if (answer === 'invalid') return { output: { name: 'x' } };
    return { output: answer };
  },
  async transcribe() {
    return { text: '' };
  },
};

withDatabase('assistant catalog interpret API', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let disabledApp: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject,email) VALUES
      ($1,'catalog-interpret-owner@example.test'),
      ($2,'catalog-interpret-member@example.test') ON CONFLICT DO NOTHING`,
      [ownerId, memberId],
    );
    await pool.query(
      `INSERT INTO tenants (id,slug,name) VALUES ($1,'catalog-interpret','Empresa Interpret')
       ON CONFLICT DO NOTHING`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id,auth_subject,role) VALUES
       ($1,$2,'OWNER'),($1,$3,'MEMBER') ON CONFLICT DO NOTHING`,
      [tenantId, ownerId, memberId],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      assistantCatalogEnabled: true,
      assistantConfiguratorProvider: provider,
    });
    disabledApp = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
    });
  });

  afterAll(async () => {
    await app?.close();
    await disabledApp?.close();
    await auth?.close();
    await pool?.end();
  });

  const owner = () => ({ cookie: fakeNeonSessionCookie(ownerId) });
  const member = () => ({ cookie: fakeNeonSessionCookie(memberId) });
  const call = (headers: Record<string, string>, text: string) =>
    app.inject({
      method: 'POST',
      url: '/api/settings/assistant/catalog/interpret',
      headers,
      payload: { text },
    });

  it('returns the model reading, keeping the price the owner wrote', async () => {
    answer = {
      name: 'Depilação a laser',
      type: 'SERVICE',
      priceCents: 15000,
      chargedBy: 'por sessão',
    };
    const response = await call(owner(), 'Agora faço depilação a laser por R$ 150 por sessão');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      name: 'Depilação a laser',
      type: 'SERVICE',
      priceCents: 15000,
      chargedBy: 'por sessão',
      source: 'ai',
    });
    expect(calls).toBe(1);
    // A leitura entra na conta de IA da empresa, como as outras da configuradora.
    const usage = await pool.query<{ count: string }>(
      `SELECT count(*) FROM ai_usage_calls WHERE tenant_id = $1 AND source = 'CONFIGURATOR_TEXT'`,
      [tenantId],
    );
    expect(Number(usage.rows[0]!.count)).toBeGreaterThan(0);
  });

  it('never fills a price the owner did not write', async () => {
    answer = {
      name: 'Massagem relaxante',
      type: 'SERVICE',
      priceCents: 20000,
      chargedBy: 'por sessão',
    };
    const response = await call(owner(), 'Faço massagem relaxante, valor a combinar');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      name: 'Massagem relaxante',
      priceCents: null,
      source: 'ai',
    });
  });

  it('accepts the price written as "150,00" or "150 reais"', async () => {
    answer = { name: 'Peeling', type: 'SERVICE', priceCents: 15000, chargedBy: 'por unidade' };
    expect((await call(owner(), 'Peeling de diamante por 150,00')).json().priceCents).toBe(15000);
    expect((await call(owner(), 'Peeling de diamante por 150 reais')).json().priceCents).toBe(
      15000,
    );
  });

  it('falls back to the local reading when the model fails', async () => {
    answer = 'error';
    const response = await call(owner(), 'Eu agora estou fazendo depilação a laser por 150R$');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      name: 'depilação a laser',
      type: 'SERVICE',
      priceCents: 15000,
      chargedBy: '',
      source: 'fallback',
    });
  });

  it('falls back when the model returns an invalid service', async () => {
    answer = 'invalid';
    const response = await call(owner(), 'Agora faço sobrancelha por R$ 70 por sessão');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      name: 'sobrancelha',
      priceCents: 7000,
      chargedBy: 'por sessão',
      source: 'fallback',
    });
  });

  it('reads the owner basis locally and drops a basis the owner did not write', async () => {
    answer = 'error';
    const local = await call(owner(), 'Agora faço massagem por R$ 80 por pessoa');
    expect(local.json()).toMatchObject({
      name: 'massagem',
      priceCents: 8000,
      chargedBy: 'por pessoa',
      source: 'fallback',
    });

    answer = { name: 'Massagem', type: 'SERVICE', priceCents: 8000, chargedBy: 'por sessão' };
    const model = await call(owner(), 'Faço massagem por R$ 80');
    expect(model.json()).toMatchObject({ priceCents: 8000, chargedBy: '', source: 'ai' });
  });

  it('is owner only, requires a tenant session and respects the catalog gate', async () => {
    answer = { name: 'Curso', type: 'SERVICE', priceCents: 55000, chargedBy: 'por curso completo' };
    // Só quem salva o serviço gasta IA para preenchê-lo.
    expect((await call(member(), 'Curso completo por 550 reais')).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/settings/assistant/catalog/interpret',
          payload: { text: 'Curso por 100 reais' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/settings/assistant/catalog/interpret',
          headers: owner(),
          payload: { text: 'x'.repeat(501) },
        })
      ).statusCode,
    ).toBe(400);
    const disabled = await disabledApp.inject({
      method: 'POST',
      url: '/api/settings/assistant/catalog/interpret',
      headers: owner(),
      payload: { text: 'Curso por 100 reais' },
    });
    expect(disabled.statusCode).toBe(404);
    expect(disabled.json()).toEqual({ error: 'assistant_catalog_disabled' });
  });
});
