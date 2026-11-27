import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { configureWhatsAppIntegration, migrate } from '@pulso/database';
import { encryptSecret } from '../src/kapso/crypto.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');

const tenantId = '60606060-6060-4060-8060-606060606060';
const otherTenantId = '60606060-6060-4060-8060-606060606061';
const platformOwnedTenantId = '60606060-6060-4060-8060-606060606062';

await migrate(databaseUrl);
const pool = new Pool({ connectionString: databaseUrl });
await pool.query(
  `INSERT INTO admin_identities (auth_subject, email, display_name)
   VALUES ('auth-e2e-owner', 'daniel-e2e@example.test', 'Daniel Prado')
   ON CONFLICT (auth_subject) DO UPDATE
   SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
);
await pool.query(
  `INSERT INTO admin_identities (auth_subject, email, display_name)
   VALUES ('auth-platform-e2e', 'platform-e2e@example.test', 'Admin Pulso')
   ON CONFLICT (auth_subject) DO UPDATE
   SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
);
await pool.query(
  `INSERT INTO platform_admins (auth_subject, is_active)
   VALUES ('auth-platform-e2e', true)
   ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
);
await pool.query(
  `INSERT INTO tenants (id, slug, name)
   VALUES ($1, 'e2e-robinson', 'Robinson & Robinson Tapeçaria')
   ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name`,
  [tenantId],
);
await pool.query(
  `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
   VALUES ($1, 'auth-e2e-owner', 'OWNER', true)
   ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
  [tenantId],
);

await pool.query(
  "INSERT INTO tenants (id, slug, name) VALUES ($1, 'e2e-platform-owned', 'Empresa do fundador') ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name",
  [platformOwnedTenantId],
);
await pool.query(
  "INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES ($1, 'auth-platform-e2e', 'OWNER', true) ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true",
  [platformOwnedTenantId],
);

