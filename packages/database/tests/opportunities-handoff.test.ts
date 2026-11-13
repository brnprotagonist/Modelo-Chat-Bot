import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = '88888888-8888-4888-8888-888888888881';
const contactId = '88888888-0000-4000-8000-000000000001';
const conversationId = '88888888-0000-4000-8000-000000000011';
const aiContactId = '88888888-0000-4000-8000-000000000002';
const aiConversationId = '88888888-0000-4000-8000-000000000012';
const phoneNumberId = 'phone-opportunity-handoff';
const ownerAuthSubject = 'auth-opportunity-handoff-owner';

describeWithDatabase('nova oportunidade depois de um Handoff resolvido', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ($1, 'opportunity-handoff@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerAuthSubject],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'opportunity-handoff', 'Opportunity Handoff')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
         ($1, $2, 'OWNER')
       ON CONFLICT (tenant_id, auth_subject)
       DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantId, ownerAuthSubject],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id) VALUES ($1, $2)
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantId, phoneNumberId],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, relationship)
       VALUES ($1, $2, '551198887777', 'Cliente com Handoff resolvido', 'CUSTOMER')
       ON CONFLICT (id) DO NOTHING`,
      [contactId, tenantId],
    );
    await admin.query(
      `INSERT INTO conversations (
         id, tenant_id, contact_id, phone_number_id, control_state, control_updated_at
       ) VALUES ($1, $2, $3, $4, 'HUMAN_ACTIVE', now() - interval '16 minutes')
       ON CONFLICT (id) DO UPDATE
       SET phone_number_id = EXCLUDED.phone_number_id,
           control_state = 'HUMAN_ACTIVE',
           human_owner_auth_subject = NULL,
           control_updated_at = now() - interval '16 minutes'`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, relationship)
       VALUES ($1, $2, '551198886666', 'Cliente atendido pela IA', 'CUSTOMER')
       ON CONFLICT (id) DO NOTHING`,
      [aiContactId, tenantId],
    );
    await admin.query(
      `INSERT INTO conversations (
         id, tenant_id, contact_id, phone_number_id, control_state, control_updated_at
       ) VALUES ($1, $2, $3, $4, 'AI_ACTIVE', now() - interval '1 hour')
       ON CONFLICT (id) DO UPDATE
       SET phone_number_id = EXCLUDED.phone_number_id,
           control_state = 'AI_ACTIVE',
           human_owner_auth_subject = NULL,
           control_updated_at = now() - interval '1 hour'`,
      [aiConversationId, tenantId, aiContactId, phoneNumberId],
    );
    await admin.query('DELETE FROM conversation_jobs WHERE tenant_id = $1', [tenantId]);
    await admin.query('DELETE FROM messages WHERE tenant_id = $1', [tenantId]);
    await admin.query('DELETE FROM opportunities WHERE tenant_id = $1', [tenantId]);
    await admin.query('DELETE FROM actionable_pendencies WHERE tenant_id = $1', [tenantId]);
    // Pendência que motivou o Handoff já foi resolvida por ação humana.
    await admin.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, status, closed_at
       ) VALUES (
         $1, 'HUMAN_REQUEST', 'opportunity-handoff-resolved', 'CONVERSATION', $2, $2,
         'ASSUMIR_CHAT', 'HUMAN_REQUESTED', 'RESOLVED', now() - interval '16 minutes'
       )`,
      [tenantId, conversationId],
    );
    database = createDatabase(databaseUrl);
  });

  afterAll(async () => {
    if (database) await database.close();
    if (admin) await admin.end();
  });

  async function controlState(id = conversationId): Promise<string | undefined> {
    const result = await admin.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE id = $1',
      [id],
    );
    return result.rows[0]?.control_state;
  }

  async function queuedMessage(): Promise<string | null | undefined> {
    const result = await admin.query<{ latest_external_message_id: string | null }>(
      `SELECT latest_external_message_id FROM conversation_jobs
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    return result.rows[0]?.latest_external_message_id ?? null;
  }

  it('mantém a IA silenciosa por 15 minutos e só a regra do Handoff devolve o controle', async () => {
    const created = await database.createOpportunityForClient(
      ownerAuthSubject,
      tenantId,
      contactId,
      'reformar duas cadeiras',
    );
    expect(created).toMatchObject({ status: 'ok' });

    // A criação é ação humana: a conversa continua em Handoff, com a janela
    // reiniciada, em vez de voltar imediatamente para a IA.
    expect(await controlState()).toBe('HUMAN_ACTIVE');
    const fresh = await admin.query<{ fresh: boolean }>(
      `SELECT control_updated_at > now() - interval '1 minute' AS fresh
       FROM conversations WHERE id = $1`,
      [conversationId],
    );
    expect(fresh.rows[0]?.fresh).toBe(true);

    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction,
         message_type, text_body, sent_at, received_at
       ) VALUES ($1, $2, 'wamid.opportunity-handoff.1', 'INBOUND', 'text',
                 'Ainda quero fazer', now(), now())`,
      [tenantId, conversationId],
    );

    // A mensagem recebida durante o silêncio não vira resposta antes dos 15 minutos.
    await database.resumeResolvedHandoffs();
    expect(await controlState()).toBe('HUMAN_ACTIVE');
    expect(await queuedMessage()).toBeNull();

    // Passada a janela, a IA retorna pela regra do Handoff e enfileira a resposta.
    await admin.query(
      `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
       WHERE id = $1`,
      [conversationId],
    );
    await database.resumeResolvedHandoffs();
    expect(await controlState()).toBe('AI_ACTIVE');
    expect(await queuedMessage()).toBe('wamid.opportunity-handoff.1');
  });

  it('mantém a IA respondendo quando a oportunidade nasce numa conversa com a IA', async () => {
    const created = await database.createOpportunityForClient(
      ownerAuthSubject,
      tenantId,
      aiContactId,
      'orçamento de sofá',
    );
    expect(created).toMatchObject({ status: 'ok' });

    // Sem Pendência de Handoff aberta, nenhuma ação do painel silencia a IA.
    expect(await controlState(aiConversationId)).toBe('AI_ACTIVE');
    const untouched = await admin.query<{ stale: boolean }>(
      `SELECT control_updated_at < now() - interval '30 minutes' AS stale
       FROM conversations WHERE id = $1`,
      [aiConversationId],
    );
    expect(untouched.rows[0]?.stale).toBe(true);
  });
});
