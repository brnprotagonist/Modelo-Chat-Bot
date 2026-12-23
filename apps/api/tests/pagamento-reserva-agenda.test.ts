import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type ClaimedSalesJob } from '@pulso/database';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

const tenantA = 'a2000000-0000-4000-8000-000000000001';
const tenantB = 'b2000000-0000-4000-8000-000000000002';
const contactA = 'a2000000-0000-4000-8000-000000000011';
const contactB = 'b2000000-0000-4000-8000-000000000012';
const conversationA = 'a2000000-0000-4000-8000-000000000021';
const conversationB = 'b2000000-0000-4000-8000-000000000022';
const phoneA = 'phone-t2-a';
const phoneB = 'phone-t2-b';
const ownerA = 'auth-t2-owner-a';
const ownerB = 'auth-t2-owner-b';
const receiptA = 'wamid.t2.receipt.a';
const receiptB = 'wamid.t2.receipt.b';

/** Serviço do catálogo publicado com o mesmo nome gravado na reserva. */
const catalogEntries = [
  { kind: 'SERVICE', name: 'Corte de cabelo', priceCents: 15_000, chargedBy: 'por sessão' },
  { kind: 'SERVICE', name: 'Barba', priceCents: 5_000, chargedBy: 'por sessão' },
];

let database: ReturnType<typeof createDatabase>;
let admin: Pool;

function claimedJob(tenantId: string, conversationId: string, latestExternalMessageId: string) {
  return {
    id: `job-${tenantId}`,
    tenantId,
    conversationId,
    phoneNumberId: `phone-${tenantId}`,
    latestExternalMessageId,
    generation: 1,
    claimToken: 'claim-t2',
    decision: null,
    decisionGeneration: null,
    sendState: 'NONE' as const,
    sentReplyParts: 0,
  } satisfies ClaimedSalesJob;
}

const jobA = claimedJob(tenantA, conversationA, receiptA);
const jobB = claimedJob(tenantB, conversationB, receiptB);

async function insertReservation(input: {
  tenantId: string;
  conversationId: string;
  serviceName?: string;
  status?: 'AGUARDANDO_PIX' | 'CONFIRMADA' | 'EXPIRADA' | 'CANCELADA';
  holdExpiresAt?: Date;
}): Promise<string> {
  const result = await admin.query<{ id: string }>(
    `INSERT INTO calendar_reservations (
       tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
       starts_at, ends_at, status, hold_expires_at, idempotency_key
     ) VALUES (
       $1, $2, $3, $4, 'Cliente Teste',
       now() + interval '1 day', now() + interval '1 day 30 minutes',
       $5, $6, $7
     )
     RETURNING id`,
    [
      input.tenantId,
      input.conversationId,
      `svc_${Math.random().toString(16).slice(2)}`,
      input.serviceName ?? 'Corte de cabelo',
      input.status ?? 'AGUARDANDO_PIX',
      input.holdExpiresAt ?? new Date(Date.now() + 30 * 60_000),
      `t2-reservation-${Math.random()}`,
    ],
  );
  return result.rows[0]!.id;
}

async function insertSentQuote(tenantId: string, opportunityId: string, contactId: string) {
  const quote = await admin.query<{ id: string }>(
    `INSERT INTO quote_requests (
       tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
       scope_snapshot, scope_fingerprint, status
     ) VALUES (
       $1, $2,
       (SELECT conversation_id FROM opportunities WHERE tenant_id = $1 AND id = $3),
       $3, $4, '{}'::jsonb, 'fingerprint', 'SENT'
     )
     RETURNING id`,
    [tenantId, contactId, opportunityId, tenantId === tenantA ? receiptA : receiptB],
  );
  const quoteId = quote.rows[0]!.id;
  await admin.query(
    `INSERT INTO quote_versions (
       tenant_id, quote_request_id, version, value_type, amount_cents,
       approved_by_auth_subject, send_state, presented_at
     ) VALUES ($1, $2, 1, 'FINAL', 5000, $3, 'SENT', now())`,
    [tenantId, quoteId, tenantId === tenantA ? ownerA : ownerB],
  );
  return quoteId;
}