await configureWhatsAppIntegration(databaseUrl, {
  tenantId: tenantId,
  phoneNumberId: 'phone-robinson-e2e',
});
await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
  VALUES ('auth-other', 'other@example.test', 'Outro Usuário') ON CONFLICT (auth_subject) DO NOTHING`);
await pool.query(
  `INSERT INTO tenants (id, slug, name)
   VALUES ($1, 'outro-tenant-e2e', 'Outro Tenant') ON CONFLICT (id) DO NOTHING`,
  [otherTenantId],
);
await pool.query(
  `INSERT INTO memberships (tenant_id, auth_subject, role)
   VALUES ($1, 'auth-other', 'OWNER') ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
  [otherTenantId],
);
await pool.query(
  `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
   VALUES ('60606060-6060-4060-8060-606060606071', $1, '5513999999001', 'Contato Outro Tenant')
   ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
  [otherTenantId],
);
await pool.query(
  `INSERT INTO conversations (id, tenant_id, contact_id, control_state)
   VALUES ('60606060-6060-4060-8060-606060606081', $1, '60606060-6060-4060-8060-606060606071', 'AI_ACTIVE')
   ON CONFLICT (id) DO UPDATE SET contact_id = EXCLUDED.contact_id`,
  [otherTenantId],
);
await pool.query(
  `INSERT INTO messages (
     tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at, received_at
   ) VALUES (
     $1, '60606060-6060-4060-8060-606060606081', 'wamid.e2e.other.tenant',
     'INBOUND', 'text', 'Mensagem exclusiva do outro tenant', now(), now()
   ) ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
  [otherTenantId],
);
await pool.query(
  `INSERT INTO opportunities (
     id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
     signals, signal_history, classification_reason, next_best_action,
     proposed_action, summary
   ) VALUES (
     '60606060-6060-4060-8060-6060606060a1', $1,
     '60606060-6060-4060-8060-606060606081', '60606060-6060-4060-8060-606060606071',
     'DISCOVERY', 'MORNO', '[]'::jsonb, '[]'::jsonb,
     'Classificação E2E do card.', 'Pedir a foto do sofá.', 'REPLY_ONLY', $2::jsonb
   )
   ON CONFLICT (id) DO UPDATE SET
     classification_reason = EXCLUDED.classification_reason,
     next_best_action = EXCLUDED.next_best_action,
     summary = EXCLUDED.summary`,
  [
    otherTenantId,
    JSON.stringify({
      facts: [],
      updates: [],
      objection: null,
      ownerSummary:
        'Cliente quer reformar o sofá.\nAinda faltam fotos.\nPróximo passo: pedir a foto.',
    }),
  ],
);
await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
  VALUES ('auth-e2e-team-member', 'e2e-team-member@example.test', 'Membro E2E')
  ON CONFLICT (auth_subject) DO UPDATE
  SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`);
const settingsPlaybook = await pool.query<{ id: string }>(
  `INSERT INTO playbook_versions (
     tenant_id, version, content_markdown, content_sha256, source_refs, published_by
   ) VALUES (
     $1, 'v0.4-e2e-ticket58', '# Playbook E2E',
     'e2e-ticket58-hash', '["catalogo-aprovado","validacao-proprietario"]'::jsonb, 'pulso-e2e'
   )
   ON CONFLICT (tenant_id, version) DO NOTHING
   RETURNING id`,
  [tenantId],
);
const settingsPlaybookId =
  settingsPlaybook.rows[0]?.id ??
  (
    await pool.query<{ id: string }>(
      `SELECT id FROM playbook_versions
       WHERE tenant_id = $1
         AND version = 'v0.4-e2e-ticket58'`,
      [tenantId],
    )
  ).rows[0]!.id;
await pool.query(
  `INSERT INTO active_playbooks (tenant_id, playbook_version_id)
   VALUES ($1, $2)
   ON CONFLICT (tenant_id) DO UPDATE SET playbook_version_id = EXCLUDED.playbook_version_id`,
  [tenantId, settingsPlaybookId],
);
// O Meu Assistente publicado é a fonte real do WhatsApp. A área "Versão publicada"
// lê esta versão ativa, então ela precisa existir mesmo antes de qualquer teste publicar.
// Em banco reaproveitado, mantém a versão ativa existente: voltar para a 1 duplicaria
// o número na próxima publicação.
const activeAssistantProfile = await pool.query(
  'SELECT 1 FROM assistant_profile_active WHERE tenant_id = $1',
  [tenantId],
);
if (activeAssistantProfile.rowCount === 0) {
  await pool.query(
    `INSERT INTO assistant_profile_versions
     (tenant_id, version, draft_revision, assistant_name, personality, objective_text,
      instructions_text, published_at, published_by_auth_subject)
     VALUES ($1, 1, 999999, 'Lia E2E', 'FRIENDLY_CLOSE',
       'Atender os clientes da Robinson & Robinson.', '', '2026-11-20T15:30:00Z', 'auth-e2e-owner')
     ON CONFLICT (tenant_id, version) DO NOTHING`,
    [tenantId],
  );
  await pool.query(
    `INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [tenantId],
  );
}
const previousMonthBase = new Date();
previousMonthBase.setUTCMonth(previousMonthBase.getUTCMonth() - 1, 15);
previousMonthBase.setUTCHours(12, 0, 0, 0);
const at = (minutes: number) => new Date(previousMonthBase.getTime() + minutes * 60_000);
const metricContacts = [
  ['a1000000-0000-4000-8000-000000000001', '5513000057001', 'Métrica Cliente 1', 'CUSTOMER'],
  ['a1000000-0000-4000-8000-000000000002', '5513000057002', 'Métrica Cliente 2', 'LEAD'],
  ['a1000000-0000-4000-8000-000000000003', '5513000057003', 'Métrica Cliente 3', 'LEAD'],
  ['a1000000-0000-4000-8000-000000000004', '5513000057004', 'Métrica Cliente 4', 'LEAD'],
] as const;
const metricConversations = [
  'a2000000-0000-4000-8000-000000000001',
  'a2000000-0000-4000-8000-000000000002',
  'a2000000-0000-4000-8000-000000000003',
  'a2000000-0000-4000-8000-000000000004',
] as const;
const metricOpportunities = [
  'a3000000-0000-4000-8000-000000000001',
  'a3000000-0000-4000-8000-000000000002',
  'a3000000-0000-4000-8000-000000000003',
  'a3000000-0000-4000-8000-000000000004',
] as const;
const metricQuotes = [
  'a4000000-0000-4000-8000-000000000001',
  'a4000000-0000-4000-8000-000000000002',
  'a4000000-0000-4000-8000-000000000003',
] as const;

