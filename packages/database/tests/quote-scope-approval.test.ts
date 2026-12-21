import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';
import {
  quoteScopeFingerprint,
  quoteScopeSnapshot,
  type ClaimedSalesJob,
  type OpportunitySummary,
} from '../src/sales.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const schema = `quote_scope_${randomUUID().replaceAll('-', '')}`;
const tenantId = 'd4540000-0000-4000-8000-000000000001';
const contactId = 'd4540000-0000-4000-8000-000000000021';
const conversationId = 'd4540000-0000-4000-8000-000000000011';
const opportunityId = 'd4540000-0000-4000-8000-000000000031';
const owner = 'auth-quote-scope-owner';
const phoneNumberId = 'phone-quote-scope-db';

type KeyValue = { key: string; value: string };
type ScopeSnapshot = { facts: KeyValue[]; updates: KeyValue[]; summary?: string };

const pgrSummary: OpportunitySummary = {
  facts: [
    { key: 'item', value: 'PGR' },
    { key: 'quantidade', value: '1' },
  ],
  updates: [{ key: 'interesse', value: 'PGR' }],
  objection: null,
};

function scopeFor(summary: OpportunitySummary, label: string): ScopeSnapshot {
  return { facts: summary.facts, updates: summary.updates, summary: label };
}

