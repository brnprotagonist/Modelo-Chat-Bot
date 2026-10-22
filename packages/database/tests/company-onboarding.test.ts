import { PGlite } from '@electric-sql/pglite';
import { readdir, readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { createOnboardingStore } from '../src/onboarding.js';
import { createDatabase } from '../src/index.js';

const databasePool = vi.hoisted(() => ({ current: null as unknown as Pool }));
vi.mock('pg', () => ({
  Pool: vi.fn(function () {
    return databasePool.current;
  }),
}));

describe('company onboarding with PostgreSQL RLS', () => {
  let db: PGlite;
  let store: ReturnType<typeof createOnboardingStore>;
  let tenantId: string;
  beforeAll(async () => {
    db = new PGlite();
    const directory = new URL('../migrations/', import.meta.url);
    for (const file of (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, directory), 'utf8'));
    }
    await db.exec(`INSERT INTO admin_identities (auth_subject, email) VALUES
      ('new-owner', 'new@example.test'), ('second-owner', 'second@example.test'),
      ('invited-user', 'invited@example.test'), ('platform', 'platform@example.test');
      INSERT INTO platform_admins (auth_subject) VALUES ('platform');
      CREATE ROLE onboarding_runtime NOLOGIN NOBYPASSRLS;
      GRANT USAGE ON SCHEMA public TO onboarding_runtime;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO onboarding_runtime;
      SET ROLE onboarding_runtime;`);
    const client = {
      query: async (sql: string, params?: unknown[]) => {
        const result = await db.query(sql, params);
        return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
      },
      release() {},
    };
    databasePool.current = {
      connect: async () => client,
      query: client.query,
      end: async () => {},
    } as unknown as Pool;
    store = createOnboardingStore(databasePool.current);
  }, 30_000);
  afterAll(async () => {
    await db?.close();
  });

  it('creates one company with AI disabled and reuses it after retry', async () => {
    const result = await store.provisionCompany(
      { id: 'new-owner', email: 'new@example.test' },
      'Empresa de teste',
    );
    expect(result.status).toBe('created');
    if (!('tenantId' in result)) throw new Error('missing_company');
    tenantId = result.tenantId;
    expect(
      await store.provisionCompany({ id: 'new-owner', email: 'new@example.test' }, 'Nome repetido'),
    ).toEqual({ status: 'existing', tenantId });
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      aiEnabled: false,
      connectionState: 'NOT_CONNECTED',
      assistantReady: false,
    });
  });
  it('does not expose company status to another authenticated identity', async () => {
    expect(await store.getCompanyOnboarding('second-owner', tenantId)).toBeNull();
    expect(await store.beginCompanyConnection('second-owner', tenantId, 'nonce')).toBe(false);
    expect(await store.activateCompanyAI('second-owner', tenantId)).toBe(false);
  });
  it('does not create self-service companies for platform operators', async () => {
    expect(
      await store.provisionCompany({ id: 'platform', email: 'platform@example.test' }, 'Operador'),
    ).toEqual({ status: 'platform_account' });
  });
  it('requires owner-bound one-time connection nonce', async () => {
    expect(await store.beginCompanyConnection('new-owner', tenantId, 'nonce')).toBe(true);
    expect(await store.consumeCompanyConnectionNonce('new-owner', tenantId, 'wrong')).toBe(false);
    expect(await store.consumeCompanyConnectionNonce('second-owner', tenantId, 'nonce')).toBe(
      false,
    );
    expect(await store.consumeCompanyConnectionNonce('new-owner', tenantId, 'nonce')).toBe(true);
    expect(await store.consumeCompanyConnectionNonce('new-owner', tenantId, 'nonce')).toBe(false);
    expect(await store.beginCompanyConnection('new-owner', tenantId, 'second-attempt')).toBe(false);
  });
  it('keeps AI off after a successful connection and rejects early activation', async () => {
    expect(
      await store.saveCompanyConnection('new-owner', tenantId, {
        phoneNumberId: '2670001',
        wabaId: '267',
        displayPhoneNumber: '+5511999999999',
        credentialCiphertext: 'encrypted',
      }),
    ).toBe(true);
    expect(await store.activateCompanyAI('new-owner', tenantId)).toBe(false);
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      aiEnabled: false,
      connectionState: 'CONNECTED',
    });
    await expect(store.getCompanyCredential('2670001')).rejects.toThrow('company_not_ready');
  });
  it('persists an app response only once and pauses AI without claiming a panel user sent it', async () => {
    const message = {
      phoneNumberId: '2670001',
      externalMessageId: 'echo-267',
      to: '5511888888888',
      messageType: 'text',
      textBody: 'Vou atender pelo celular',
      sentAt: new Date(),
    };
    expect(await store.ingestWhatsAppAppEcho(message)).toBe(true);
    expect(await store.ingestWhatsAppAppEcho(message)).toBe(true);
    await db.exec('RESET ROLE');
    const conversations = await db.query(
      `SELECT control_state, human_owner_auth_subject, app_takeover_active FROM conversations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(conversations.rows).toEqual([
      { control_state: 'HUMAN_ACTIVE', human_owner_auth_subject: null, app_takeover_active: true },
    ]);
    const messages = await db.query(`SELECT direction, origin FROM messages WHERE tenant_id = $1`, [
      tenantId,
    ]);
    expect(messages.rows).toEqual([{ direction: 'OUTBOUND', origin: 'WHATSAPP_APP' }]);
    await db.exec('SET ROLE onboarding_runtime');
  });
  it('returns an inactive app takeover to AI using the existing lifecycle worker', async () => {
    await db.exec('RESET ROLE');
    await db.query(
      `UPDATE conversations SET control_updated_at = now() - interval '16 minutes' WHERE tenant_id = $1`,
      [tenantId],
    );
    await db.exec('SET ROLE onboarding_runtime');
    const database = createDatabase('memory');
    expect(await database.autoReturnInactiveHumanConversations()).toBe(1);
    await db.exec('RESET ROLE');
    expect(
      (
        await db.query(
          `SELECT control_state, app_takeover_active FROM conversations WHERE tenant_id = $1`,
          [tenantId],
        )
      ).rows,
    ).toEqual([{ control_state: 'AI_ACTIVE', app_takeover_active: false }]);
    await db.exec('SET ROLE onboarding_runtime');
  });
  it('does not silently convert a definitive handoff into an automatic return', async () => {
    await db.exec('RESET ROLE');
    await db.query(`UPDATE conversations SET control_state = 'HUMAN_ACTIVE' WHERE tenant_id = $1`, [
      tenantId,
    ]);
    await db.query(`UPDATE conversations SET app_takeover_active = false WHERE tenant_id = $1`, [
      tenantId,
    ]);
    await db.exec('SET ROLE onboarding_runtime');
    await store.ingestWhatsAppAppEcho({
      phoneNumberId: '2670001',
      externalMessageId: 'echo-268',
      to: '5511888888888',
      messageType: 'text',
      textBody: 'Continuo atendendo',
      sentAt: new Date(),
    });
    await db.exec('RESET ROLE');
    expect(
      (
        await db.query(`SELECT app_takeover_active FROM conversations WHERE tenant_id = $1`, [
          tenantId,
        ])
      ).rows[0],
    ).toEqual({ app_takeover_active: false });
    await db.exec('SET ROLE onboarding_runtime');
  });
  it('preserves a pending invitation instead of provisioning a different company', async () => {
    await db.exec('RESET ROLE');
    await db.query(
      `INSERT INTO tenant_invitations (tenant_id, email, role, token_sha256, invited_by_auth_subject, expires_at)
      VALUES ($1, 'invited@example.test', 'MEMBER', repeat('a',64), 'new-owner', now() + interval '1 day')`,
      [tenantId],
    );
    await db.exec('SET ROLE onboarding_runtime');
    expect(
      await store.provisionCompany(
        { id: 'invited-user', email: 'invited@example.test' },
        'Outra empresa',
      ),
    ).toEqual({ status: 'invitation_pending' });
  });
  it('does not create a replacement company when the previous membership was revoked', async () => {
    await db.exec('RESET ROLE');
    await db.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES ('revoked-user', 'revoked@example.test')`,
    );
    await db.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES ($1, 'revoked-user', 'MEMBER', false)`,
      [tenantId],
    );
    await db.exec('SET ROLE onboarding_runtime');
    expect(
      await store.provisionCompany(
        { id: 'revoked-user', email: 'revoked@example.test' },
        'Empresa substituta',
      ),
    ).toEqual({ status: 'membership_revoked' });
  });
  it('does not reassign a connected number to a different company', async () => {
    const other = await store.provisionCompany(
      { id: 'second-owner', email: 'second@example.test' },
      'Outra empresa',
    );
    if (!('tenantId' in other)) throw new Error('missing_second_company');
    expect(
      await store.saveCompanyConnection('second-owner', other.tenantId, {
        phoneNumberId: '2670001',
        wabaId: '267',
        displayPhoneNumber: 'phone',
        credentialCiphertext: 'other',
      }),
    ).toBe(false);
    expect(await store.getCompanyOnboarding('second-owner', other.tenantId)).toMatchObject({
      connectionState: 'NOT_CONNECTED',
      aiEnabled: false,
    });
  });
  it('only enables the owner company after published configuration and explicit activation', async () => {
    await db.exec('RESET ROLE');
    await db.query(
      `WITH published AS (INSERT INTO playbook_versions (tenant_id, version, content_markdown, content_sha256, source_refs, published_by)
      VALUES ($1, 'onboarding-test-v1', 'Conhecimento aprovado', repeat('b',64), '[]', 'test') RETURNING id)
      INSERT INTO active_playbooks (tenant_id, playbook_version_id) SELECT $1, id FROM published`,
      [tenantId],
    );
    await db.exec('SET ROLE onboarding_runtime');
    expect(await store.activateCompanyAI('second-owner', tenantId)).toBe(false);
    expect(await store.activateCompanyAI('new-owner', tenantId)).toBe(true);
    expect(await store.getCompanyCredential('2670001')).toEqual({
      tenantId,
      ciphertext: 'encrypted',
    });
    await db.exec('RESET ROLE');
    expect(
      (await db.query(`SELECT onboarding_ai_enabled FROM tenants WHERE id = $1`, [tenantId])).rows,
    ).toEqual([{ onboarding_ai_enabled: true }]);
    await db.exec('SET ROLE onboarding_runtime');
  });
  it('pauses both ingestion and sending before reconnecting the same number', async () => {
    expect(await store.pauseCompanyAI('second-owner', tenantId)).toBe(false);
    expect(await store.pauseCompanyAI('new-owner', tenantId)).toBe(true);
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      aiEnabled: false,
      connectionState: 'NEEDS_ATTENTION',
    });
    await expect(store.getCompanyCredential('2670001')).rejects.toThrow('company_not_ready');
    expect(await store.beginCompanyConnection('new-owner', tenantId, 'reconnect')).toBe(true);
    expect(await store.consumeCompanyConnectionNonce('new-owner', tenantId, 'reconnect')).toBe(
      true,
    );
    expect(
      await store.saveCompanyConnection('new-owner', tenantId, {
        phoneNumberId: 'different-phone',
        wabaId: '267',
        displayPhoneNumber: 'other',
        credentialCiphertext: 'other',
      }),
    ).toBe(false);
    await db.exec('RESET ROLE');
    expect(
      (await db.query(`SELECT onboarding_ai_enabled FROM tenants WHERE id = $1`, [tenantId])).rows,
    ).toEqual([{ onboarding_ai_enabled: false }]);
    await db.exec('SET ROLE onboarding_runtime');
  });
});
