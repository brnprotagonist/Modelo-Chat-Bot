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
    expect(await store.beginCompanyConnection('new-owner', tenantId, 'cancelled')).toBe(true);
    expect(await store.cancelCompanyConnection('second-owner', tenantId, 'cancelled')).toBe(false);
    expect(await store.cancelCompanyConnection('new-owner', tenantId, 'wrong')).toBe(false);
    expect(await store.cancelCompanyConnection('new-owner', tenantId, 'cancelled')).toBe(true);
    expect(await store.consumeCompanyConnectionNonce('new-owner', tenantId, 'cancelled')).toBe(
      false,
    );
    expect(await store.beginCompanyConnection('new-owner', tenantId, 'nonce')).toBe(true);
    expect(await store.beginCompanyConnection('new-owner', tenantId, 'competing-nonce')).toBe(
      false,
    );
    expect(await store.consumeCompanyConnectionNonce('new-owner', tenantId, 'wrong')).toBe(false);
    expect(await store.consumeCompanyConnectionNonce('second-owner', tenantId, 'nonce')).toBe(
      false,
    );
    expect(await store.consumeCompanyConnectionNonce('new-owner', tenantId, 'nonce')).toBe(true);
    expect(await store.cancelCompanyConnection('new-owner', tenantId, 'nonce')).toBe(false);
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
  it('requires accepted sync requests and a signed protocol result without importing old messages', async () => {
    const database = createDatabase('memory');
    expect(await database.claimCompanyDataSync('second-owner', tenantId, 'CONTACTS')).toBeNull();
    const contacts = await database.claimCompanyDataSync('new-owner', tenantId, 'CONTACTS');
    expect(contacts).not.toBeNull();
    expect(await database.claimCompanyDataSync('new-owner', tenantId, 'CONTACTS')).toBeNull();
    await database.completeCompanyDataSync('new-owner', tenantId, {
      kind: 'CONTACTS',
      generation: contacts!.generation,
      outcome: 'ACCEPTED',
      requestId: 'contacts-receipt',
    });
    const history = await database.claimCompanyDataSync('new-owner', tenantId, 'HISTORY');
    expect(history).not.toBeNull();
    const event = {
      kind: 'HISTORY' as const,
      wabaId: '267',
      phoneNumberId: '2670001',
      digest: 'c'.repeat(64),
      phase: 0, // Empty later phases do not emit webhooks; progress is overall completion.
      chunkOrder: 1,
      progress: 100,
      errorCode: null,
    };
    expect(await database.recordCoexistenceEvent(event)).toBe(true);
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      syncState: 'PENDING',
    });
    await database.completeCompanyDataSync('new-owner', tenantId, {
      kind: 'HISTORY',
      generation: history!.generation,
      outcome: 'ACCEPTED',
      requestId: 'history-receipt',
    });
    expect(await database.recordCoexistenceEvent(event)).toBe(true);
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      syncState: 'COMPLETE',
      syncProgress: 100,
      aiEnabled: false,
    });
    await db.exec('RESET ROLE');
    expect(
      (await db.query('SELECT count(*)::int AS count FROM coexistence_sync_events')).rows,
    ).toEqual([{ count: 1 }]);
    expect((await db.query('SELECT count(*)::int AS count FROM messages')).rows).toEqual([
      { count: 0 },
    ]);
    await db.exec('SET ROLE onboarding_runtime');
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
  it.each([
    { state: 'draft-only', profile: false, playbook: false },
    { state: 'playbook-only', profile: false, playbook: true },
    { state: 'profile-only', profile: true, playbook: false },
    { state: 'both-published', profile: true, playbook: true },
  ])(
    'requires both tenant publications for readiness and activation: $state',
    async ({ profile, playbook }) => {
      await db.exec('RESET ROLE');
      await db.query(
        `INSERT INTO assistant_drafts (tenant_id, assistant_name, personality, objective_text, updated_by_auth_subject)
      VALUES ($1, 'Assistente', 'FRIENDLY_CLOSE', 'Atender clientes', 'new-owner') ON CONFLICT DO NOTHING`,
        [tenantId],
      );
      await db.query(
        `WITH published AS (INSERT INTO playbook_versions (tenant_id, version, content_markdown, content_sha256, source_refs, published_by)
      VALUES ($1, 'onboarding-test-v1', 'Conhecimento aprovado', repeat('b',64), '[]', 'test') ON CONFLICT DO NOTHING RETURNING id)
      SELECT id FROM published`,
        [tenantId],
      );
      await db.query(
        `INSERT INTO assistant_profile_versions (tenant_id, version, draft_revision, assistant_name, personality, objective_text, published_by_auth_subject)
      VALUES ($1, 1, 1, 'Assistente', 'FRIENDLY_CLOSE', 'Atender clientes', 'new-owner') ON CONFLICT DO NOTHING`,
        [tenantId],
      );
      await db.query(`DELETE FROM active_playbooks WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM assistant_profile_active WHERE tenant_id = $1`, [tenantId]);
      if (playbook)
        await db.query(
          `INSERT INTO active_playbooks (tenant_id, playbook_version_id)
        SELECT tenant_id, id FROM playbook_versions WHERE tenant_id = $1 AND version = 'onboarding-test-v1'`,
          [tenantId],
        );
      if (profile)
        await db.query(`INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)`, [
          tenantId,
        ]);
      await db.exec('SET ROLE onboarding_runtime');
      const ready = profile && playbook;
      expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
        assistantReady: ready,
        aiEnabled: false,
        connectionState: 'CONNECTED',
        syncState: 'COMPLETE',
      });
      expect(await store.activateCompanyAI('second-owner', tenantId)).toBe(false);
      expect(await store.activateCompanyAI('new-owner', tenantId)).toBe(ready);
      expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
        aiEnabled: ready,
      });
      await db.exec('RESET ROLE');
      expect(
        (await db.query(`SELECT onboarding_ai_enabled FROM tenants WHERE id = $1`, [tenantId]))
          .rows,
      ).toEqual([{ onboarding_ai_enabled: ready }]);
      expect(
        (
          await db.query(
            `SELECT count(*)::int AS count FROM audit_events WHERE tenant_id = $1 AND action = 'COMPANY_AI_ACTIVATED'`,
            [tenantId],
          )
        ).rows,
      ).toEqual([{ count: ready ? 1 : 0 }]);
      await db.exec('SET ROLE onboarding_runtime');
      if (ready) {
        expect(await store.getCompanyCredential('2670001')).toEqual({
          tenantId,
          ciphertext: 'encrypted',
        });
        const other = await store.provisionCompany(
          { id: 'second-owner', email: 'second@example.test' },
          'Outra empresa',
        );
        if (!('tenantId' in other)) throw new Error('missing_second_company');
        expect(await store.getCompanyOnboarding('second-owner', other.tenantId)).toMatchObject({
          assistantReady: false,
          aiEnabled: false,
        });
        expect(await store.activateCompanyAI('second-owner', other.tenantId)).toBe(false);
      }
    },
  );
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
  it('invalidates removed credentials and blocks uncorrelated history on reauthorization', async () => {
    const database = createDatabase('memory');
    expect(
      await database.recordCoexistenceEvent({
        kind: 'DISCONNECTED',
        wabaId: 'wrong-waba',
        displayPhoneNumber: '5511999999999',
        digest: 'd'.repeat(64),
      }),
    ).toBe(false);
    expect(
      await database.recordCoexistenceEvent({
        kind: 'DISCONNECTED',
        wabaId: '267',
        displayPhoneNumber: '5511999999999',
        digest: 'e'.repeat(64),
      }),
    ).toBe(true);
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      aiEnabled: false,
      connectionState: 'NEEDS_ATTENTION',
      syncState: 'NEEDS_ATTENTION',
    });
    await expect(store.getCompanyCredential('2670001')).rejects.toThrow('company_not_ready');
    expect(
      await store.saveCompanyConnection('new-owner', tenantId, {
        phoneNumberId: '2670001',
        wabaId: '267',
        displayPhoneNumber: '+5511999999999',
        credentialCiphertext: 'new-ciphertext',
      }),
    ).toBe(true);
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      aiEnabled: false,
      syncState: 'NEEDS_ATTENTION',
      syncProgress: 0,
      syncCanStart: false,
    });
    expect(await database.claimCompanyDataSync('new-owner', tenantId, 'HISTORY')).toBeNull();
    expect(await database.claimCompanyDataSync('new-owner', tenantId, 'CONTACTS')).toBeNull();
    await database.recordCoexistenceEvent({
      kind: 'HISTORY',
      wabaId: '267',
      phoneNumberId: '2670001',
      digest: '9'.repeat(64),
      phase: 0,
      chunkOrder: 9,
      progress: 100,
      errorCode: null,
    });
    expect(await store.getCompanyOnboarding('new-owner', tenantId)).toMatchObject({
      syncState: 'NEEDS_ATTENTION',
      syncProgress: 0,
    });
    expect(await store.activateCompanyAI('new-owner', tenantId)).toBe(false);
  });
  it('does not repeat an uncertain one-shot request even after the browser retries', async () => {
    await db.exec('RESET ROLE');
    await db.exec(
      `INSERT INTO admin_identities (auth_subject, email) VALUES ('uncertain-owner', 'uncertain@example.test')`,
    );
    await db.exec('SET ROLE onboarding_runtime');
    const company = await store.provisionCompany(
      { id: 'uncertain-owner', email: 'uncertain@example.test' },
      'Resultado incerto',
    );
    if (!('tenantId' in company)) throw new Error('missing_company');
    const uncertainTenant = company.tenantId;
    await store.saveCompanyConnection('uncertain-owner', uncertainTenant, {
      phoneNumberId: '2670004',
      wabaId: '270',
      displayPhoneNumber: '+5511666666666',
      credentialCiphertext: 'encrypted',
    });
    const database = createDatabase('memory');
    const claim = await database.claimCompanyDataSync(
      'uncertain-owner',
      uncertainTenant,
      'CONTACTS',
    );
    expect(claim).not.toBeNull();
    await database.completeCompanyDataSync('uncertain-owner', uncertainTenant, {
      kind: 'CONTACTS',
      generation: claim!.generation,
      outcome: 'UNCERTAIN',
      requestId: null,
    });
    expect(
      await database.claimCompanyDataSync('uncertain-owner', uncertainTenant, 'CONTACTS'),
    ).toBeNull();
    expect(await store.getCompanyOnboarding('uncertain-owner', uncertainTenant)).toMatchObject({
      syncState: 'NEEDS_ATTENTION',
    });
    expect(await store.activateCompanyAI('uncertain-owner', uncertainTenant)).toBe(false);
  });
  it('accepts the Meta history-declined event without importing history or bypassing other requirements', async () => {
    await db.exec('RESET ROLE');
    await db.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES ('consent-owner', 'consent@example.test')`,
    );
    await db.exec('SET ROLE onboarding_runtime');
    const company = await store.provisionCompany(
      { id: 'consent-owner', email: 'consent@example.test' },
      'Empresa sem histórico',
    );
    if (!('tenantId' in company)) throw new Error('missing_company');
    await store.saveCompanyConnection('consent-owner', company.tenantId, {
      phoneNumberId: '2670003',
      wabaId: '269',
      displayPhoneNumber: '+5511777777777',
      credentialCiphertext: 'encrypted',
    });
    const database = createDatabase('memory');
    for (const kind of ['CONTACTS', 'HISTORY'] as const) {
      const claim = await database.claimCompanyDataSync('consent-owner', company.tenantId, kind);
      await database.completeCompanyDataSync('consent-owner', company.tenantId, {
        kind,
        generation: claim!.generation,
        outcome: 'ACCEPTED',
        requestId: `${kind}-receipt`,
      });
    }
    await database.recordCoexistenceEvent({
      kind: 'HISTORY',
      wabaId: '269',
      phoneNumberId: '2670003',
      digest: 'f'.repeat(64),
      phase: null,
      chunkOrder: null,
      progress: null,
      errorCode: 2593109,
    });
    expect(await store.getCompanyOnboarding('consent-owner', company.tenantId)).toMatchObject({
      aiEnabled: false,
      syncState: 'DECLINED',
    });
    expect(await store.activateCompanyAI('consent-owner', company.tenantId)).toBe(false); // No published assistant.
    await db.exec('RESET ROLE');
    await db.query(
      `UPDATE company_onboarding SET sync_completed_at = NULL, sync_deadline_at = now() - interval '1 minute' WHERE tenant_id = $1`,
      [company.tenantId],
    );
    await db.exec('SET ROLE onboarding_runtime');
    expect(await store.getCompanyOnboarding('consent-owner', company.tenantId)).toMatchObject({
      syncState: 'NEEDS_ATTENTION',
    });
    expect(
      await database.claimCompanyDataSync('consent-owner', company.tenantId, 'HISTORY'),
    ).toBeNull();
  });
});