for (let index = 0; index < metricContacts.length; index += 1) {
  const [id, whatsappUserId, displayName, relationship] = metricContacts[index]!;
  await pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, relationship)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE
     SET whatsapp_user_id = EXCLUDED.whatsapp_user_id,
         display_name = EXCLUDED.display_name,
         relationship = EXCLUDED.relationship`,
    [id, tenantId, whatsappUserId, displayName, relationship],
  );
  await pool.query(
    `INSERT INTO conversations (id, tenant_id, contact_id, control_state)
     VALUES ($1, $2, $3, 'AI_ACTIVE')
     ON CONFLICT (id) DO UPDATE SET contact_id = EXCLUDED.contact_id`,
    [metricConversations[index], tenantId, id],
  );
  const startedAt = at(index * 60);
  const result = index === 0 ? 'WON' : index === 3 ? 'LOST' : null;
  const summary =
    index === 2
      ? {
          facts: [
            { key: 'peca_reforma', value: 'Sofá de 3 lugares' },
            { key: 'objetivo_do_cliente', value: 'Trocar tecido e espuma' },
            { key: 'dor_principal', value: 'Assento afundado e tecido gasto' },
            { key: 'medida', value: '2,10 m' },
            { key: 'localizacao', value: 'Maitinga, Bertioga' },
            { key: 'visita_tecnica', value: 'Aceitou visita sem custo' },
            { key: 'evidencia_enviada', value: 'Fotos do sofá enviadas pelo WhatsApp' },
          ],
          updates: [],
          objection: null,
        }
      : { facts: [], updates: [], objection: null };
  await pool.query(
    `INSERT INTO opportunities (
       id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
       signals, signal_history, classification_reason, next_best_action,
       proposed_action, summary, result, won_at, won_by_auth_subject,
       lost_reason, lost_at, lost_by_auth_subject, started_at, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $14, '[]'::jsonb, '[]'::jsonb,
       'Fixture E2E de métricas.', 'Continuar conforme o estado real.', 'NONE',
       $15::jsonb,
       $6, $7, $8, $9, $10, $11, $12, $12, $13
     )
     ON CONFLICT (id) DO UPDATE SET
       commercial_stage = EXCLUDED.commercial_stage,
       temperature = EXCLUDED.temperature,
       result = EXCLUDED.result,
       won_at = EXCLUDED.won_at,
       won_by_auth_subject = EXCLUDED.won_by_auth_subject,
       lost_reason = EXCLUDED.lost_reason,
       lost_at = EXCLUDED.lost_at,
       lost_by_auth_subject = EXCLUDED.lost_by_auth_subject,
       summary = EXCLUDED.summary,
       started_at = EXCLUDED.started_at,
       created_at = EXCLUDED.created_at,
       updated_at = EXCLUDED.updated_at`,
    [
      metricOpportunities[index],
      tenantId,
      metricConversations[index],
      id,
      result ?? 'DISCOVERY',
      result,
      result === 'WON' ? at(45) : null,
      result === 'WON' ? 'auth-e2e-owner' : null,
      result === 'LOST' ? 'PRICE' : null,
      result === 'LOST' ? at(210) : null,
      result === 'LOST' ? 'auth-e2e-owner' : null,
      startedAt,
      result === 'LOST' ? at(210) : result === 'WON' ? at(45) : startedAt,
      index === 2 ? 'QUENTE' : 'MORNO',
      JSON.stringify(summary),
    ],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type,
       text_body, sent_at, received_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Mensagem do baseline E2E', $4, $4)
     ON CONFLICT (tenant_id, external_message_id) DO UPDATE
     SET sent_at = EXCLUDED.sent_at, received_at = EXCLUDED.received_at`,
    [tenantId, metricConversations[index], `wamid.e2e.metrics.in.${index + 1}`, at(index * 60 + 1)],
  );
}

