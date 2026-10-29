import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { createDatabase } from '@pulso/database';
import { registerCompanyOnboardingRoutes } from '../src/onboarding/routes.js';

async function fixture(
  options: { role?: string; authenticated?: boolean; enabled?: boolean; meta?: boolean } = {},
) {
  const app = Fastify();
  const db = {
    syncAdminIdentity: vi.fn(),
    isPlatformAdmin: vi.fn().mockResolvedValue(false),
    resolveTenantForAuthSubject: vi.fn().mockResolvedValue({
      id: 'company',
      role: options.role ?? 'OWNER',
      operationalStatus: 'ACTIVE',
    }),
    provisionCompany: vi.fn().mockResolvedValue({ status: 'created', tenantId: 'company' }),
    consumeCompanyConnectionNonce: vi.fn().mockResolvedValue(false),
    cancelCompanyConnection: vi.fn().mockResolvedValue(true),
    activateCompanyAI: vi.fn().mockResolvedValue(true),
  };
  registerCompanyOnboardingRoutes(app, {
    database: db as unknown as ReturnType<typeof createDatabase>,
    authenticate: async () =>
      options.authenticated === false
        ? null
        : { id: 'owner', email: 'owner@example.test', name: 'Owner' },
    enabled: options.enabled ?? true,
    webOrigin: 'https://panel.test',
    runtimeReady: true,
    ...(options.meta
      ? {
          meta: {
            appId: '123',
            appSecret: 'secret',
            configId: '456',
            graphApiVersion: 'v25.0',
            encryptionKey: 'a'.repeat(64),
          },
        }
      : {}),
  });
  return { app, db };
}
describe('company onboarding API authorization', () => {
  it('cancels only the owner-bound pending authorization and rejects cross-origin cancellation', async () => {
    const { app, db } = await fixture();
    const state = 'a'.repeat(43);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/onboarding/connection/cancel',
          headers: { origin: 'https://evil.test' },
          payload: { state },
        })
      ).statusCode,
    ).toBe(403);
    expect(db.cancelCompanyConnection).not.toHaveBeenCalled();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/onboarding/connection/cancel',
          headers: { origin: 'https://panel.test' },
          payload: { state },
        })
      ).statusCode,
    ).toBe(200);
    expect(db.cancelCompanyConnection).toHaveBeenCalledWith('owner', 'company', state);
    await app.close();
  });
  it('rejects anonymous signup provisioning', async () => {
    const { app, db } = await fixture({ authenticated: false });
    const response = await app.inject({
      method: 'POST',
      url: '/api/onboarding/company',
      headers: { origin: 'https://panel.test' },
      payload: { name: 'Company' },
    });
    expect(response.statusCode).toBe(401);
    expect(db.provisionCompany).not.toHaveBeenCalled();
    await app.close();
  });
  it('does not accept a tenant or owner supplied by the browser', async () => {
    const { app, db } = await fixture();
    const response = await app.inject({
      method: 'POST',
      url: '/api/onboarding/company',
      headers: { origin: 'https://panel.test' },
      payload: { name: 'Company', tenantId: 'victim', owner: 'attacker' },
    });
    expect(response.statusCode).toBe(400);
    expect(db.provisionCompany).not.toHaveBeenCalled();
    await app.close();
  });
  it('rejects support context and cross-origin writes', async () => {
    const { app, db } = await fixture();
    for (const headers of [
      { origin: 'https://evil.test' },
      { origin: 'https://panel.test', 'x-pulso-support-tenant': 'victim' },
    ]) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/onboarding/company',
            headers,
            payload: { name: 'Company' },
          })
        ).statusCode,
      ).toBe(403);
    }
    expect(db.provisionCompany).not.toHaveBeenCalled();
    await app.close();
  });
  it('does not let a team member activate AI', async () => {
    const { app, db } = await fixture({ role: 'MEMBER', meta: true });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/onboarding/activate',
          headers: { origin: 'https://panel.test' },
          payload: { confirm: true },
        })
      ).statusCode,
    ).toBe(403);
    expect(db.activateCompanyAI).not.toHaveBeenCalled();
    await app.close();
  });
  it('requires explicit confirmation and available Meta configuration', async () => {
    const first = await fixture();
    expect(
      (
        await first.app.inject({
          method: 'POST',
          url: '/api/onboarding/activate',
          headers: { origin: 'https://panel.test' },
          payload: { confirm: true },
        })
      ).statusCode,
    ).toBe(503);
    expect(first.db.activateCompanyAI).not.toHaveBeenCalled();
    await first.app.close();
    const second = await fixture({ meta: true });
    expect(
      (
        await second.app.inject({
          method: 'POST',
          url: '/api/onboarding/activate',
          headers: { origin: 'https://panel.test' },
          payload: {},
        })
      ).statusCode,
    ).toBe(400);
    expect(second.db.activateCompanyAI).not.toHaveBeenCalled();
    await second.app.close();
  });
  it('rejects stale or cross-account nonce before contacting Meta', async () => {
    const { app } = await fixture({ meta: true });
    const response = await app.inject({
      method: 'POST',
      url: '/api/onboarding/connection/complete',
      headers: { origin: 'https://panel.test' },
      payload: { state: 'a'.repeat(43), code: 'code', wabaId: '123', phoneNumberId: '456' },
    });
    expect(response.statusCode).toBe(409);
    await app.close();
  });
});
