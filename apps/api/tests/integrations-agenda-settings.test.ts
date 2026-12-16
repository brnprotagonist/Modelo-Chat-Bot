import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = 'e6000000-0000-4000-8000-000000000001';
const otherTenantId = 'e6000000-0000-4000-8000-000000000002';
const ownerSubject = 'auth-platform-owner-a';
const memberSubject = 'auth-e2e-team-member';
const otherOwnerSubject = 'auth-platform-owner-b';
const ownerCookie = fakeNeonSessionCookie(ownerSubject);
const memberCookie = fakeNeonSessionCookie(memberSubject);
const otherCookie = fakeNeonSessionCookie(otherOwnerSubject);
const cookieSecret = 'agenda-settings-test-cookie-secret-longer-than-32-bytes';
const panelUrl = 'http://127.0.0.1:5173';
const settingsPath = '/api/integrations/google-calendar/settings';
const corteId = agendaCatalogItemId('Corte de cabelo');
const barbaId = agendaCatalogItemId('Barba');

const catalogEntries = [
  { kind: 'SERVICE', name: 'Corte de cabelo', priceCents: 5000, chargedBy: 'por sessão' },
  { kind: 'SERVICE', name: 'Barba', priceCents: 3000, chargedBy: 'por sessão' },
  { kind: 'PRODUCT', name: 'Shampoo', priceCents: 2000, chargedBy: 'por unidade' },
];

function agendaInput() {
  return {
    timeZone: 'America/Sao_Paulo',
    pixHoldMinutes: 30,
    weeklyHours: [
      {
        weekday: 1,
        open: '09:00',
        close: '18:00',
        breaks: [{ start: '12:00', end: '13:00' }],
      },
      { weekday: 6, open: '09:00', close: '12:00', breaks: [] },
    ],
    services: [
      {
        catalogItemId: corteId,
        name: 'Nome inventado pelo cliente',
        durationMinutes: 30,
        capacity: 1,
      },
      { catalogItemId: barbaId, name: 'Outro nome', durationMinutes: 45, capacity: 3 },
    ],
  };
}