for (let index = 0; index < metricQuotes.length; index += 1) {
  const readyAt = at(index * 60 + (index + 1) * 10);
  await pool.query(
    `INSERT INTO quote_requests (
       id, tenant_id, contact_id, conversation_id, opportunity_id,
       source_external_message_id, scope_snapshot, scope_fingerprint, status,
       created_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, '{"facts":[],"updates":[]}'::jsonb, $7, $8, $9, $9)
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at`,
    [
      metricQuotes[index],
      tenantId,
      metricContacts[index]![0],
      metricConversations[index],
      metricOpportunities[index],
      `wamid.e2e.metrics.in.${index + 1}`,
      `e2e-metrics-scope-${index + 1}`,
      'SENT',
      readyAt,
    ],
  );
}

for (const [index, amountCents] of [120_000, 80_000].entries()) {
  const presentedAt = at(index * 60 + (index + 1) * 10 + 5);
  await pool.query(
    `INSERT INTO quote_versions (
       tenant_id, quote_request_id, version, value_type, amount_cents, conditions,
       approved_by_auth_subject, approved_at, send_state, external_message_id,
       presented_at, expires_at
     ) VALUES ($1, $2, 1, 'FINAL', $3, 'Condição E2E', 'auth-e2e-owner', $4::timestamptz, 'SENT', $5, $4::timestamptz, $4::timestamptz + interval '7 days')
     ON CONFLICT (tenant_id, quote_request_id, version) DO UPDATE SET
       amount_cents = EXCLUDED.amount_cents,
       send_state = EXCLUDED.send_state,
       presented_at = EXCLUDED.presented_at,
       expires_at = EXCLUDED.expires_at`,
    [
      tenantId,
      metricQuotes[index],
      amountCents,
      presentedAt,
      `wamid.e2e.metrics.quote.${index + 1}`,
    ],
  );
  const paymentMessageId = `wamid.e2e.metrics.payment.${index + 1}`;
  const receiptAt = at(index * 60 + 40);
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type,
       text_body, sent_at, received_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Comprovante baseline E2E', $4, $4)
     ON CONFLICT (tenant_id, external_message_id) DO UPDATE
     SET sent_at = EXCLUDED.sent_at, received_at = EXCLUDED.received_at`,
    [tenantId, metricConversations[index], paymentMessageId, receiptAt],
  );
  await pool.query(
    `INSERT INTO payment_verifications (
       id, tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
       quote_version, source_external_message_id, status, confirmed_amount_cents,
       verified_by_auth_subject, verified_at, receipt_received_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9, $10, $11, $12, $12)
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status,
       confirmed_amount_cents = EXCLUDED.confirmed_amount_cents,
       verified_by_auth_subject = EXCLUDED.verified_by_auth_subject,
       verified_at = EXCLUDED.verified_at,
       receipt_received_at = EXCLUDED.receipt_received_at,
       updated_at = EXCLUDED.updated_at`,
    [
      `a5000000-0000-4000-8000-00000000000${index + 1}`,
      tenantId,
      metricContacts[index]![0],
      metricConversations[index],
      metricOpportunities[index],
      metricQuotes[index],
      paymentMessageId,
      index === 0 ? 'CONFIRMED' : 'PENDING_VERIFICATION',
      index === 0 ? amountCents : null,
      index === 0 ? 'auth-e2e-owner' : null,
      index === 0 ? at(45) : null,
      receiptAt,
    ],
  );
}

const takeover = await pool.query<{ id: string }>(
  `SELECT id FROM audit_events
   WHERE tenant_id = $1 AND action = 'CONVERSATION_TAKEOVER'
     AND target_type = 'CONVERSATION' AND target_id = $2
   ORDER BY created_at LIMIT 1`,
  [tenantId, metricConversations[1]],
);
if (takeover.rows[0]) {
  await pool.query(`UPDATE audit_events SET created_at = $2 WHERE id = $1`, [
    takeover.rows[0].id,
    at(130),
  ]);
} else {
  await pool.query(
    `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id, created_at)
     VALUES ($1, 'auth-e2e-owner', 'CONVERSATION_TAKEOVER', 'CONVERSATION', $2, $3)`,
    [tenantId, metricConversations[1], at(130)],
  );
}

const funnelQuoteContactId = 'b3420000-0000-4000-8000-000000000001';
const funnelQuoteConversationId = 'b3420000-0000-4000-8000-000000000002';
const funnelQuoteOpportunityId = 'b3420000-0000-4000-8000-000000000003';
const funnelQuoteRequestId = 'b3420000-0000-4000-8000-000000000004';
const funnelScope = {
  facts: [
    { key: 'item', value: 'Sofá 3 lugares' },
    { key: 'medidas', value: '2,10 m' },
  ],
  updates: [],
};
const funnelFingerprint = createHash('sha256').update(JSON.stringify(funnelScope)).digest('hex');

// #342: Orçamento aguardando valor, um comprovante para recusar e outro para confirmar.
await pool.query(
  `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
   VALUES ($1, $2, '5513993420001', 'Cliente Funil Orçamento', 'Aguardando orçamento')
   ON CONFLICT (id) DO UPDATE
   SET display_name = EXCLUDED.display_name, stage = EXCLUDED.stage`,
  [funnelQuoteContactId, tenantId],
);
await pool.query(
  `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
   VALUES ($1, $2, $3, 'phone-robinson-e2e', 'HUMAN_ACTIVE')
   ON CONFLICT (id) DO UPDATE SET contact_id = EXCLUDED.contact_id`,
  [funnelQuoteConversationId, tenantId, funnelQuoteContactId],
);
await pool.query(
  `INSERT INTO messages (
     tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at, received_at
   ) VALUES ($1, $2, 'wamid.e2e.funnel.quote.in', 'INBOUND', 'text',
     'Quero orçamento para reformar o sofá de 3 lugares.', now(), now())
   ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
  [tenantId, funnelQuoteConversationId],
);
await pool.query(
  `INSERT INTO opportunities (
     id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
     signals, signal_history, classification_reason, next_best_action,
     proposed_action, summary
   ) VALUES ($1, $2, $3, $4, 'OFFER', 'QUENTE', '[]'::jsonb, '[]'::jsonb,
     'Cliente pediu o valor do serviço.', 'Enviar o orçamento.', 'REQUEST_QUOTE', $5::jsonb)
   ON CONFLICT (id) DO UPDATE SET
     commercial_stage = EXCLUDED.commercial_stage,
     next_best_action = EXCLUDED.next_best_action,
     summary = EXCLUDED.summary`,
  [
    funnelQuoteOpportunityId,
    tenantId,
    funnelQuoteConversationId,
    funnelQuoteContactId,
    JSON.stringify({ facts: funnelScope.facts, updates: [], objection: null }),
  ],
);
await pool.query(
  `INSERT INTO quote_requests (
     id, tenant_id, contact_id, conversation_id, opportunity_id,
     source_external_message_id, scope_snapshot, scope_fingerprint, status
   ) VALUES ($1, $2, $3, $4, $5, 'wamid.e2e.funnel.quote.in', $6::jsonb, $7, 'PENDING')
   ON CONFLICT (id) DO UPDATE SET
     status = EXCLUDED.status,
     scope_snapshot = EXCLUDED.scope_snapshot,
     scope_fingerprint = EXCLUDED.scope_fingerprint`,
  [
    funnelQuoteRequestId,
    tenantId,
    funnelQuoteContactId,
    funnelQuoteConversationId,
    funnelQuoteOpportunityId,
    JSON.stringify(funnelScope),
    funnelFingerprint,
  ],
);

