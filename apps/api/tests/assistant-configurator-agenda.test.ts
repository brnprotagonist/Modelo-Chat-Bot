import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { ConfiguratorProvider } from '../src/assistant-configurator.js';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const url = process.env.TEST_DATABASE_URL;
const withDb = url ? describe.sequential : describe.skip;
const tenant = '44300000-0000-4000-8000-000000000001';
const endpoint = '/api/settings/assistant/configurator';
const settingsPath = '/api/integrations/google-calendar/settings';
const owner = { cookie: fakeNeonSessionCookie('auth-platform-owner-a') };
const member = { cookie: fakeNeonSessionCookie('auth-e2e-team-member') };
const lavagemId = agendaCatalogItemId('Lavagem');
const corteId = agendaCatalogItemId('Corte de cabelo');

withDb('Meu Assistente sets a service capacity in the agenda settings', () => {
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  const configure = vi.fn<ConfiguratorProvider['configure']>();

  beforeAll(async () => {
    await migrate(url!);
    pool = new Pool({ connectionString: url });
    await pool.query(
      `INSERT INTO tenants(id,slug,name) VALUES ($1,'agenda-capacity-443','Empresa Capacidade')`,
      [tenant],
    );
    await pool.query(
      `INSERT INTO admin_identities(auth_subject,email) VALUES
       ('auth-platform-owner-a','agenda-cap-owner@example.test'),
       ('auth-e2e-team-member','agenda-cap-member@example.test')`,
    );
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
       ($1,'auth-platform-owner-a','OWNER'),($1,'auth-e2e-team-member','MEMBER')`,
      [tenant],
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
      assistantConfiguratorProvider: { configure, transcribe: vi.fn() },
    });
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM google_calendar_settings WHERE tenant_id=$1', [tenant]);
    await pool.query('DELETE FROM tenant_google_calendar_connections WHERE tenant_id=$1', [tenant]);
    await pool.query('DELETE FROM assistant_catalog_active WHERE tenant_id=$1', [tenant]);
    await pool.query('DELETE FROM assistant_catalog_versions WHERE tenant_id=$1', [tenant]);
    await pool.query('DELETE FROM assistant_configurator_sessions WHERE tenant_id=$1', [tenant]);
    await pool.query('DELETE FROM audit_events WHERE tenant_id=$1', [tenant]);
    configure.mockReset();
  });

  async function connect() {
    await pool.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at
       ) VALUES ($1, 'dono-google@example.test', 'v1.cipher.refresh', $2::text[], now())`,
      [tenant, ['https://www.googleapis.com/auth/calendar.events']],
    );
  }

  async function publishCatalog(names: string[]) {
    const entries = names.map((name) => ({
      kind: 'SERVICE',
      name,
      priceCents: 5000,
      chargedBy: 'por sessão',
    }));
    await pool.query(
      `INSERT INTO assistant_catalog_versions (
         tenant_id, version, entries, published_by_auth_subject
       ) VALUES ($1, 1, $2::jsonb, 'auth-platform-owner-a')`,
      [tenant, JSON.stringify(entries)],
    );
    await pool.query('INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)', [
      tenant,
    ]);
  }

  async function seedSettings(
    services: Array<{ catalogItemId: string; durationMinutes: number; capacity: number }>,
  ) {
    const response = await app.inject({
      method: 'PUT',
      url: settingsPath,
      headers: owner,
      payload: {
        timeZone: 'America/Sao_Paulo',
        pixHoldMinutes: 30,
        weeklyHours: [{ weekday: 1, open: '09:00', close: '18:00', breaks: [] }],
        services,
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    await pool.query('DELETE FROM audit_events WHERE tenant_id=$1', [tenant]);
  }

  async function readSettings() {
    const response = await app.inject({ url: settingsPath, headers: owner });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().settings as {
      services: Array<{
        catalogItemId: string;
        name: string;
        durationMinutes: number;
        capacity: number;
      }>;
    };
  }

  async function say(message: string, revision: number, headers = owner) {
    await pool.query(
      'UPDATE assistant_configurator_sessions SET last_attempt_at=NULL WHERE tenant_id=$1',
      [tenant],
    );
    return app.inject({
      method: 'POST',
      url: endpoint + '/messages',
      headers,
      payload: { expectedRevision: revision, message },
    });
  }

  function answerWith(action: {
    catalogItemId: string | null;
    serviceName: string | null;
    capacity: number | null;
  }) {
    configure.mockImplementationOnce(async ({ state }) => ({
      inputTokens: 10,
      outputTokens: 10,
      output: {
        configuration: state.configuration,
        reply: 'Anotei.',
        updatedFields: [],
        nextQuestion: null,
        agendaCapacity: action,
      },
    }));
  }

  it('saves the capacity of the matching service and the settings route reads it back', async () => {
    await connect();
    await publishCatalog(['Lavagem', 'Corte de cabelo']);
    await seedSettings([
      { catalogItemId: lavagemId, durationMinutes: 30, capacity: 1 },
      { catalogItemId: corteId, durationMinutes: 45, capacity: 2 },
    ]);
    answerWith({ catalogItemId: lavagemId, serviceName: 'lavagem', capacity: 3 });

    const response = await say('tenho 3 boxes de lavagem', 0);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().messages.at(-1).content).toContain(
      'Clientes por horário de Lavagem atualizado para 3.',
    );

    const settings = await readSettings();
    expect(settings.services).toEqual([
      { catalogItemId: lavagemId, name: 'Lavagem', durationMinutes: 30, capacity: 3 },
      { catalogItemId: corteId, name: 'Corte de cabelo', durationMinutes: 45, capacity: 2 },
    ]);
    const audit = await pool.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE tenant_id=$1 AND action='GOOGLE_CALENDAR_SETTINGS_UPDATED'",
      [tenant],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('JG-001 keeps Clientes por horário at 1 when the owner says the training serves 15 people', async () => {
    await connect();
    await publishCatalog(['Treinamento']);
    const treinamentoId = agendaCatalogItemId('Treinamento');
    await seedSettings([{ catalogItemId: treinamentoId, durationMinutes: 60, capacity: 1 }]);
    // A instrução da Joy manda agendaCapacity null para "15 pessoas por turma";
    // o modelo conferido aqui devolve null e o backend não grava nada.
    answerWith({ catalogItemId: null, serviceName: null, capacity: null });

    const response = await say('meu treinamento atende 15 pessoas por turma', 0);
    expect(response.statusCode, response.body).toBe(200);
    expect((await readSettings()).services).toEqual([
      { catalogItemId: treinamentoId, name: 'Treinamento', durationMinutes: 60, capacity: 1 },
    ]);
    const audit = await pool.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE tenant_id=$1 AND action='GOOGLE_CALENDAR_SETTINGS_UPDATED'",
      [tenant],
    );
    expect(audit.rowCount).toBe(0);
  });

  it('asks which service without saving when the name matches more than one or none', async () => {
    await connect();
    await publishCatalog(['Lavagem simples', 'Lavagem completa']);
    const simplesId = agendaCatalogItemId('Lavagem simples');
    const completaId = agendaCatalogItemId('Lavagem completa');
    await seedSettings([
      { catalogItemId: simplesId, durationMinutes: 30, capacity: 1 },
      { catalogItemId: completaId, durationMinutes: 60, capacity: 1 },
    ]);

    answerWith({ catalogItemId: null, serviceName: 'lavagem', capacity: 2 });
    const ambiguous = await say('tenho 2 boxes de lavagem', 0);
    expect(ambiguous.statusCode, ambiguous.body).toBe(200);
    expect(ambiguous.json().messages.at(-1).content).toContain(
      'Mais de um serviço combina com esse nome (Lavagem simples, Lavagem completa).',
    );
    expect((await readSettings()).services.map((service) => service.capacity)).toEqual([1, 1]);

    answerWith({ catalogItemId: null, serviceName: 'Pintura', capacity: 2 });
    const unknown = await say('tenho 2 boxes de pintura', ambiguous.json().revision);
    expect(unknown.statusCode, unknown.body).toBe(200);
    expect(unknown.json().messages.at(-1).content).toContain(
      'Não encontrei esse serviço na agenda.',
    );
    expect((await readSettings()).services.map((service) => service.capacity)).toEqual([1, 1]);
  });

  it('explains the duration step when the service is only in the catalog', async () => {
    await connect();
    await publishCatalog(['Lavagem']);
    await seedSettings([]);
    answerWith({ catalogItemId: lavagemId, serviceName: 'Lavagem', capacity: 3 });

    const response = await say('tenho 3 boxes de lavagem', 0);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().messages.at(-1).content).toContain(
      'Marque "Precisa de horário" e informe a duração dele em Perfil da empresa > Integrações',
    );
    expect((await readSettings()).services).toEqual([]);
  });

  it('guides the owner to connect Google Agenda and saves nothing without a connection', async () => {
    await publishCatalog(['Lavagem']);
    answerWith({ catalogItemId: null, serviceName: 'Lavagem', capacity: 3 });

    const response = await say('tenho 3 boxes de lavagem', 0);
    expect(response.statusCode, response.body).toBe(200);
    const content = response.json().messages.at(-1).content;
    expect(content).toContain('conecte o Google Agenda em Perfil da empresa > Integrações');
    expect(content).toContain('Nada foi alterado.');
    expect(
      (
        await pool.query(
          'SELECT count(*)::int AS n FROM google_calendar_settings WHERE tenant_id=$1',
          [tenant],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('refuses a member before the provider and keeps the capacity untouched', async () => {
    await connect();
    await publishCatalog(['Lavagem']);
    await seedSettings([{ catalogItemId: lavagemId, durationMinutes: 30, capacity: 1 }]);
    answerWith({ catalogItemId: lavagemId, serviceName: 'Lavagem', capacity: 3 });

    const denied = await say('tenho 3 boxes de lavagem', 0, member);
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'missing_permission' });
    expect(configure).not.toHaveBeenCalled();
    expect((await readSettings()).services[0]!.capacity).toBe(1);
  });
});