async function opportunityOf(tenantId: string): Promise<{ id: string; contact_id: string }> {
  const result = await admin.query<{ id: string; contact_id: string }>(
    `SELECT id, contact_id FROM opportunities WHERE tenant_id = $1`,
    [tenantId],
  );
  return result.rows[0]!;
}

async function storedVerifications(tenantId: string) {
  const result = await admin.query<{
    id: string;
    status: string;
    quote_request_id: string | null;
    quote_version: number | null;
    calendar_reservation_id: string | null;
    expected_amount_cents: string | null;
    receipt_received_at: Date;
  }>(
    `SELECT id, status, quote_request_id, quote_version, calendar_reservation_id,
            expected_amount_cents::text AS expected_amount_cents, receipt_received_at
     FROM payment_verifications
     WHERE tenant_id = $1
     ORDER BY created_at`,
    [tenantId],
  );
  return result.rows;
}

describeWithDatabase('comprovante de reserva da agenda', () => {
  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);

    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'dono-a-t2@example.test', 'Dono A'),
              ($2, 'dono-b-t2@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name, operational_status)
       VALUES ($1, 't2-reserva-a', 'Empresa T2 A', 'ACTIVE'),
              ($2, 't2-reserva-b', 'Empresa T2 B', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, $2, 'OWNER', true), ($3, $4, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, ownerA, tenantB, ownerB],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id)
       VALUES ($1, $2), ($3, $4)
       ON CONFLICT (phone_number_id) DO NOTHING`,
      [phoneA, tenantA, phoneB, tenantB],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5511990000001', 'Cliente A'),
              ($3, $4, '5511990000002', 'Cliente B')
       ON CONFLICT (id) DO NOTHING`,
      [contactA, tenantA, contactB, tenantB],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [conversationA, tenantA, contactA, phoneA, conversationB, tenantB, contactB, phoneB],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Segue o comprovante do Pix', now(), 'INBOUND'),
                ($4, $5, $6, 'text', 'Segue o comprovante do Pix', now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantA, conversationA, receiptA, tenantB, conversationB, receiptB],
    );
    for (const [tenantId, conversationId, contactId] of [
      [tenantA, conversationA, contactA],
      [tenantB, conversationB, contactB],
    ]) {
      await admin.query(
        `INSERT INTO opportunities (
           tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
           signal_history, classification_reason, next_best_action, proposed_action, summary
         ) VALUES ($1, $2, $3, 'CLOSING', 'QUENTE', '[]', '[]',
                   'teste', 'aguardar', 'REPLY_ONLY', '{}')`,
        [tenantId, conversationId, contactId],
      );
      await admin.query(
        `INSERT INTO assistant_catalog_versions (tenant_id, version, entries, published_by_auth_subject)
         VALUES ($1, 1, $2::jsonb, $3)`,
        [tenantId, JSON.stringify(catalogEntries), tenantId === tenantA ? ownerA : ownerB],
      );
      await admin.query(
        `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)`,
        [tenantId],
      );
    }
    await admin.query(
      `INSERT INTO tenant_payment_methods (
         tenant_id, label, pix_key_type, pix_key, recipient_name, is_default, is_active
       ) VALUES ($1, 'Pix da empresa', 'EMAIL', 'pix@t2.test', 'Empresa T2 A', true, true)
       ON CONFLICT (tenant_id, pix_key) DO NOTHING`,
      [tenantA],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    const tenants = [tenantA, tenantB];
    await admin.query(`DELETE FROM actionable_pendencies WHERE tenant_id = ANY($1::uuid[])`, [
      tenants,
    ]);
    await admin.query(`DELETE FROM audit_events WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await admin.query(`DELETE FROM payment_verifications WHERE tenant_id = ANY($1::uuid[])`, [
      tenants,
    ]);
    await admin.query(`DELETE FROM quote_requests WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await admin.query(`DELETE FROM calendar_reservations WHERE tenant_id = ANY($1::uuid[])`, [
      tenants,
    ]);
    await admin.query(
      `UPDATE contacts SET relationship = 'LEAD', stage = 'Aguardando pagamento'
       WHERE tenant_id = ANY($1::uuid[])`,
      [tenants],
    );
    await admin.query(
      `UPDATE opportunities
       SET result = NULL, commercial_stage = 'CLOSING', won_at = NULL,
           won_by_auth_subject = NULL
       WHERE tenant_id = ANY($1::uuid[])`,
      [tenants],
    );
    await admin.query(
      `UPDATE assistant_catalog_versions SET entries = $2::jsonb WHERE tenant_id = $1`,
      [tenantA, JSON.stringify(catalogEntries)],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database?.close();
    await admin?.end();
  });

  it('abre uma verificação com o valor do catálogo quando a reserva aguarda Pix e não há orçamento', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });

    const verificationId = await database.ensurePaymentVerificationForIncoming(jobA);
    expect(verificationId).toEqual(expect.any(String));

    const stored = await storedVerifications(tenantA);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: verificationId,
      status: 'PENDING_VERIFICATION',
      quote_request_id: null,
      quote_version: null,
      calendar_reservation_id: reservationId,
      expected_amount_cents: '15000',
    });

    const pendency = await admin.query<{ kind: string; status: string }>(
      `SELECT kind, status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'PAYMENT_VERIFICATION'`,
      [tenantA],
    );
    expect(pendency.rows).toEqual([{ kind: 'PAYMENT_VERIFICATION', status: 'OPEN' }]);

    // O painel lê o valor do catálogo pela mesma verificação que abre o botão.
    const center = await database.listActionCenter(ownerA, tenantA);
    expect(center.paymentsAwaitingVerification.items).toEqual([
      expect.objectContaining({
        id: verificationId,
        conversationId: conversationA,
        expectedAmountCents: 15_000,
        quoteAmountCents: 15_000,
      }),
    ]);
    const detail = await database.getPaymentVerification(ownerA, tenantA, verificationId!);
    expect(detail).toMatchObject({
      status: 'ok',
      verification: expect.objectContaining({ expectedAmountCents: 15_000 }),
    });
  });

  it('mantém o orçamento SENT como alvo quando ele existe junto da reserva', async () => {
    await insertReservation({ tenantId: tenantA, conversationId: conversationA });
    const opportunity = await opportunityOf(tenantA);
    const quoteId = await insertSentQuote(tenantA, opportunity.id, opportunity.contact_id);

    const verificationId = await database.ensurePaymentVerificationForIncoming(jobA);
    expect(verificationId).toEqual(expect.any(String));

    const stored = await storedVerifications(tenantA);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: verificationId,
      status: 'PENDING_VERIFICATION',
      quote_request_id: quoteId,
      quote_version: 1,
      calendar_reservation_id: null,
      expected_amount_cents: null,
    });
  });

  it('pedido de reembolso não abre verificação nem pausa a reserva; "paguei" abre', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });
    const say = (text: string) =>
      admin.query(
        `UPDATE messages SET text_body = $3 WHERE tenant_id = $1 AND external_message_id = $2`,
        [tenantA, receiptA, text],
      );
    try {
      await say('paguei 120 reais nisso, quero meu dinheiro de volta');
      await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toBeNull();
      const paused = await admin.query(
        `SELECT hold_paused_at FROM calendar_reservations WHERE id = $1`,
        [reservationId],
      );
      expect(paused.rows).toEqual([{ hold_paused_at: null }]);

      await say('paguei');
      await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toEqual(
        expect.any(String),
      );
    } finally {
      await say('Segue o comprovante do Pix');
    }
  });

  it.each([
    'Segue o comprovante, se não der certo vcs devolvem o dinheiro né',
    'Comprovante de Pix. Em caso de erro, solicite a devolução do valor',
    'fiz o pix! quero agendar pra sexta, se chover devolvem o sinal?',
  ])(
    'o comprovante que cita a devolução abre a verificação e pausa a reserva: %s',
    async (text) => {
      const reservationId = await insertReservation({
        tenantId: tenantA,
        conversationId: conversationA,
      });
      const say = (body: string) =>
        admin.query(
          `UPDATE messages SET text_body = $3 WHERE tenant_id = $1 AND external_message_id = $2`,
          [tenantA, receiptA, body],
        );
      try {
        await say(text);
        await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toEqual(
          expect.any(String),
        );
        const paused = await admin.query(
          `SELECT hold_paused_at IS NOT NULL AS paused FROM calendar_reservations WHERE id = $1`,
          [reservationId],
        );
        expect(paused.rows).toEqual([{ paused: true }]);
      } finally {
        await say('Segue o comprovante do Pix');
      }
    },
  );

  it('não abre verificação para reserva vencida, expirada ou cancelada', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
      holdExpiresAt: new Date(Date.now() - 60_000),
    });

    await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toBeNull();
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now(), cancel_reason = 'reservation_expired'
       WHERE id = $1`,
      [reservationId],
    );
    await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toBeNull();
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'CANCELADA', cancelled_at = now(), cancel_reason = 'customer_cancelled',
           hold_expires_at = now() + interval '30 minutes'
       WHERE id = $1`,
      [reservationId],
    );
    await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toBeNull();

    await expect(storedVerifications(tenantA)).resolves.toEqual([]);
  });

  it('confirma a reserva paga e o contato Comprou na mesma transação, e repetir não muda nada', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });
    const verificationId = (await database.ensurePaymentVerificationForIncoming(jobA))!;

    const first = await database.decidePaymentVerification(ownerA, tenantA, verificationId, {
      result: 'CONFIRMED',
      amountCents: 15_000,
      note: 'Pix recebido',
    });
    expect(first).toMatchObject({
      status: 'ok',
      result: 'CONFIRMED',
      idempotent: false,
      reservation: { outcome: 'confirmed' },
    });

    const confirmed = await admin.query<{
      status: string;
      confirmed_at: Date;
      payment_confirmed_at: Date;
    }>(
      `SELECT status, confirmed_at, payment_confirmed_at
       FROM calendar_reservations WHERE tenant_id = $1 AND id = $2`,
      [tenantA, reservationId],
    );
    expect(confirmed.rows[0]).toMatchObject({
      status: 'CONFIRMADA',
      confirmed_at: expect.any(Date),
      payment_confirmed_at: expect.any(Date),
    });
    const contact = await admin.query<{ relationship: string; stage: string }>(
      `SELECT relationship, stage FROM contacts WHERE tenant_id = $1 AND id = $2`,
      [tenantA, contactA],
    );
    expect(contact.rows[0]).toEqual({ relationship: 'CUSTOMER', stage: 'Comprou' });
    const opportunity = await admin.query<{ result: string; won_by_auth_subject: string }>(
      `SELECT result, won_by_auth_subject FROM opportunities WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(opportunity.rows[0]).toEqual({ result: 'WON', won_by_auth_subject: ownerA });

    const second = await database.decidePaymentVerification(ownerA, tenantA, verificationId, {
      result: 'CONFIRMED',
      amountCents: 15_000,
      note: 'Pix recebido',
    });
    expect(second).toMatchObject({
      status: 'ok',
      result: 'CONFIRMED',
      idempotent: true,
      reservation: { outcome: 'already_confirmed' },
    });
    const afterRetry = await admin.query<{ confirmed_at: Date }>(
      `SELECT confirmed_at FROM calendar_reservations WHERE tenant_id = $1 AND id = $2`,
      [tenantA, reservationId],
    );
    expect(afterRetry.rows[0]!.confirmed_at.getTime()).toBe(
      confirmed.rows[0]!.confirmed_at.getTime(),
    );
    const audit = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'PAYMENT_VERIFICATION' AND target_id = $2`,
      [tenantA, verificationId],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(['PAYMENT_CONFIRMED']);
    await expect(storedVerifications(tenantA)).resolves.toHaveLength(1);
  });

  it('desfaz o pagamento inteiro quando a transação falha depois de marcar a reserva', async () => {
    await insertReservation({ tenantId: tenantA, conversationId: conversationA });
    const verificationId = (await database.ensurePaymentVerificationForIncoming(jobA))!;

    // A reserva é atualizada antes do contato; a falha no contato precisa
    // desfazer também a verificação e a reserva pagas (#442).
    await admin.query(
      `ALTER TABLE contacts ADD CONSTRAINT pagamento_reserva_t2_abort
       CHECK (stage <> 'Comprou') NOT VALID`,
    );
    try {
      await expect(
        database.decidePaymentVerification(ownerA, tenantA, verificationId, {
          result: 'CONFIRMED',
          amountCents: 15_000,
          note: null,
        }),
      ).rejects.toThrow(/pagamento_reserva_t2_abort/);
    } finally {
      await admin.query(`ALTER TABLE contacts DROP CONSTRAINT pagamento_reserva_t2_abort`);
    }

    const stored = await storedVerifications(tenantA);
    expect(stored[0]?.status).toBe('PENDING_VERIFICATION');
    const reservation = await admin.query<{
      status: string;
      payment_confirmed_at: Date | null;
    }>(`SELECT status, payment_confirmed_at FROM calendar_reservations WHERE tenant_id = $1`, [
      tenantA,
    ]);
    expect(reservation.rows[0]).toEqual({ status: 'AGUARDANDO_PIX', payment_confirmed_at: null });
    const contact = await admin.query<{ stage: string }>(
      `SELECT stage FROM contacts WHERE tenant_id = $1 AND id = $2`,
      [tenantA, contactA],
    );
    expect(contact.rows[0]!.stage).toBe('Aguardando pagamento');
    const audit = await admin.query(`SELECT id FROM audit_events WHERE tenant_id = $1`, [tenantA]);
    expect(audit.rows).toEqual([]);
  });

  it('nunca usa a reserva de outra empresa', async () => {
    const reservationB = await insertReservation({
      tenantId: tenantB,
      conversationId: conversationB,
    });

    await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toBeNull();
    await expect(storedVerifications(tenantA)).resolves.toEqual([]);
    await expect(storedVerifications(tenantB)).resolves.toEqual([]);

    const verificationB = await database.ensurePaymentVerificationForIncoming(jobB);
    expect(verificationB).toEqual(expect.any(String));
    await expect(storedVerifications(tenantA)).resolves.toEqual([]);
    const storedB = await storedVerifications(tenantB);
    expect(storedB).toHaveLength(1);
    expect(storedB[0]).toMatchObject({
      id: verificationB,
      calendar_reservation_id: reservationB,
    });
  });

  it('abre a verificação sem valor quando o serviço não tem preço no catálogo', async () => {
    await admin.query(
      `UPDATE assistant_catalog_versions SET entries = $2::jsonb WHERE tenant_id = $1`,
      [
        tenantA,
        JSON.stringify([
          { kind: 'SERVICE', name: 'Corte de cabelo', priceCents: null, chargedBy: 'por sessão' },
        ]),
      ],
    );
    await insertReservation({ tenantId: tenantA, conversationId: conversationA });

    const verificationId = await database.ensurePaymentVerificationForIncoming(jobA);
    expect(verificationId).toEqual(expect.any(String));
    const stored = await storedVerifications(tenantA);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: verificationId,
      status: 'PENDING_VERIFICATION',
      expected_amount_cents: null,
    });
  });

  it('pausa a expiração quando o comprovante chega e a varredura não expira a reserva', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });

    await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toEqual(
      expect.any(String),
    );
    const paused = await admin.query<{ hold_paused_at: Date | null }>(
      `SELECT hold_paused_at FROM calendar_reservations WHERE tenant_id = $1 AND id = $2`,
      [tenantA, reservationId],
    );
    expect(paused.rows[0]!.hold_paused_at).toBeInstanceOf(Date);

    // O prazo original passa; a pausa do comprovante impede a expiração.
    await admin.query(
      `UPDATE calendar_reservations SET hold_expires_at = now() - interval '1 minute'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantA, reservationId],
    );
    await expect(database.claimExpiredReservations(10)).resolves.toEqual([]);
    const stillHeld = await admin.query<{ status: string }>(
      `SELECT status FROM calendar_reservations WHERE tenant_id = $1 AND id = $2`,
      [tenantA, reservationId],
    );
    expect(stillHeld.rows[0]!.status).toBe('AGUARDANDO_PIX');

    // Um segundo comprovante mantém a mesma pausa e a vaga segue segura.
    await expect(database.ensurePaymentVerificationForIncoming(jobA)).resolves.toEqual(
      expect.any(String),
    );
    await expect(database.claimExpiredReservations(10)).resolves.toEqual([]);
  });

  it('Pagamento não identificado envia o texto fixo, devolve 30 minutos e depois expira', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });
    const verificationId = (await database.ensurePaymentVerificationForIncoming(jobA))!;

    const text = await database.getPaymentNotIdentifiedText(
      ownerA,
      tenantA,
      verificationId,
      'Texto revisado pelo dono.',
    );
    expect(text).toEqual({
      status: 'ok',
      message: `Ainda não localizamos seu Pix de ${money.format(150)}. Pode conferir se foi para a chave pix@t2.test? Se já enviou, me manda o comprovante de novo.`,
    });
    if (text.status !== 'ok') throw new Error('expected the fixed text');
    expect(text.message).not.toContain('equipe');

    const cards = await database.listPaymentCards(ownerA, tenantA);
    expect(cards.items[0]!.notIdentifiedMessage).toBe(text.message);

    const prepared = await database.preparePaymentNotIdentified(
      ownerA,
      tenantA,
      verificationId,
      'Pix não localizado na conta da empresa.',
      text.message,
    );
    expect(prepared.status).toBe('ok');
    await expect(
      database.completePaymentNotIdentified(
        ownerA,
        tenantA,
        verificationId,
        'wamid.t2.not-identified',
        text.message,
      ),
    ).resolves.toEqual({ status: 'ok' });

    const resumed = await admin.query<{
      status: string;
      hold_paused_at: Date | null;
      hold_expires_at: Date;
    }>(
      `SELECT status, hold_paused_at, hold_expires_at
       FROM calendar_reservations WHERE tenant_id = $1 AND id = $2`,
      [tenantA, reservationId],
    );
    expect(resumed.rows[0]!.status).toBe('AGUARDANDO_PIX');
    expect(resumed.rows[0]!.hold_paused_at).toBeNull();
    expect(resumed.rows[0]!.hold_expires_at.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
    expect(resumed.rows[0]!.hold_expires_at.getTime()).toBeLessThanOrEqual(
      Date.now() + 31 * 60_000,
    );

    // Sem novidade, o prazo de 30 minutos vence e a varredura expira a reserva.
    await admin.query(
      `UPDATE calendar_reservations SET hold_expires_at = now() - interval '1 minute'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantA, reservationId],
    );
    await expect(database.claimExpiredReservations(10)).resolves.toMatchObject([
      { id: reservationId, status: 'EXPIRADA' },
    ]);
  });

  it('anexa o comprovante em imagem à verificação aberta pela alegação de texto', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });
    // Jornada real de 11/12/2026: "Pronto, paguei! Segue o comprovante do
    // Pix." às 20:24:56 e a imagem do comprovante 15 segundos depois.
    const textClaimAt = new Date('2026-12-11T20:24:56Z');
    const receiptAt = new Date('2026-12-11T20:25:11Z');
    await admin.query(
      `UPDATE messages SET sent_at = $3 WHERE tenant_id = $1 AND external_message_id = $2`,
      [tenantA, receiptA, textClaimAt],
    );
    const imageMessageId = 'wamid.t2.receipt.image.a';
    const imageMessage = await admin.query<{ id: string }>(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, sent_at, direction
       ) VALUES ($1, $2, $3, 'image', $4, 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id)
       DO UPDATE SET sent_at = EXCLUDED.sent_at
       RETURNING id`,
      [tenantA, conversationA, imageMessageId, receiptAt],
    );
    await admin.query(
      `INSERT INTO message_media (
         tenant_id, message_id, external_media_id, kind, storage_key,
         storage_status, processing_status, transcript, processed_at
       ) VALUES ($1, $2, 'media-t2-receipt-image', 'IMAGE', 'tenant/t2-receipt-image',
                 'STORED', 'PROCESSED', 'Comprovante de Pix de R$ 150,00', now())
       ON CONFLICT (tenant_id, message_id) DO NOTHING`,
      [tenantA, imageMessage.rows[0]!.id],
    );

    const fromText = await database.ensurePaymentVerificationForIncoming(jobA);
    expect(fromText).toEqual(expect.any(String));

    const fromImage = await database.ensurePaymentVerificationForIncoming(
      claimedJob(tenantA, conversationA, imageMessageId),
    );
    expect(fromImage).toBe(fromText);

    const stored = await storedVerifications(tenantA);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: fromText,
      status: 'PENDING_VERIFICATION',
      calendar_reservation_id: reservationId,
      expected_amount_cents: '15000',
    });
    // A evidência nova se anexa à verificação aberta e atualiza o recebimento.
    expect(stored[0]!.receipt_received_at.getTime()).toBe(receiptAt.getTime());

    const pendencies = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'PAYMENT_VERIFICATION'`,
      [tenantA],
    );
    expect(pendencies.rows).toEqual([{ status: 'OPEN' }]);
    const center = await database.listActionCenter(ownerA, tenantA);
    expect(center.paymentsAwaitingVerification.items).toHaveLength(1);
  });

  it('não cancela o comprovante de outro cliente que pagou o mesmo valor', async () => {
    // Evidência do revisor (revisão de 11/12/2026): dois clientes da mesma
    // empresa pagam R$ 150,00; confirmar o pagamento de um cancelava a
    // verificação do outro e resolvia a Pendência dele sem mensagem nenhuma.
    const otherContact = 'a2000000-0000-4000-8000-000000000013';
    const otherConversation = 'a2000000-0000-4000-8000-000000000023';
    const otherReceipt = 'wamid.t2.receipt.other.a';
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5511990000003', 'Cliente C')
       ON CONFLICT (id) DO NOTHING`,
      [otherContact, tenantA],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [otherConversation, tenantA, otherContact, phoneA],
    );
    await admin.query(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
         signal_history, classification_reason, next_best_action, proposed_action, summary
       ) VALUES ($1, $2, $3, 'CLOSING', 'QUENTE', '[]', '[]',
                 'teste', 'aguardar', 'REPLY_ONLY', '{}')`,
      [tenantA, otherConversation, otherContact],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Segue o comprovante do Pix', now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantA, otherConversation, otherReceipt],
    );
    await insertReservation({ tenantId: tenantA, conversationId: conversationA });
    await insertReservation({ tenantId: tenantA, conversationId: otherConversation });

    const confirmedId = (await database.ensurePaymentVerificationForIncoming(jobA))!;
    const otherId = (await database.ensurePaymentVerificationForIncoming(
      claimedJob(tenantA, otherConversation, otherReceipt),
    ))!;
    expect(confirmedId).not.toBe(otherId);

    const result = await database.decidePaymentVerification(ownerA, tenantA, confirmedId, {
      result: 'CONFIRMED',
      amountCents: 15_000,
      note: 'Pix recebido',
    });
    expect(result).toMatchObject({ status: 'ok', result: 'CONFIRMED' });

    const verifications = await admin.query<{ id: string; status: string }>(
      `SELECT id, status FROM payment_verifications WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantA],
    );
    expect(verifications.rows).toEqual([
      { id: confirmedId, status: 'CONFIRMED' },
      { id: otherId, status: 'PENDING_VERIFICATION' },
    ]);
    const otherPendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id = $1 AND target_id = $2`,
      [tenantA, otherId],
    );
    expect(otherPendency.rows).toEqual([{ status: 'OPEN' }]);
  });

  it('não anexa o comprovante de outra reserva do mesmo contato à verificação aberta', async () => {
    // Evidência do revisor (revisão de 11/12/2026): duas reservas aguardando
    // Pix; o comprovante da segunda se anexava à verificação da primeira, e
    // confirmar a primeira cancelava o pagamento real da segunda.
    const firstReservation = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });
    const firstId = (await database.ensurePaymentVerificationForIncoming(jobA))!;

    const secondReservation = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });
    await admin.query(
      `UPDATE calendar_reservations SET created_at = now() + interval '1 second' WHERE id = $1`,
      [secondReservation],
    );
    const secondReceipt = 'wamid.t2.receipt.second.reservation.a';
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Segue o comprovante do Pix', now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantA, conversationA, secondReceipt],
    );

    const secondId = await database.ensurePaymentVerificationForIncoming(
      claimedJob(tenantA, conversationA, secondReceipt),
    );
    expect(secondId).toEqual(expect.any(String));
    expect(secondId).not.toBe(firstId);

    const stored = await storedVerifications(tenantA);
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({
      id: firstId,
      status: 'PENDING_VERIFICATION',
      calendar_reservation_id: firstReservation,
    });
    expect(stored[1]).toMatchObject({
      id: secondId,
      status: 'PENDING_VERIFICATION',
      calendar_reservation_id: secondReservation,
    });

    // Confirmar a primeira reserva não cancela o pagamento da segunda.
    const result = await database.decidePaymentVerification(ownerA, tenantA, firstId!, {
      result: 'CONFIRMED',
      amountCents: 15_000,
      note: 'Pix recebido',
    });
    expect(result).toMatchObject({ status: 'ok', result: 'CONFIRMED' });
    const afterConfirm = await admin.query<{ id: string; status: string }>(
      `SELECT id, status FROM payment_verifications WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantA],
    );
    expect(afterConfirm.rows).toEqual([
      { id: firstId, status: 'CONFIRMED' },
      { id: secondId, status: 'PENDING_VERIFICATION' },
    ]);
    const secondPendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND target_id = $2`,
      [tenantA, secondId],
    );
    expect(secondPendency.rows).toEqual([{ status: 'OPEN' }]);
  });

  it('fecha a outra verificação aberta da mesma reserva ao confirmar, sem mensagem ao cliente', async () => {
    const reservationId = await insertReservation({
      tenantId: tenantA,
      conversationId: conversationA,
    });
    const confirmedId = (await database.ensurePaymentVerificationForIncoming(jobA))!;
    const opportunity = await opportunityOf(tenantA);

    // Estado do bug de 11/12/2026: o mesmo Pix abriu uma segunda verificação,
    // ambas com 15000 centavos e o mesmo texto de pedido.
    const secondMessageId = 'wamid.t2.receipt.second.a';
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Segue o comprovante do Pix', now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantA, conversationA, secondMessageId],
    );
    const second = await admin.query<{ id: string }>(
      `INSERT INTO payment_verifications (
         tenant_id, contact_id, conversation_id, opportunity_id,
         calendar_reservation_id, expected_amount_cents, source_external_message_id,
         receipt_received_at
       ) VALUES ($1, $2, $3, $4, $5, 15000, $6, now())
       RETURNING id`,
      [tenantA, contactA, conversationA, opportunity.id, reservationId, secondMessageId],
    );
    const secondId = second.rows[0]!.id;
    await admin.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission
       ) VALUES ($1, 'PAYMENT_VERIFICATION', $2, 'PAYMENT_VERIFICATION', $3, $4,
                 'APROVAR_PAGAMENTOS')`,
      [tenantA, secondId, secondId, conversationA],
    );
    const outboundCount = async () =>
      (
        await admin.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM messages
           WHERE tenant_id = $1 AND direction = 'OUTBOUND'`,
          [tenantA],
        )
      ).rows[0]!.count;
    const outboundBefore = await outboundCount();

    const result = await database.decidePaymentVerification(ownerA, tenantA, confirmedId, {
      result: 'CONFIRMED',
      amountCents: 15_000,
      note: 'Pix recebido',
    });
    expect(result).toMatchObject({ status: 'ok', result: 'CONFIRMED' });

    const verifications = await admin.query<{ id: string; status: string; decision_note: string }>(
      `SELECT id, status, decision_note FROM payment_verifications
       WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantA],
    );
    expect(verifications.rows).toHaveLength(2);
    expect(verifications.rows[0]).toMatchObject({ id: confirmedId, status: 'CONFIRMED' });
    expect(verifications.rows[1]).toMatchObject({
      id: secondId,
      status: 'CANCELLED',
      decision_note: 'Superseded by confirmed payment verification',
    });

    const closedPendency = await admin.query<{ status: string; closed_at: Date | null }>(
      `SELECT status, closed_at FROM actionable_pendencies
       WHERE tenant_id = $1 AND target_id = $2`,
      [tenantA, secondId],
    );
    expect(closedPendency.rows[0]).toMatchObject({
      status: 'RESOLVED',
      closed_at: expect.any(Date),
    });
    expect(await outboundCount()).toBe(outboundBefore);

    // O painel não mostra mais nenhum comprovante aguardando conferência.
    const center = await database.listActionCenter(ownerA, tenantA);
    expect(center.paymentsAwaitingVerification.items).toEqual([]);
  });
});