const funnelReceipts = [
  {
    suffix: 'receipt',
    contactId: 'b3420000-0000-4000-8000-000000000005',
    conversationId: 'b3420000-0000-4000-8000-000000000006',
    opportunityId: 'b3420000-0000-4000-8000-000000000007',
    quoteRequestId: 'b3420000-0000-4000-8000-000000000008',
    verificationId: 'b3420000-0000-4000-8000-000000000009',
    contactName: 'Cliente Funil Comprovante',
    phone: '5513993420002',
    externalMessageId: 'wamid.e2e.funnel.receipt.in',
    amountCents: 100_000,
  },
  {
    suffix: 'confirm',
    contactId: 'b3420000-0000-4000-8000-00000000000a',
    conversationId: 'b3420000-0000-4000-8000-00000000000b',
    opportunityId: 'b3420000-0000-4000-8000-00000000000c',
    quoteRequestId: 'b3420000-0000-4000-8000-00000000000d',
    verificationId: 'b3420000-0000-4000-8000-00000000000e',
    contactName: 'Cliente Funil Compra',
    phone: '5513993420003',
    externalMessageId: 'wamid.e2e.funnel.confirm.in',
    amountCents: 80_000,
  },
] as const;

for (const receipt of funnelReceipts) {
  await pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
     VALUES ($1, $2, $3, $4, 'Comprovante enviado')
     ON CONFLICT (id) DO UPDATE
     SET display_name = EXCLUDED.display_name, stage = EXCLUDED.stage`,
    [receipt.contactId, tenantId, receipt.phone, receipt.contactName],
  );
  await pool.query(
    `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
     VALUES ($1, $2, $3, 'phone-robinson-e2e', 'HUMAN_ACTIVE')
     ON CONFLICT (id) DO UPDATE SET contact_id = EXCLUDED.contact_id`,
    [receipt.conversationId, tenantId, receipt.contactId],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at, received_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Paguei, segue o comprovante.', now(), now())
     ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
    [tenantId, receipt.conversationId, receipt.externalMessageId],
  );
  await pool.query(
    `INSERT INTO opportunities (
       id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
       signals, signal_history, classification_reason, next_best_action,
       proposed_action, summary
     ) VALUES ($1, $2, $3, $4, 'PAYMENT_PENDING_VERIFICATION', 'QUENTE',
       '[]'::jsonb, '[]'::jsonb, 'Comprovante enviado pelo cliente.',
       'Conferir o pagamento.', 'REPLY_ONLY',
       '{"facts":[],"updates":[],"objection":null}'::jsonb)
     ON CONFLICT (id) DO UPDATE SET
       commercial_stage = EXCLUDED.commercial_stage,
       next_best_action = EXCLUDED.next_best_action`,
    [receipt.opportunityId, tenantId, receipt.conversationId, receipt.contactId],
  );
  await pool.query(
    `INSERT INTO quote_requests (
       id, tenant_id, contact_id, conversation_id, opportunity_id,
       source_external_message_id, scope_snapshot, scope_fingerprint, status
     ) VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, $7, 'SENT')
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [
      receipt.quoteRequestId,
      tenantId,
      receipt.contactId,
      receipt.conversationId,
      receipt.opportunityId,
      receipt.externalMessageId,
      `e2e-funnel-${receipt.suffix}`,
    ],
  );
  await pool.query(
    `INSERT INTO quote_versions (
       tenant_id, quote_request_id, version, value_type, amount_cents, conditions,
       approved_by_auth_subject, approved_at, send_state, presented_at, expires_at
     ) VALUES ($1, $2, 1, 'FINAL', $3, NULL, 'auth-e2e-owner', now(), 'SENT',
       now(), now() + interval '7 days')
     ON CONFLICT (tenant_id, quote_request_id, version) DO UPDATE SET
       amount_cents = EXCLUDED.amount_cents,
       send_state = EXCLUDED.send_state`,
    [tenantId, receipt.quoteRequestId, receipt.amountCents],
  );
  await pool.query(
    `INSERT INTO payment_verifications (
       id, tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
       quote_version, source_external_message_id, receipt_received_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, now(), now())
     ON CONFLICT (id) DO UPDATE SET
       status = 'PENDING_VERIFICATION',
       receipt_received_at = EXCLUDED.receipt_received_at,
       updated_at = EXCLUDED.updated_at`,
    [
      receipt.verificationId,
      tenantId,
      receipt.contactId,
      receipt.conversationId,
      receipt.opportunityId,
      receipt.quoteRequestId,
      receipt.externalMessageId,
    ],
  );
}

