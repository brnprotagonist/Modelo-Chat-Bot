import type { FastifyReply, FastifyRequest, RouteHandlerMethod } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { z } from 'zod';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from '../src/tenant-route.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenant = 'a3270000-0000-4000-8000-000000000001';
const other = 'a3270000-0000-4000-8000-000000000002';
const contact = 'a3270000-0000-4000-8000-000000000003';
const foreignContact = 'a3270000-0000-4000-8000-000000000004';

const actor: TenantActor = {
  user: { id: 'crm-owner', name: 'Owner A', email: 'owner-a@example.test' },
  authSubject: 'crm-owner',
  tenant: {
    id: tenant,
    slug: 'route-tenant-a',
    name: 'Tenant A',
    role: 'OWNER',
    operationalStatus: 'ACTIVE',
  },
  scope: 'TENANT',
};

function recordingReply() {
  const recorded: { statusCode: number; body?: unknown; sends: number } = {
    statusCode: 200,
    sends: 0,
  };
  const reply = {
    header() {
      return reply;
    },
    code(status: number) {
      recorded.statusCode = status;
      return reply;
    },
    send(body: unknown) {
      recorded.body = body;
      recorded.sends += 1;
      return reply;
    },
  };
  return { reply: reply as unknown as FastifyReply, recorded };
}

const request = { params: {}, body: {}, query: {}, id: 'request-1' } as unknown as FastifyRequest;

