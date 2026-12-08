import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = '4a320000-0000-4000-8000-00000000000a';
const tenantB = '4a320000-0000-4000-8000-00000000000b';
const endpoint = '/api/settings/assistant';
const ownerA = { cookie: fakeNeonSessionCookie('auth-assistant-owner') };
const ownerB = { cookie: fakeNeonSessionCookie('auth-assistant-other') };

function draft(assistantName: string, revision: number) {
  return {
    assistantName,
    personality: 'FRIENDLY_CLOSE' as const,
    objectiveText: `Atender os clientes da ${assistantName}.`,
    instructionsText: 'Pergunte uma coisa por vez.',
    companyConfiguration: {
      businessSummary: 'Atendimento da empresa.',
      pricingPolicy: 'QUOTE_REQUIRED' as const,
      requiredCustomerData: 'Nome e telefone.',
      handoffRules: 'Chamar uma pessoa para condições especiais.',
      catalogEntries: [],
      commercialPolicy: {
        discount: { offered: false, maxPercentPix: null },
        installments: { offered: false, maxInstallments: null, withInterest: null },
        deposit: { required: false, percent: null },
      },
    },
    revision,
  };
}

withDatabase('assistant publication history', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject,email,display_name) VALUES
       ('auth-assistant-owner','assistant-owner@example.test','Ana Publicadora'),
       ('auth-assistant-other','assistant-other@example.test','Bruno Publicador'),
       ('auth-assistant-nameless','assistant-nameless@example.test',NULL)
       ON CONFLICT (auth_subject) DO UPDATE
       SET email=EXCLUDED.email, display_name=EXCLUDED.display_name`,
    );
    await pool.query(
      `INSERT INTO tenants (id,slug,name) VALUES
       ($1,'assistant-history-432-a','Empresa A'),
       ($2,'assistant-history-432-b','Empresa B')
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id,auth_subject,role) VALUES
       ($1,'auth-assistant-owner','OWNER'),
       ($2,'auth-assistant-other','OWNER')
       ON CONFLICT (tenant_id,auth_subject) DO UPDATE SET role='OWNER',is_active=true`,
      [tenantA, tenantB],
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
    });
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  async function saveAndPublish(headers: { cookie: string }, assistantName: string) {
    const before = (await app.inject({ url: endpoint, headers })).json() as {
      publishedVersion: number;
      draft: { revision: number } | null;
    };
    const saved = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers,
      payload: draft(assistantName, before.draft?.revision ?? 0),
    });
    expect(saved.statusCode).toBe(200);
    const published = await app.inject({
      method: 'POST',
      url: `${endpoint}/publish`,
      headers,
      payload: {
        expectedVersion: before.publishedVersion,
        draftRevision: saved.json().draft.revision,
        confirmed: true,
      },
    });
    expect(published.statusCode).toBe(200);
    return {
      revision: saved.json().draft.revision as number,
      version: published.json().version as number,
    };
  }

  it('lists the publisher and never exposes another tenant version or publisher', async () => {
    const publishedA = await saveAndPublish(ownerA, 'Assistente A');
    const publishedB = await saveAndPublish(ownerB, 'Assistente B');
    const draftA = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers: ownerA,
      payload: draft('Rascunho A', publishedA.revision),
    });
    expect(draftA.statusCode).toBe(200);

    const listingA = (await app.inject({ url: endpoint, headers: ownerA })).json() as {
      publishedVersion: number;
      publishedProfile: { assistantName: string; publishedBy: string };
      publishedHistory: Array<{ version: number; assistantName: string; publishedBy: string }>;
      draft: { assistantName: string };
    };
    expect(listingA.publishedVersion).toBe(publishedA.version);
    expect(listingA.publishedProfile).toMatchObject({
      assistantName: 'Assistente A',
      publishedBy: 'Ana Publicadora',
    });
    expect(listingA.publishedHistory).toHaveLength(1);
    expect(listingA.publishedHistory[0]).toMatchObject({
      version: publishedA.version,
      publishedBy: 'Ana Publicadora',
    });
    expect(listingA.draft.assistantName).toBe('Rascunho A');
    expect(JSON.stringify(listingA)).not.toContain('Bruno Publicador');
    expect(JSON.stringify(listingA)).not.toContain('Assistente B');
    expect(JSON.stringify(listingA)).not.toContain('Rascunho B');
    expect(JSON.stringify(listingA)).not.toContain('auth-assistant-other');
    expect(JSON.stringify(listingA)).not.toContain('assistant-other@example.test');

    const listingB = (await app.inject({ url: endpoint, headers: ownerB })).json() as {
      publishedVersion: number;
      publishedProfile: { assistantName: string; publishedBy: string };
      publishedHistory: Array<{ version: number; publishedBy: string }>;
      draft: { assistantName: string };
    };
    expect(listingB.publishedVersion).toBe(publishedB.version);
    expect(listingB.publishedProfile).toMatchObject({
      assistantName: 'Assistente B',
      publishedBy: 'Bruno Publicador',
    });
    expect(listingB.publishedHistory).toHaveLength(1);
    expect(JSON.stringify(listingB)).not.toContain('Ana Publicadora');
    expect(JSON.stringify(listingB)).not.toContain('Assistente A');
    expect(JSON.stringify(listingB)).not.toContain('Rascunho A');
    expect(JSON.stringify(listingB)).not.toContain('auth-assistant-owner');
    expect(JSON.stringify(listingB)).not.toContain('assistant-owner@example.test');
  });

  it('falls back to Equipe when the publisher identity is unknown', async () => {
    await pool.query(
      `INSERT INTO assistant_profile_versions
       (tenant_id,version,draft_revision,assistant_name,personality,objective_text,
        instructions_text,published_at,published_by_auth_subject)
       VALUES ($1,2,1,'Versão sem nome','FRIENDLY_CLOSE','Atender sem identificar quem publicou.','',
        '2026-11-20T15:30:00Z','auth-assistant-nameless')`,
      [tenantA],
    );
    await pool.query(
      `INSERT INTO assistant_profile_active (tenant_id,version) VALUES ($1,2)
       ON CONFLICT (tenant_id) DO UPDATE SET version=EXCLUDED.version,activated_at=now()`,
      [tenantA],
    );

    const listingA = (await app.inject({ url: endpoint, headers: ownerA })).json() as {
      publishedVersion: number;
      publishedProfile: { publishedBy: string };
      publishedHistory: Array<{ version: number; publishedBy: string }>;
    };
    expect(listingA.publishedVersion).toBe(2);
    expect(listingA.publishedProfile.publishedBy).toBe('Equipe');
    expect(listingA.publishedHistory.map((item) => item.publishedBy)).toEqual([
      'Equipe',
      'Ana Publicadora',
    ]);

    const listingB = (await app.inject({ url: endpoint, headers: ownerB })).json() as {
      publishedVersion: number;
      publishedProfile: { publishedBy: string };
    };
    expect(listingB.publishedVersion).toBe(1);
    expect(listingB.publishedProfile.publishedBy).toBe('Bruno Publicador');
  });

  it('publishing Meu Assistente never rewrites the billing exemption or the trial start', async () => {
    const day0 = new Date('2026-10-01T12:00:00.000Z');
    await pool.query(
      `UPDATE tenants SET billing_exempt = true, billing_exempt_changed_at = $2,
         billing_exempt_changed_by = 'auth-assistant-owner', trial_started_at = $2
       WHERE id = $1`,
      [tenantA, day0],
    );

    await saveAndPublish(ownerA, 'Assistente Isento');

    const stored = await pool.query<{
      billing_exempt: boolean;
      billing_exempt_changed_at: Date;
      trial_started_at: Date;
    }>(
      `SELECT billing_exempt, billing_exempt_changed_at, trial_started_at
       FROM tenants WHERE id = $1`,
      [tenantA],
    );
    expect(stored.rows[0]?.billing_exempt).toBe(true);
    expect(stored.rows[0]?.billing_exempt_changed_at.toISOString()).toBe(day0.toISOString());
    expect(stored.rows[0]?.trial_started_at.toISOString()).toBe(day0.toISOString());

    await pool.query(
      `UPDATE tenants SET billing_exempt = false, billing_exempt_changed_at = NULL,
         billing_exempt_changed_by = NULL WHERE id = $1`,
      [tenantA],
    );
  });
});