// #442: pagamento confirmado de uma reserva provisória da agenda.
const agendaPaymentContactId = 'b3430000-0000-4000-8000-000000000001';
const agendaPaymentConversationId = 'b3430000-0000-4000-8000-000000000002';
const agendaPaymentOpportunityId = 'b3430000-0000-4000-8000-000000000003';
const agendaPaymentQuoteRequestId = 'b3430000-0000-4000-8000-000000000004';
const agendaPaymentVerificationId = 'b3430000-0000-4000-8000-000000000005';
const agendaPaymentReservationId = 'b3430000-0000-4000-8000-000000000006';
const agendaBusyContactId = 'b3430000-0000-4000-8000-000000000011';
const agendaBusyConversationId = 'b3430000-0000-4000-8000-000000000012';
const agendaBusyOpportunityId = 'b3430000-0000-4000-8000-000000000013';
const agendaBusyQuoteRequestId = 'b3430000-0000-4000-8000-000000000014';
const agendaBusyVerificationId = 'b3430000-0000-4000-8000-000000000015';
const agendaBusyReservationId = 'b3430000-0000-4000-8000-000000000016';
const agendaServiceId = 'svc_agenda_e2e_442';
const agendaPaymentStartsAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
agendaPaymentStartsAt.setUTCHours(14, 0, 0, 0);
const agendaPaymentEndsAt = new Date(agendaPaymentStartsAt.getTime() + 30 * 60_000);