function callable(route: RouteHandlerMethod) {
  return route as unknown as (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
}

describe('tenant route helper', () => {
  it('does not run the domain action when no actor resolves', async () => {
    const handle = vi.fn();
    const route = callable(
      createTenantRoute({
        resolveActor: async (_request, reply) => {
          reply.code(401).send({ error: 'unauthenticated' });
          return null;
        },
      })({ handle }),
    );
    const { reply, recorded } = recordingReply();
    await route(request, reply);
    expect(handle).not.toHaveBeenCalled();
    expect(recorded).toEqual({
      statusCode: 401,
      body: { error: 'unauthenticated' },
      sends: 1,
    });
  });

  it('does not run the domain action when a gate rejects the actor', async () => {
    const handle = vi.fn();
    const route = callable(
      createTenantRoute({ resolveActor: async () => actor })({
        gate: () => ({ status: 403, body: { error: 'missing_permission' } }),
        handle,
      }),
    );
    const { reply, recorded } = recordingReply();
    await route(request, reply);
    expect(handle).not.toHaveBeenCalled();
    expect(recorded).toEqual({
      statusCode: 403,
      body: { error: 'missing_permission' },
      sends: 1,
    });
  });

  it('answers an unavailable feature before resolving the actor', async () => {
    const resolveActor = vi.fn(async () => actor);
    const handle = vi.fn();
    const route = callable(
      createTenantRoute({ resolveActor })({
        feature: () => ({ status: 404, body: { error: 'crm_disabled' } }),
        handle,
      }),
    );
    const { reply, recorded } = recordingReply();
    await route(request, reply);
    expect(resolveActor).not.toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
    expect(recorded).toEqual({ statusCode: 404, body: { error: 'crm_disabled' }, sends: 1 });
  });

  it('validates params, body and query before running the domain action', async () => {
    const handle = vi.fn();
    const route = callable(
      createTenantRoute({ resolveActor: async () => actor })({
        params: z.object({ id: z.string().uuid() }).strict(),
        body: z.object({ revision: z.number().int().nonnegative() }).strict(),
        query: z.object({}).strict(),
        invalid: 'invalid_crm_contact',
        handle,
      }),
    );
    const { reply, recorded } = recordingReply();
    await route({ ...request, body: { revision: -1 } } as unknown as FastifyRequest, reply);
    expect(handle).not.toHaveBeenCalled();
    expect(recorded).toEqual({
      statusCode: 400,
      body: { error: 'invalid_crm_contact' },
      sends: 1,
    });
  });

  it('maps a thrown domain error to one HTTP convention', async () => {
    const route = callable(
      createTenantRoute({ resolveActor: async () => actor })({
        handle: () => {
          throw new TenantRouteError(409, {
            error: 'crm_revision_conflict',
            message: 'O registro mudou em outra sessão. Recarregue antes de salvar.',
          });
        },
      }),
    );
    const { reply, recorded } = recordingReply();
    await route(request, reply);
    expect(recorded).toEqual({
      statusCode: 409,
      body: {
        error: 'crm_revision_conflict',
        message: 'O registro mudou em outra sessão. Recarregue antes de salvar.',
      },
      sends: 1,
    });
  });

  it('maps an unmapped database error through the route error mapper', async () => {
    const route = callable(
      createTenantRoute({
        resolveActor: async () => actor,
        mapError: (error) =>
          error && typeof error === 'object' && 'code' in error && error.code === '42501'
            ? { status: 403, body: { error: 'ai_usage_forbidden' } }
            : null,
      })({
        handle: () => {
          throw Object.assign(new Error('denied'), { code: '42501' });
        },
      }),
    );
    const { reply, recorded } = recordingReply();
    await route(request, reply);
    expect(recorded).toEqual({ statusCode: 403, body: { error: 'ai_usage_forbidden' }, sends: 1 });
  });

  it('returns the domain value when the action succeeds', async () => {
    const route = callable(
      createTenantRoute({ resolveActor: async () => actor })({
        handle: ({ actor: current }) => ({ tenantId: current.tenant.id }),
      }),
    );
    const { reply, recorded } = recordingReply();
    expect(await route(request, reply)).toEqual({ tenantId: tenant });
    expect(recorded.sends).toBe(0);
  });
});

withDatabase('tenant route helper keeps panel authorization and tenant isolation', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let disabledApp: Awaited<ReturnType<typeof buildApp>>;
  const headers = (subject: string) => ({ cookie: fakeNeonSessionCookie(subject) });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      "INSERT INTO tenants(id,slug,name) VALUES($1,'route-tenant-a','Tenant A'),($2,'route-tenant-b','Tenant B')",
      [tenant, other],
    );
    await pool.query(`INSERT INTO admin_identities(auth_subject,email) VALUES
      ('crm-owner','owner-a@example.test'),('crm-member','member-a@example.test'),
      ('crm-other','owner-b@example.test'),('auth-platform-admin','platform@example.test')`);
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
      ($1,'crm-owner','OWNER'),($1,'crm-member','MEMBER'),($2,'crm-other','OWNER')`,
      [tenant, other],
    );
    await pool.query(
      "INSERT INTO platform_admins(auth_subject,is_active) VALUES ('auth-platform-admin',true)",
    );
    await pool.query(
      `INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name) VALUES
      ($1,$2,'5531999990001','Contato A'),($3,$4,'5531999990002','Contato B')`,
      [contact, tenant, foreignContact, other],
    );
    database = createDatabase(databaseUrl!);
    auth = await startFakeNeonAuth();
    const base = {
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'tenant-route-cookie-secret-longer-than-32-characters',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      dataLifecycleWorker: false,
    };
    app = await buildApp({
      ...base,
      crmEnabled: true,
      assistantCatalogEnabled: true,
      assistantCatalogTenantSlug: '*',
    });
    disabledApp = await buildApp({ ...base, crmEnabled: true });
  });
  afterAll(async () => {
    await disabledApp?.close();
    await app?.close();
    await auth?.close();
    await database?.close();
    await pool?.end();
  });

  it('keeps the CRM member denial and tenant scoping of the previous routes', async () => {
    expect((await app.inject({ url: '/api/crm/contacts' })).statusCode).toBe(401);
    const memberOnOwn = await app.inject({
      method: 'PUT',
      url: '/api/crm/contacts/' + contact,
      headers: headers('crm-member'),
      payload: { revision: 0, tags: [], fields: {} },
    });
    expect(memberOnOwn.statusCode).toBe(403);
    expect(memberOnOwn.json()).toEqual({ error: 'crm_forbidden' });
    const memberOnForeign = await app.inject({
      method: 'PUT',
      url: '/api/crm/contacts/' + foreignContact,
      headers: headers('crm-member'),
      payload: { revision: 0, tags: [], fields: {} },
    });
    expect(memberOnForeign.statusCode).toBe(403);
    expect(memberOnForeign.json()).toEqual({ error: 'crm_forbidden' });
    const ownerOnForeign = await app.inject({
      method: 'PUT',
      url: '/api/crm/contacts/' + foreignContact,
      headers: headers('crm-owner'),
      payload: { revision: 0, tags: [], fields: {} },
    });
    expect(ownerOnForeign.statusCode).toBe(400);
    expect(ownerOnForeign.json()).toEqual({ error: 'crm_invalid_data' });
    const own = await app.inject({ url: '/api/crm/contacts', headers: headers('crm-owner') });
    const foreign = await app.inject({ url: '/api/crm/contacts', headers: headers('crm-other') });
    expect(own.json().items.map((item: { id: string }) => item.id)).toEqual([contact]);
    expect(foreign.json().items.map((item: { id: string }) => item.id)).toEqual([foreignContact]);
  });

  it('keeps the AI usage member denial and company context conflict of the previous routes', async () => {
    const member = await app.inject({
      method: 'PUT',
      url: '/api/settings/ai-usage',
      headers: headers('crm-member'),
      payload: { monthlyCallLimit: 5, revision: 0, expectedTenantId: tenant },
    });
    expect(member.statusCode).toBe(403);
    expect(member.json()).toEqual({ error: 'ai_usage_forbidden' });
    const foreignContext = await app.inject({
      method: 'PUT',
      url: '/api/settings/ai-usage',
      headers: headers('crm-owner'),
      payload: { monthlyCallLimit: 5, revision: 0, expectedTenantId: other },
    });
    expect(foreignContext.statusCode).toBe(409);
    expect(foreignContext.json()).toEqual({
      error: 'ai_usage_context_conflict',
      message: 'A empresa ativa mudou. Atualize os dados antes de salvar.',
    });
    expect(
      (await app.inject({ url: '/api/settings/ai-usage', headers: headers('crm-owner') })).json()
        .tenantId,
    ).toBe(tenant);
    expect(
      (await app.inject({ url: '/api/settings/ai-usage', headers: headers('crm-other') })).json()
        .tenantId,
    ).toBe(other);
  });

  it('keeps the catalog gate and tenant isolation of the previous routes', async () => {
    const entry = { kind: 'SERVICE', name: 'corte', priceCents: 5000, unit: 'UNIT' };
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant/catalog',
      headers: headers('crm-owner'),
      payload: { expectedVersion: 0, entries: [entry], confirmed: true },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({ version: 1, entries: [entry] });
    const member = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant/catalog',
      headers: headers('crm-member'),
      payload: { expectedVersion: 1, entries: [], confirmed: true },
    });
    expect(member.statusCode).toBe(403);
    expect(member.json()).toEqual({ error: 'missing_permission' });
    expect(
      (
        await app.inject({
          url: '/api/settings/assistant/catalog',
          headers: headers('crm-owner'),
        })
      ).json(),
    ).toMatchObject({ version: 1, entries: [entry], canEdit: true });
    expect(
      (
        await app.inject({
          url: '/api/settings/assistant/catalog',
          headers: headers('crm-other'),
        })
      ).json(),
    ).toMatchObject({ version: 0, entries: [], canEdit: true });
    expect(
      (
        await app.inject({
          url: '/api/settings/assistant/catalog',
          headers: {
            ...headers('auth-platform-admin'),
            'x-pulso-support-tenant': tenant,
          },
        })
      ).json(),
    ).toEqual({ error: 'missing_permission' });
    expect(
      (
        await app.inject({
          url: '/api/settings/assistant/catalog?tenant=' + other,
          headers: headers('crm-owner'),
        })
      ).json(),
    ).toEqual({ error: 'invalid_catalog_query' });
  });

  it('answers the disabled catalog before applying the membership gate', async () => {
    const disabled = await disabledApp.inject({
      url: '/api/settings/assistant/catalog',
      headers: headers('crm-member'),
    });
    expect(disabled.statusCode).toBe(404);
    expect(disabled.json()).toEqual({ error: 'assistant_catalog_disabled' });
    expect(
      (
        await disabledApp.inject({
          method: 'PUT',
          url: '/api/settings/assistant/catalog',
          headers: headers('crm-member'),
          payload: { expectedVersion: 0, entries: [], confirmed: true },
        })
      ).json(),
    ).toEqual({ error: 'assistant_catalog_disabled' });
  });
});