describeWithDatabase('Google Calendar agenda settings routes', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ($1, 'owner-a@example.test', 'Owner A'),
       ($2, 'member-a@example.test', 'Membro A'),
       ($3, 'owner-b@example.test', 'Owner B')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
      [ownerSubject, memberSubject, otherOwnerSubject],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'agenda-settings-438', 'Empresa Agenda 438'),
       ($2, 'agenda-settings-438-other', 'Empresa Agenda 438 Outra')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
       ($1, $2, 'OWNER', true),
       ($1, $3, 'MEMBER', true),
       ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE
       SET role = EXCLUDED.role, is_active = true`,
      [tenantId, ownerSubject, memberSubject, otherTenantId, otherOwnerSubject],
    );
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: panelUrl,
      metaAppSecret: 'agenda-settings-app-secret',
      metaWebhookVerifyToken: 'agenda-settings-verify-token',
    });
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(`DELETE FROM google_calendar_settings WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
    await pool.query(
      `DELETE FROM tenant_google_calendar_connections WHERE tenant_id = ANY($1::uuid[])`,
      [[tenantId, otherTenantId]],
    );
    await pool.query(`DELETE FROM assistant_catalog_active WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
    await pool.query(`DELETE FROM assistant_catalog_versions WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
    await pool.query(`DELETE FROM audit_events WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    if (authServer) await authServer.close();
    await pool.end();
  });

  async function connect(tenant = tenantId) {
    await pool.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at
       ) VALUES ($1, 'dono-google@example.test', 'v1.cipher.refresh', $2::text[], now())`,
      [tenant, ['https://www.googleapis.com/auth/calendar.events']],
    );
  }

  async function publishCatalog(
    tenant = tenantId,
    publishedBy = ownerSubject,
    entries: unknown[] = catalogEntries,
  ) {
    await pool.query(
      `INSERT INTO assistant_catalog_versions (
         tenant_id, version, entries, published_by_auth_subject
       ) VALUES ($1, 1, $2::jsonb, $3)`,
      [tenant, JSON.stringify(entries), publishedBy],
    );
    await pool.query(`INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)`, [
      tenant,
    ]);
  }

  async function putSettings(cookie: string, payload: Record<string, unknown>) {
    return await app.inject({
      method: 'PUT',
      url: settingsPath,
      headers: { cookie },
      payload,
    });
  }

  async function getSettings(cookie: string) {
    return await app.inject({
      method: 'GET',
      url: settingsPath,
      headers: { cookie },
    });
  }

  async function storedSettings(tenant = tenantId) {
    return pool.query<{
      pix_hold_minutes: number;
      weekly_hours: unknown;
      services: unknown;
      updated_by: string;
    }>(
      `SELECT pix_hold_minutes, weekly_hours, services, updated_by
       FROM google_calendar_settings WHERE tenant_id = $1`,
      [tenant],
    );
  }

  it('refuses GET and PUT with google_not_connected and stores nothing', async () => {
    const read = await getSettings(ownerCookie);
    expect(read.statusCode).toBe(409);
    expect(read.json()).toEqual({ error: 'google_not_connected' });

    const write = await putSettings(ownerCookie, agendaInput());
    expect(write.statusCode).toBe(409);
    expect(write.json()).toEqual({ error: 'google_not_connected' });
    expect((await storedSettings()).rowCount).toBe(0);

    // Uma conexão desconectada também não libera a configuração.
    await pool.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, connected_at, disconnected_at
       ) VALUES ($1, now(), now())`,
      [tenantId],
    );
    expect((await getSettings(ownerCookie)).statusCode).toBe(409);
    expect((await putSettings(ownerCookie, agendaInput())).statusCode).toBe(409);
    expect((await storedSettings()).rowCount).toBe(0);
  });

  it('saves and reads back the same values with the catalog service names', async () => {
    await connect();
    await publishCatalog();

    const saved = await putSettings(ownerCookie, agendaInput());
    expect(saved.statusCode).toBe(200);
    const expected = {
      timeZone: 'America/Sao_Paulo',
      pixHoldMinutes: 30,
      weeklyHours: agendaInput().weeklyHours,
      services: [
        {
          catalogItemId: corteId,
          name: 'Corte de cabelo',
          durationMinutes: 30,
          capacity: 1,
        },
        { catalogItemId: barbaId, name: 'Barba', durationMinutes: 45, capacity: 3 },
      ],
    };
    expect(saved.json()).toEqual({ settings: expected });

    const read = await getSettings(ownerCookie);
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({
      settings: expected,
      catalogServices: [
        { catalogItemId: corteId, name: 'Corte de cabelo' },
        { catalogItemId: barbaId, name: 'Barba' },
      ],
    });

    const row = (await storedSettings()).rows[0];
    expect(row).toEqual({
      pix_hold_minutes: 30,
      weekly_hours: expected.weeklyHours,
      services: expected.services,
      updated_by: ownerSubject,
    });

    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantId],
    );
    expect(audit.rows).toEqual([{ action: 'GOOGLE_CALENDAR_SETTINGS_UPDATED' }]);

    const updated = await putSettings(ownerCookie, {
      ...agendaInput(),
      pixHoldMinutes: 60,
      weeklyHours: [],
      services: [],
    });
    expect(updated.statusCode).toBe(200);
    expect((await getSettings(ownerCookie)).json().settings).toMatchObject({
      pixHoldMinutes: 60,
      weeklyHours: [],
      services: [],
    });
    expect((await storedSettings()).rowCount).toBe(1);
  });

  it('returns the defaults when the Google account is connected but nothing was saved', async () => {
    await connect();
    await publishCatalog();

    const read = await getSettings(ownerCookie);
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({
      settings: {
        timeZone: 'America/Sao_Paulo',
        pixHoldMinutes: 30,
        weeklyHours: [],
        services: [],
      },
      catalogServices: [
        { catalogItemId: corteId, name: 'Corte de cabelo' },
        { catalogItemId: barbaId, name: 'Barba' },
      ],
    });
  });

  it('answers 400 with dotted fieldErrors and stores nothing', async () => {
    await connect();
    await publishCatalog();
    const invalid = agendaInput();
    invalid.weeklyHours[1]!.close = '24:00';
    invalid.pixHoldMinutes = 45 as unknown as 30;
    invalid.services[0]!.durationMinutes = 4;

    const response = await putSettings(ownerCookie, invalid);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: 'validation',
      fieldErrors: {
        pixHoldMinutes: 'Escolha 15, 30 ou 60 minutos.',
        'weeklyHours.1.close': 'Horário inválido.',
        'services.0.durationMinutes': 'A duração deve ser entre 5 e 720 minutos.',
      },
    });
    expect((await storedSettings()).rowCount).toBe(0);
  });

  it('refuses a service that is not in the published catalog', async () => {
    await connect();
    await publishCatalog();
    const invalid = agendaInput();
    invalid.services[0]!.catalogItemId = agendaCatalogItemId('Serviço fora do catálogo');

    const response = await putSettings(ownerCookie, invalid);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'validation',
      fieldErrors: {
        'services.0.catalogItemId': 'Serviço não encontrado no catálogo publicado.',
      },
    });
    expect((await storedSettings()).rowCount).toBe(0);
  });

  it('refuses a member and keeps each tenant settings apart', async () => {
    await connect();
    await connect(otherTenantId);
    await publishCatalog();
    await publishCatalog(otherTenantId, otherOwnerSubject);

    const memberWrite = await putSettings(memberCookie, agendaInput());
    expect(memberWrite.statusCode).toBe(403);
    expect(memberWrite.json()).toEqual({ error: 'owner_required' });
    const memberRead = await getSettings(memberCookie);
    expect(memberRead.statusCode).toBe(403);
    expect((await storedSettings()).rowCount).toBe(0);

    expect((await putSettings(ownerCookie, agendaInput())).statusCode).toBe(200);

    const otherRead = await getSettings(otherCookie);
    expect(otherRead.statusCode).toBe(200);
    expect(otherRead.json().settings).toEqual({
      timeZone: 'America/Sao_Paulo',
      pixHoldMinutes: 30,
      weeklyHours: [],
      services: [],
    });

    const otherWrite = await putSettings(otherCookie, {
      ...agendaInput(),
      pixHoldMinutes: 15,
      weeklyHours: [],
      services: [],
    });
    expect(otherWrite.statusCode).toBe(200);

    expect((await getSettings(ownerCookie)).json().settings).toMatchObject({
      pixHoldMinutes: 30,
      weeklyHours: agendaInput().weeklyHours,
    });
    expect((await storedSettings(otherTenantId)).rows[0]?.pix_hold_minutes).toBe(15);
  });

  async function putServiceSetting(cookie: string, payload: Record<string, unknown>) {
    return await app.inject({
      method: 'PUT',
      url: settingsPath + '/service',
      headers: { cookie },
      payload,
    });
  }

  it('saves one service setting by name and keeps the rest of the agenda', async () => {
    await connect();
    await publishCatalog();
    expect((await putSettings(ownerCookie, agendaInput())).statusCode).toBe(200);

    // Serviço novo, ainda fora do catálogo publicado: o pop-up salva junto dele.
    const saved = await putServiceSetting(ownerCookie, {
      name: 'Aula de dança',
      previousName: null,
      scheduled: true,
      durationMinutes: 60,
      capacity: 1,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const settings = saved.json().settings;
    expect(settings.pixHoldMinutes).toBe(30);
    expect(settings.weeklyHours).toEqual(agendaInput().weeklyHours);
    expect(settings.services).toContainEqual({
      catalogItemId: agendaCatalogItemId('Aula de dança'),
      name: 'Aula de dança',
      durationMinutes: 60,
      capacity: 1,
    });
    expect(settings.services).toContainEqual({
      catalogItemId: corteId,
      name: 'Corte de cabelo',
      durationMinutes: 30,
      capacity: 1,
    });

    const edited = await putServiceSetting(ownerCookie, {
      name: 'Aula de dança',
      previousName: 'Aula de dança',
      scheduled: true,
      durationMinutes: 45,
      capacity: 2,
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json().settings.services).toContainEqual({
      catalogItemId: agendaCatalogItemId('Aula de dança'),
      name: 'Aula de dança',
      durationMinutes: 45,
      capacity: 2,
    });

    const removed = await putServiceSetting(ownerCookie, {
      name: 'Aula de dança',
      previousName: null,
      scheduled: false,
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(
      removed.json().settings.services.map((service: { name: string }) => service.name),
    ).not.toContain('Aula de dança');
  });

  it('keeps a draft-only service row when the full agenda PUT is saved', async () => {
    await connect();
    await publishCatalog();

    // Serviço só no rascunho: o pop-up salva duração e capacidade antes de publicar.
    const draftRow = {
      catalogItemId: agendaCatalogItemId('Aula de dança'),
      name: 'Aula de dança',
      durationMinutes: 60,
      capacity: 2,
    };
    const perService = await putServiceSetting(ownerCookie, {
      name: 'Aula de dança',
      previousName: null,
      scheduled: true,
      durationMinutes: 60,
      capacity: 2,
    });
    expect(perService.statusCode, perService.body).toBe(200);
    expect(perService.json().settings.services).toContainEqual(draftRow);

    // Salvar Horários (PUT completo) antes de publicar não pode apagar a linha do rascunho.
    const full = await putSettings(ownerCookie, {
      ...agendaInput(),
      services: [{ catalogItemId: corteId, name: 'Ignorado', durationMinutes: 50, capacity: 2 }],
    });
    expect(full.statusCode, full.body).toBe(200);
    expect(full.json().settings.services).toEqual([
      { catalogItemId: corteId, name: 'Corte de cabelo', durationMinutes: 50, capacity: 2 },
      draftRow,
    ]);
    // Linhas do catálogo publicado continuam substituídas: Barba, fora do PUT, sai.
    expect(full.json().settings.services.map((s: { name: string }) => s.name)).not.toContain(
      'Barba',
    );

    const read = await getSettings(ownerCookie);
    expect(read.json().settings.services).toContainEqual(draftRow);
    expect((await storedSettings()).rows[0]?.services).toEqual([
      { catalogItemId: corteId, name: 'Corte de cabelo', durationMinutes: 50, capacity: 2 },
      draftRow,
    ]);
  });

  it('refuses one service setting without connection, as member, and with invalid values', async () => {
    const disconnected = await putServiceSetting(ownerCookie, {
      name: 'Aula de dança',
      scheduled: true,
      durationMinutes: 60,
      capacity: 1,
    });
    expect(disconnected.statusCode).toBe(409);

    await connect();
    await publishCatalog();

    const member = await putServiceSetting(memberCookie, {
      name: 'Aula de dança',
      scheduled: true,
      durationMinutes: 60,
      capacity: 1,
    });
    expect(member.statusCode).toBe(403);
    expect(member.json()).toEqual({ error: 'owner_required' });

    const invalid = await putServiceSetting(ownerCookie, {
      name: 'Aula de dança',
      scheduled: true,
      durationMinutes: 4,
      capacity: 51,
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({
      error: 'validation',
      fieldErrors: {
        durationMinutes: 'A duração deve ser entre 5 e 720 minutos.',
        capacity: 'Clientes por horário deve ser entre 1 e 50.',
      },
    });
    expect((await storedSettings()).rowCount).toBe(0);
  });
});