await pool.query(
  `INSERT INTO google_calendar_settings (
     tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
   ) VALUES ($1, 30, '[]', $2::jsonb, now(), 'auth-e2e-owner')
   ON CONFLICT (tenant_id) DO UPDATE SET services = EXCLUDED.services`,
  [
    tenantId,
    JSON.stringify([
      { catalogItemId: agendaServiceId, name: 'Corte agenda', durationMinutes: 30, capacity: 1 },
    ]),
  ],
);
await pool.query(
  `INSERT INTO tenant_google_calendar_connections (
     tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, updated_at
   ) VALUES ($1, 'dono.e2e@example.test', $2, '{}', now(), now())
   ON CONFLICT (tenant_id) DO UPDATE
   SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
       disconnected_at = NULL`,
  [
    tenantId,
    encryptSecret(
      'e2e-google-refresh-token',
      Buffer.from('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'hex'),
    ),
  ],
);

const agendaPayments = [
  {
    suffix: 'paid',
    contactId: agendaPaymentContactId,
    conversationId: agendaPaymentConversationId,
    opportunityId: agendaPaymentOpportunityId,
    quoteRequestId: agendaPaymentQuoteRequestId,
    verificationId: agendaPaymentVerificationId,
    reservationId: agendaPaymentReservationId,
    contactName: 'Cliente Agenda Pago',
    phone: '5513993430001',
    externalMessageId: 'wamid.e2e.agenda.paid.in',
    reservationStatus: 'AGUARDANDO_PIX',
    holdExpiresAt: agendaPaymentStartsAt,
  },
  {
    suffix: 'busy',
    contactId: agendaBusyContactId,
    conversationId: agendaBusyConversationId,
    opportunityId: agendaBusyOpportunityId,
    quoteRequestId: agendaBusyQuoteRequestId,
    verificationId: agendaBusyVerificationId,
    reservationId: agendaBusyReservationId,
    contactName: 'Cliente Agenda Ocupado',
    phone: '5513993430002',
    externalMessageId: 'wamid.e2e.agenda.busy.in',
    reservationStatus: 'EXPIRADA',
    holdExpiresAt: new Date(Date.now() - 60 * 60_000),
  },
] as const;

for (const payment of agendaPayments) {
  await pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
     VALUES ($1, $2, $3, $4, 'Comprovante enviado')
     ON CONFLICT (id) DO UPDATE
     SET display_name = EXCLUDED.display_name, stage = EXCLUDED.stage`,
    [payment.contactId, tenantId, payment.phone, payment.contactName],
  );
  await pool.query(
    `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
     VALUES ($1, $2, $3, 'phone-robinson-e2e', 'HUMAN_ACTIVE')
     ON CONFLICT (id) DO UPDATE SET contact_id = EXCLUDED.contact_id`,
    [payment.conversationId, tenantId, payment.contactId],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at, received_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Paguei o Pix da agenda.', now(), now())
     ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
    [tenantId, payment.conversationId, payment.externalMessageId],
  );
  await pool.query(
    `INSERT INTO opportunities (
       id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
       signals, signal_history, classification_reason, next_best_action,
       proposed_action, summary
     ) VALUES ($1, $2, $3, $4, 'PAYMENT_PENDING_VERIFICATION', 'QUENTE',
       '[]'::jsonb, '[]'::jsonb, 'Pagamento da agenda aguardando conferência.',
       'Conferir o pagamento.', 'REPLY_ONLY',
       '{"facts":[],"updates":[],"objection":null}'::jsonb)
     ON CONFLICT (id) DO UPDATE SET
       commercial_stage = EXCLUDED.commercial_stage,
       next_best_action = EXCLUDED.next_best_action`,
    [payment.opportunityId, tenantId, payment.conversationId, payment.contactId],
  );
  await pool.query(
    `INSERT INTO quote_requests (
       id, tenant_id, contact_id, conversation_id, opportunity_id,
       source_external_message_id, scope_snapshot, scope_fingerprint, status
     ) VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, $7, 'SENT')
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
    [
      payment.quoteRequestId,
      tenantId,
      payment.contactId,
      payment.conversationId,
      payment.opportunityId,
      payment.externalMessageId,
      `e2e-agenda-${payment.suffix}`,
    ],
  );
  await pool.query(
    `INSERT INTO quote_versions (
       tenant_id, quote_request_id, version, value_type, amount_cents, conditions,
       approved_by_auth_subject, approved_at, send_state, presented_at, expires_at
     ) VALUES ($1, $2, 1, 'FINAL', 9000, NULL, 'auth-e2e-owner', now(), 'SENT',
       now(), now() + interval '7 days')
     ON CONFLICT (tenant_id, quote_request_id, version) DO UPDATE SET
       amount_cents = EXCLUDED.amount_cents,
       send_state = EXCLUDED.send_state`,
    [tenantId, payment.quoteRequestId],
  );
  await pool.query(
    `INSERT INTO payment_verifications (
       id, tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
       quote_version, source_external_message_id, receipt_received_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, now(), now())
     ON CONFLICT (id) DO UPDATE SET
       status = 'PENDING_VERIFICATION',
       receipt_received_at = EXCLUDED.receipt_received_at,
       updated_at = EXCLUDED.updated_at`,
    [
      payment.verificationId,
      tenantId,
      payment.contactId,
      payment.conversationId,
      payment.opportunityId,
      payment.quoteRequestId,
      payment.externalMessageId,
    ],
  );
  await pool.query(
    `INSERT INTO calendar_reservations (
       id, tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
       starts_at, ends_at, status, hold_expires_at, idempotency_key,
       google_event_id, cancel_reason, expired_at, confirmed_at
     ) VALUES (
       $1, $2, $3, $4, 'Corte agenda', $5, $6, $7, $8, $9, $10, $11,
       $12, $13, $14
     )
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status,
       hold_expires_at = EXCLUDED.hold_expires_at,
       google_event_id = EXCLUDED.google_event_id,
       cancel_reason = EXCLUDED.cancel_reason,
       expired_at = EXCLUDED.expired_at,
       confirmed_at = EXCLUDED.confirmed_at,
       payment_confirmed_at = NULL,
       customer_confirmed_notified_at = NULL,
       google_event_confirmed_at = NULL`,
    [
      payment.reservationId,
      tenantId,
      payment.conversationId,
      agendaServiceId,
      payment.contactName,
      agendaPaymentStartsAt,
      agendaPaymentEndsAt,
      payment.reservationStatus,
      payment.holdExpiresAt,
      `e2e-agenda-${payment.suffix}`,
      payment.reservationId.replaceAll('-', ''),
      payment.reservationStatus === 'EXPIRADA' ? 'reservation_expired' : null,
      payment.reservationStatus === 'EXPIRADA' ? new Date() : null,
      null,
    ],
  );
}

// A vaga da segunda conversa está ocupada por outra reserva confirmada.
await pool.query(
  `INSERT INTO calendar_reservations (
     tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
     starts_at, ends_at, status, hold_expires_at, idempotency_key, confirmed_at, created_at
   ) VALUES ($1, $2, $3, 'Corte agenda', 'Outro Cliente', $4, $5, 'CONFIRMADA', $4,
     'e2e-agenda-busy-other', now(), now() - interval '1 minute')
   ON CONFLICT (tenant_id, idempotency_key) DO UPDATE
   SET status = 'CONFIRMADA', confirmed_at = now(), created_at = now() - interval '1 minute'`,
  [tenantId, agendaBusyConversationId, agendaServiceId, agendaPaymentStartsAt, agendaPaymentEndsAt],
);

await pool.end();
