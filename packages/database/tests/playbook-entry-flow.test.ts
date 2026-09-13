import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate, publishPlaybookVersion } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = '55555555-5555-4555-8555-555555555555';
const conversationId = '66666666-6666-4666-8666-666666666666';
const contactId = '77777777-7777-4777-8777-777777777777';
const phoneNumberId = 'phone-entry-flow-test';
const externalMessageId = 'wamid.entry.flow.inbound';

const entryFlow = {
  messages: [
    { type: 'text' as const, body: 'Mensagem um' },
    { type: 'text' as const, body: 'Mensagem dois' },
    {
      type: 'reply_buttons' as const,
      body: 'Escolha uma opção',
      buttons: [
        { id: 'HIRE', title: 'Quero contratar' },
        { id: 'HOW_IT_WORKS', title: 'Ver como funciona' },
        { id: 'QUESTIONS', title: 'Tirar dúvidas' },
      ],
    },
  ],
};

describeWithDatabase('versioned Playbook entry flow', () => {
  let admin: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO tenants (id, slug, name)
       VALUES ($1, 'entry-flow-test', 'Entry Flow Test')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, operational_status = 'ACTIVE'`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
       VALUES ($1, $2)
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantId, phoneNumberId],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5513999990001', 'Contato Entry')
       ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [contactId, tenantId],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
       VALUES ($1, $2, $3, $4, 'AI_ACTIVE')
       ON CONFLICT (id) DO UPDATE SET control_state = 'AI_ACTIVE'`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction,
         message_type, text_body, sent_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'oi', now())
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantId, conversationId, externalMessageId],
    );
  });

  afterAll(async () => {
    if (admin) await admin.end();
  });

  it('publishes entry flow immutably and exposes it to the sales worker', async () => {
    await publishPlaybookVersion(databaseUrl!, {
      tenantId,
      version: 'entry-1',
      contentMarkdown: '# Playbook\n\n## Identidade\nTeste.',
      sourceRefs: ['PLAYBOOK.md', 'ENTRY-FLOW.json'],
      publishedBy: 'test-operator',
      entryFlow,
    });

    const database = createDatabase(databaseUrl!);
    const context = await database.loadSalesContextData({
      id: '88888888-8888-4888-8888-888888888888',
      tenantId,
      conversationId,
      phoneNumberId,
      latestExternalMessageId: externalMessageId,
      generation: 1,
      claimToken: '99999999-9999-4999-8999-999999999999',
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    });

    expect(context.playbook.entryFlow).toEqual(entryFlow);
    expect(context.hasOutboundMessages).toBe(false);
    await database.close();

    await expect(
      publishPlaybookVersion(databaseUrl!, {
        tenantId,
        version: 'entry-1',
        contentMarkdown: '# Playbook\n\n## Identidade\nTeste.',
        sourceRefs: ['PLAYBOOK.md', 'ENTRY-FLOW.json'],
        publishedBy: 'test-operator',
        entryFlow: {
          messages: [{ type: 'text', body: 'Outra abertura' }],
        },
      }),
    ).rejects.toThrow('already published and immutable');
  });
});