describeWithDatabase('aprovação de orçamento depois de fatos novos no resumo', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    const root = new Pool({ connectionString: databaseUrl });
    await root.query(`CREATE SCHEMA "${schema}"`);
    await root.end();
    const scopedUrl = new URL(databaseUrl);
    scopedUrl.searchParams.set(
      'options',
      `${scopedUrl.searchParams.get('options') ?? ''} -c search_path=${schema}`.trim(),
    );
    await migrate(scopedUrl.toString());
    admin = new Pool({ connectionString: scopedUrl.toString() });
    database = createDatabase(scopedUrl.toString());
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'quote-scope-owner@example.test', 'Dono Orçamento')`,
      [owner],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES ($1, 'quote-scope-db', 'Empresa Orçamento DB')`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES ($1, $2, 'OWNER')`,
      [tenantId, owner],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
      [phoneNumberId, tenantId],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM actionable_pendencies`);
    await admin.query(`DELETE FROM quote_versions`);
    await admin.query(`DELETE FROM quote_requests`);
    await admin.query(`DELETE FROM opportunities`);
    await admin.query(`DELETE FROM messages`);
    await admin.query(`DELETE FROM conversations`);
    await admin.query(`DELETE FROM contacts`);
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, '5511991000011', 'Cliente Orçamento', 'Aguardando orçamento')`,
      [contactId, tenantId],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database.close();
    await admin.end();
    const root = new Pool({ connectionString: databaseUrl });
    await root.query(`DROP SCHEMA "${schema}" CASCADE`);
    await root.end();
  });

  async function seedOpportunity(summary: OpportunitySummary) {
    await admin.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action, proposed_action, summary
       ) VALUES ($1, $2, $3, $4, 'Aguardando orçamento', 'QUENTE',
                 '[]'::jsonb, '[]'::jsonb, 'Cliente pediu preço.', 'Aguardar valor humano.',
                 'REQUEST_QUOTE', $5::jsonb)`,
      [opportunityId, tenantId, conversationId, contactId, JSON.stringify(summary)],
    );
  }

  async function seedMessage(externalMessageId: string) {
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type,
         text_body, sent_at
       ) VALUES ($1, $2, $3, 'text', 'mensagem do cliente', now())`,
      [tenantId, conversationId, externalMessageId],
    );
  }

  async function seedQuoteRequest(input: {
    id: string;
    status: 'PENDING' | 'APPROVED' | 'SENT';
    sourceExternalMessageId: string;
    snapshot: ScopeSnapshot;
    fingerprint?: string;
  }) {
    await seedMessage(input.sourceExternalMessageId);
    await admin.query(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
      [
        input.id,
        tenantId,
        contactId,
        conversationId,
        opportunityId,
        input.sourceExternalMessageId,
        JSON.stringify(input.snapshot),
        input.fingerprint ?? quoteScopeFingerprint({ ...input.snapshot, objection: null }),
        input.status,
      ],
    );
  }

  async function seedOpenPendency(requestId: string) {
    await admin.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id, required_permission
       ) VALUES ($1, 'QUOTE_REQUEST', $2::text, 'QUOTE_REQUEST', $2::uuid, $3, 'APROVAR_REJEITAR_ORCAMENTOS')`,
      [tenantId, requestId, conversationId],
    );
  }

  function jobFor(externalMessageId: string): ClaimedSalesJob {
    return {
      id: randomUUID(),
      tenantId,
      conversationId,
      phoneNumberId,
      latestExternalMessageId: externalMessageId,
      generation: 1,
      claimToken: 'claim-quote-scope',
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    };
  }

  it('mantém o pedido PENDENTE aprovável e atualiza o escopo aprovado depois de fatos novos', async () => {
    await seedOpportunity(pgrSummary);
    const requestId = randomUUID();
    const originalSnapshot = scopeFor(pgrSummary, 'PGR · quantidade 1');
    await seedQuoteRequest({
      id: requestId,
      status: 'PENDING',
      sourceExternalMessageId: 'wamid.quote-scope.pgr',
      snapshot: originalSnapshot,
    });
    await seedOpenPendency(requestId);

    // Turno seguinte fala de horários do treinamento: a IA grava fatos novos no
    // resumo da oportunidade, que é a fonte do fingerprint do pedido.
    const currentSummary: OpportunitySummary = {
      facts: [...pgrSummary.facts, { key: 'horario_treinamento', value: 'manhã' }],
      updates: [
        ...pgrSummary.updates,
        { key: 'assunto_paralelo', value: 'horários do treinamento' },
      ],
      objection: null,
    };
    await admin.query(
      `UPDATE opportunities SET summary = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
      [tenantId, opportunityId, JSON.stringify(currentSummary)],
    );

    const result = await database.prepareQuoteApproval(
      owner,
      tenantId,
      requestId,
      { valueType: 'FINAL', amountCents: 150_000, conditions: null },
      null,
    );
    expect(result.status).toBe('ok');

    const request = await admin.query<{
      status: string;
      scope_snapshot: ScopeSnapshot;
      scope_fingerprint: string;
    }>(
      `SELECT status, scope_snapshot, scope_fingerprint
       FROM quote_requests WHERE tenant_id = $1 AND id = $2`,
      [tenantId, requestId],
    );
    expect(request.rows[0]).toEqual({
      status: 'APPROVED',
      scope_snapshot: {
        ...quoteScopeSnapshot(currentSummary),
        summary: 'PGR · quantidade 1',
      },
      scope_fingerprint: quoteScopeFingerprint(currentSummary),
    });

    const versions = await admin.query<{ amount_cents: string }>(
      `SELECT amount_cents FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2`,
      [tenantId, requestId],
    );
    expect(versions.rows.map((row) => Number(row.amount_cents))).toEqual([150_000]);

    const pendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'QUOTE_REQUEST' AND target_id = $2`,
      [tenantId, requestId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');

    // O pedido aprovado passa a ser o escopo corrente: um turno de orçamento
    // com o mesmo resumo reutiliza a aprovação em vez de abrir outro pedido.
    await seedMessage('wamid.quote-scope.pgr.same');
    const reused = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.pgr.same'),
      opportunityId,
      undefined,
      'PGR · quantidade 1',
    );
    expect(reused?.id).toBe(requestId);
  });

  it('não substitui o pedido PENDENTE de outro item quando o novo turno pede um orçamento diferente', async () => {
    await seedOpportunity(pgrSummary);
    const pgrRequestId = randomUUID();
    await seedQuoteRequest({
      id: pgrRequestId,
      status: 'PENDING',
      sourceExternalMessageId: 'wamid.quote-scope.item-pgr',
      snapshot: scopeFor(pgrSummary, 'PGR · quantidade 1'),
    });
    await seedOpenPendency(pgrRequestId);

    const trainingSummary: OpportunitySummary = {
      facts: [
        { key: 'item', value: 'Treinamento NR-35' },
        { key: 'quantidade', value: '1' },
        { key: 'duracao', value: '8h' },
      ],
      updates: [{ key: 'interesse', value: 'treinamento' }],
      objection: null,
    };
    await admin.query(
      `UPDATE opportunities SET summary = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
      [tenantId, opportunityId, JSON.stringify(trainingSummary)],
    );
    await seedMessage('wamid.quote-scope.item-training');

    const trainingRequestId = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.item-training'),
      opportunityId,
      undefined,
      'Treinamento NR-35 · quantidade 1',
    );
    expect(trainingRequestId).not.toBeNull();
    expect(trainingRequestId?.id).not.toBe(pgrRequestId);

    const requests = await admin.query<{ id: string; status: string }>(
      `SELECT id, status FROM quote_requests
       WHERE tenant_id = $1 AND opportunity_id = $2 ORDER BY created_at`,
      [tenantId, opportunityId],
    );
    expect(requests.rows).toEqual(
      expect.arrayContaining([
        { id: pgrRequestId, status: 'PENDING' },
        { id: trainingRequestId?.id, status: 'PENDING' },
      ]),
    );

    // Cada item mantém a própria Pendência aberta: nenhum some sem substituto.
    const pendencies = await admin.query<{ target_id: string; status: string }>(
      `SELECT target_id, status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'QUOTE_REQUEST' AND status = 'OPEN'`,
      [tenantId],
    );
    expect(pendencies.rows.map((row) => row.target_id).sort()).toEqual(
      [pgrRequestId, trainingRequestId?.id].sort(),
    );
  });

  it('continua revalidando o orçamento SENT quando o escopo muda ou o valor vence', async () => {
    const currentSummary: OpportunitySummary = {
      facts: [
        { key: 'item', value: 'PGR' },
        { key: 'quantidade', value: '2' },
      ],
      updates: pgrSummary.updates,
      objection: null,
    };
    await seedOpportunity(currentSummary);

    const changedSentId = randomUUID();
    const expiredSentId = randomUUID();
    await seedQuoteRequest({
      id: changedSentId,
      status: 'SENT',
      sourceExternalMessageId: 'wamid.quote-scope.sent-changed',
      snapshot: scopeFor(pgrSummary, 'PGR · quantidade 1'),
    });
    await seedQuoteRequest({
      id: expiredSentId,
      status: 'SENT',
      sourceExternalMessageId: 'wamid.quote-scope.sent-expired',
      snapshot: scopeFor(currentSummary, 'PGR · quantidade 2'),
    });
    await admin.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, presented_at, expires_at
       ) VALUES
         ($1, $2, 1, 'FINAL', 150000, $3, 'SENT', now(), now() + interval '7 days'),
         ($1, $4, 1, 'FINAL', 260000, $3, 'SENT', now() - interval '8 days', now() - interval '1 day')`,
      [tenantId, changedSentId, owner, expiredSentId],
    );
    await seedMessage('wamid.quote-scope.new-turn');

    const replacementId = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.new-turn'),
      opportunityId,
      undefined,
      'PGR · quantidade 2',
    );
    expect(replacementId).not.toBeNull();

    const requests = await admin.query<{ id: string; status: string }>(
      `SELECT id, status FROM quote_requests
       WHERE tenant_id = $1 AND id = ANY($2::uuid[]) ORDER BY id`,
      [tenantId, [changedSentId, expiredSentId]],
    );
    expect(requests.rows).toEqual(
      expect.arrayContaining([
        { id: changedSentId, status: 'REVALIDATION_REQUIRED' },
        { id: expiredSentId, status: 'REVALIDATION_REQUIRED' },
      ]),
    );

    const replacement = await admin.query<{ status: string; scope_fingerprint: string }>(
      `SELECT status, scope_fingerprint FROM quote_requests
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, replacementId?.id],
    );
    expect(replacement.rows[0]).toEqual({
      status: 'PENDING',
      scope_fingerprint: quoteScopeFingerprint(currentSummary),
    });
  });

  it('encerra a pendência do envio incerto quando o escopo tira o pedido APPROVED de vigor', async () => {
    await seedOpportunity(pgrSummary);
    const requestId = randomUUID();
    await seedQuoteRequest({
      id: requestId,
      status: 'APPROVED',
      sourceExternalMessageId: 'wamid.quote-scope.uncertain-approved',
      snapshot: scopeFor(pgrSummary, 'PGR · quantidade 1'),
    });
    await admin.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state
       ) VALUES ($1, $2, 1, 'FINAL', 150000, $3, 'UNCERTAIN')`,
      [tenantId, requestId, owner],
    );
    await admin.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'CRITICAL_BLOCK', $2, 'CONVERSATION', $3, $3, 'ASSUMIR_CHAT', 'QUOTE_SEND_UNCERTAIN')`,
      [tenantId, `quote-send:${requestId}`, conversationId],
    );

    // O cliente muda a quantidade: o turno seguinte observa o escopo novo e o
    // worker tira o pedido APPROVED de vigor.
    const twoUnits: OpportunitySummary = {
      ...pgrSummary,
      facts: [
        { key: 'item', value: 'PGR' },
        { key: 'quantidade', value: '2' },
      ],
    };
    await admin.query(
      `UPDATE opportunities SET summary = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
      [tenantId, opportunityId, JSON.stringify(twoUnits)],
    );
    await seedMessage('wamid.quote-scope.uncertain-new-turn');

    const replacementId = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.uncertain-new-turn'),
      opportunityId,
      undefined,
      'PGR · quantidade 2',
    );

    expect(replacementId).not.toBeNull();
    expect(replacementId?.id).not.toBe(requestId);
    const request = await admin.query<{ status: string }>(
      `SELECT status FROM quote_requests WHERE tenant_id = $1 AND id = $2`,
      [tenantId, requestId],
    );
    expect(request.rows[0]?.status).toBe('REVALIDATION_REQUIRED');
    // A versão incerta fica como histórico; a pendência dela é substituída.
    const version = await admin.query<{ send_state: string }>(
      `SELECT send_state FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2`,
      [tenantId, requestId],
    );
    expect(version.rows.map((row) => row.send_state)).toEqual(['UNCERTAIN']);
    const pendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id = $1 AND dedupe_key = $2`,
      [tenantId, `quote-send:${requestId}`],
    );
    expect(pendency.rows.map((row) => row.status)).toEqual(['REPLACED']);

    // Nem "chegou" nem "reenviar" valem para o preço do escopo antigo.
    expect(await database.resolveQuoteSendArrived(owner, tenantId, requestId)).toEqual({
      status: 'conflict',
    });
    expect(await database.prepareQuoteSendResend(owner, tenantId, requestId)).toEqual({
      status: 'conflict',
    });
    const after = await admin.query<{ status: string; send_state: string }>(
      `SELECT quote_requests.status, quote_versions.send_state
       FROM quote_requests
       JOIN quote_versions
         ON quote_versions.tenant_id = quote_requests.tenant_id
        AND quote_versions.quote_request_id = quote_requests.id
       WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2`,
      [tenantId, requestId],
    );
    expect(after.rows).toEqual([{ status: 'REVALIDATION_REQUIRED', send_state: 'UNCERTAIN' }]);
  });

  it('não aprova o pedido PENDENTE quando a quantidade mudou depois do pedido', async () => {
    await seedOpportunity(pgrSummary);
    const requestId = randomUUID();
    await seedQuoteRequest({
      id: requestId,
      status: 'PENDING',
      sourceExternalMessageId: 'wamid.quote-scope.qty1',
      snapshot: scopeFor(pgrSummary, 'PGR · quantidade 1'),
    });
    await seedOpenPendency(requestId);

    // Turno sem pedido de orçamento muda a quantidade no resumo da oportunidade.
    const twoUnits: OpportunitySummary = {
      facts: [
        { key: 'item', value: 'PGR' },
        { key: 'quantidade', value: '2' },
      ],
      updates: pgrSummary.updates,
      objection: null,
    };
    await admin.query(
      `UPDATE opportunities SET summary = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
      [tenantId, opportunityId, JSON.stringify(twoUnits)],
    );

    // O valor de 1 unidade nunca é ligado ao escopo de 2 unidades.
    const result = await database.prepareQuoteApproval(
      owner,
      tenantId,
      requestId,
      { valueType: 'FINAL', amountCents: 150_000, conditions: null },
      null,
    );
    expect(result.status).toBe('stale');

    const request = await admin.query<{ status: string; scope_fingerprint: string }>(
      `SELECT status, scope_fingerprint FROM quote_requests WHERE tenant_id = $1 AND id = $2`,
      [tenantId, requestId],
    );
    expect(request.rows[0]?.status).toBe('REVALIDATION_REQUIRED');
    expect(request.rows[0]?.scope_fingerprint).not.toBe(quoteScopeFingerprint(twoUnits));
    const versions = await admin.query(
      `SELECT 1 FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2`,
      [tenantId, requestId],
    );
    expect(versions.rowCount).toBe(0);
    const pendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'QUOTE_REQUEST' AND target_id = $2`,
      [tenantId, requestId],
    );
    expect(pendency.rows[0]?.status).toBe('REPLACED');

    // O turno de orçamento de 2 unidades abre um pedido novo para o dono.
    await seedMessage('wamid.quote-scope.qty2');
    const replacementId = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.qty2'),
      opportunityId,
      undefined,
      'PGR · quantidade 2',
    );
    expect(replacementId).not.toBeNull();
    expect(replacementId?.id).not.toBe(requestId);
  });

  it('não aprova o pedido PENDENTE quando a quantidade do resumo mudou nos fatos', async () => {
    // Pedido sem o fato `quantidade`: só o resumo do pedido diz "quantidade 1".
    const withoutQuantity: OpportunitySummary = {
      facts: [{ key: 'item', value: 'PGR' }],
      updates: [],
      objection: null,
    };
    await seedOpportunity(withoutQuantity);
    const requestId = randomUUID();
    await seedQuoteRequest({
      id: requestId,
      status: 'PENDING',
      sourceExternalMessageId: 'wamid.quote-scope.summary-qty',
      snapshot: scopeFor(withoutQuantity, 'PGR · quantidade 1'),
    });
    await admin.query(
      `UPDATE opportunities SET summary = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
      [
        tenantId,
        opportunityId,
        JSON.stringify({
          ...withoutQuantity,
          facts: [...withoutQuantity.facts, { key: 'quantidade', value: '2' }],
        }),
      ],
    );

    const result = await database.prepareQuoteApproval(
      owner,
      tenantId,
      requestId,
      { valueType: 'FINAL', amountCents: 150_000, conditions: null },
      null,
    );
    expect(result.status).toBe('stale');
  });

  it('não usa um orçamento APPROVED de outro assunto para suprimir o retorno prometido', async () => {
    // O fingerprint olha fatos e atualizações, não o resumo: dois assuntos com
    // os mesmos fatos compartilham o fingerprint. O pedido aprovado do PGR não
    // cobre o retorno prometido do laudo (achado 9 de 09/12/2026).
    const shared: OpportunitySummary = {
      facts: [{ key: 'pedido', value: 'orcamento' }],
      updates: [],
      objection: null,
    };
    await seedOpportunity(shared);
    const approvedId = randomUUID();
    await seedQuoteRequest({
      id: approvedId,
      status: 'APPROVED',
      sourceExternalMessageId: 'wamid.quote-scope.approved-pgr',
      snapshot: { facts: shared.facts, updates: [], summary: 'PGR · quantidade 1' },
    });
    await seedMessage('wamid.quote-scope.approved-laudo');

    const other = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.approved-laudo'),
      opportunityId,
      'UNCATALOGUED_QUOTE',
      'laudo',
    );
    // O turno do laudo abre o próprio pedido, em vez de devolver a aprovação
    // do PGR como se ela cobrisse o retorno prometido.
    expect(other).not.toBeNull();
    expect(other?.id).not.toBe(approvedId);
    expect(other?.item).toBe('laudo');

    const pendency = await admin.query<{ target_id: string }>(
      `SELECT target_id FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'QUOTE_REQUEST' AND status = 'OPEN'`,
      [tenantId],
    );
    expect(pendency.rows.map((row) => row.target_id)).toEqual([other?.id]);
  });

  it('mantém um único pedido e uma única Pendência quando o item é desconhecido', async () => {
    const laudo: OpportunitySummary = {
      facts: [{ key: 'servico', value: 'laudo' }],
      updates: [],
      objection: null,
    };
    await seedOpportunity(laudo);
    await seedMessage('wamid.quote-scope.unknown-1');
    const first = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.unknown-1'),
      opportunityId,
      'UNCATALOGUED_QUOTE',
    );
    expect(first).not.toBeNull();

    await admin.query(
      `UPDATE opportunities SET summary = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
      [
        tenantId,
        opportunityId,
        JSON.stringify({ ...laudo, facts: [...laudo.facts, { key: 'cidade', value: 'Santos' }] }),
      ],
    );
    await seedMessage('wamid.quote-scope.unknown-2');
    const second = await database.ensureQuoteRequest(
      jobFor('wamid.quote-scope.unknown-2'),
      opportunityId,
      'UNCATALOGUED_QUOTE',
    );
    expect(second).not.toBeNull();

    const pending = await admin.query<{ id: string }>(
      `SELECT id FROM quote_requests
       WHERE tenant_id = $1 AND opportunity_id = $2 AND status = 'PENDING'`,
      [tenantId, opportunityId],
    );
    expect(pending.rows.map((row) => row.id)).toEqual([second?.id]);
    const open = await admin.query<{ target_id: string }>(
      `SELECT target_id FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'QUOTE_REQUEST' AND status = 'OPEN'`,
      [tenantId],
    );
    expect(open.rows.map((row) => row.target_id)).toEqual([second?.id]);
  });
});
