import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OperationalAlert } from '@pulso/database';
import { createDatabase, migrate } from '@pulso/database';
import { runMeteredAiCall } from '../src/ai-usage.js';
import { buildAlertEmail, type OperationalAlertEmail } from '../src/alerts/messages.js';
import { createOperationalAlertsService } from '../src/alerts/service.js';
import { pushPayloadFor } from '../src/notifications/worker.js';

const platformAlertEmail = 'platform@example.test';
const ownerEmail = 'owner@example.test';

function alertOf(kind: OperationalAlert['kind'], message: string): OperationalAlert {
  return {
    id: randomUUID(),
    kind,
    scope: 'tenant:00000000-0000-4000-8000-000000000001',
    tenantId: '00000000-0000-4000-8000-000000000001',
    kapsoAccountId: null,
    period: '2026-12',
    occurrence: kind,
    message,
    actionUrl: null,
    createdAt: new Date('2026-12-10T12:00:00Z'),
    emailedAt: null,
    resolvedAt: null,
    reasonCode: null,
  };
}

describe('avisos do teto de IA (mensagens)', () => {
  it('80%: e-mail da plataforma com o nome da empresa e gasto/teto em US$', () => {
    const email = buildAlertEmail(
      alertOf(
        'ai_budget_warn80',
        'Empresa X atingiu pelo menos 80% do teto de IA neste mês: gasto de US$ 8.00 em um teto de US$ 10.00.',
      ),
      { platformAlertEmail, ownerEmail, tenantName: 'Empresa X' },
    );
    expect(email?.to).toBe(platformAlertEmail);
    expect(email?.subject).toBe('Empresa Empresa X chegou a 80% do teto de IA');
    expect(email?.text).toContain('US$ 8.00');
    expect(email?.text).toContain('US$ 10.00');
    expect(email?.text).not.toContain(ownerEmail);
  });

  it('no teto: nenhum e-mail ao dono (faixa e push tratam do aviso)', () => {
    expect(
      buildAlertEmail(alertOf('ai_budget_limit', 'A IA atingiu o limite de uso deste mês.'), {
        platformAlertEmail,
        ownerEmail,
        tenantName: 'Empresa X',
      }),
    ).toBeNull();
  });

  it('push do teto: título e corpo exatos, em qualquer sequência', () => {
    const base = {
      tenantId: '00000000-0000-4000-8000-000000000001',
      pendencyId: '00000000-0000-4000-8000-000000000002',
      kind: 'CRITICAL_BLOCK' as const,
      conversationId: null,
      contactName: null,
      reasonCode: 'AI_BUDGET_LIMIT',
      recipients: [],
    };
    expect(pushPayloadFor({ ...base, sequence: 0 })).toEqual({
      title: 'A IA atingiu o limite do mês',
      body: 'Fale com a Pulso para liberar o atendimento da IA.',
      url: '/',
      tag: base.pendencyId,
    });
    expect(pushPayloadFor({ ...base, sequence: 1 }).title).toBe('A IA atingiu o limite do mês');
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

describeWithDatabase('alertas do teto de IA ponta a ponta', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  const sent: OperationalAlertEmail[] = [];
  let alertsService: ReturnType<typeof createOperationalAlertsService>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    alertsService = createOperationalAlertsService({
      database,
      panelPublicUrl: 'https://painel.example.test',
      platformAlertEmail,
      monthlyMessageLimit: 2000,
      emailSender: async (email) => {
        sent.push(email);
      },
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await admin.end();
    await database.close();
  });

  async function makeTenant(name: string, capMicroUsd: number) {
    const tenantId = randomUUID();
    const owner = `auth-ai-budget-alert-${tenantId}`;
    await admin.query(`INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)`, [
      tenantId,
      `budget-alert-${tenantId}`,
      name,
    ]);
    await admin.query(`INSERT INTO admin_identities (auth_subject, email) VALUES ($1, $2)`, [
      owner,
      `${owner}@example.test`,
    ]);
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES ($1, $2, 'OWNER')`,
      [tenantId, owner],
    );
    await admin.query(
      `INSERT INTO ai_usage_policies (tenant_id, monthly_cap_micro_usd) VALUES ($1, $2)`,
      [tenantId, capMicroUsd],
    );
    return { tenantId, owner };
  }

  async function meteredSpend(tenantId: string, costMicroUsd: number) {
    await runMeteredAiCall({
      database,
      tenantId,
      source: 'SALES',
      model: 'eve:test',
      run: async (report) => {
        report({ inputTokens: 1, outputTokens: 1, costMicroUsd, providerCalls: 1 });
        return 'ok';
      },
    });
  }

  function emailsFor(name: string) {
    return sent.filter((email) => email.subject.includes(name) || email.text.includes(name));
  }

  it('cruzou 80% numa chamada medida: um e-mail à plataforma e nenhum repetido no mês', async () => {
    const name = `Empresa Oitenta ${randomUUID()}`;
    const a = await makeTenant(name, 10_000_000);
    try {
      await meteredSpend(a.tenantId, 8_000_000);

      const stored = await admin.query(
        `SELECT 1 FROM operational_alerts WHERE tenant_id = $1 AND kind = 'ai_budget_warn80'`,
        [a.tenantId],
      );
      expect(stored.rowCount).toBe(1);
      expect(await database.listTenantAlerts(a.owner, a.tenantId)).toEqual([]);

      await alertsService.notifyPending();
      const first = emailsFor(name);
      expect(first).toHaveLength(1);
      expect(first[0]?.to).toBe(platformAlertEmail);
      expect(first[0]?.subject).toContain('chegou a 80% do teto de IA');
      expect(first[0]?.text).toContain('US$ 8.00');

      // Novo sync no mesmo mês e nova varredura: nada de segundo e-mail.
      await database.syncAiBudgetAlerts(a.tenantId);
      await alertsService.notifyPending();
      expect(emailsFor(name)).toHaveLength(1);
    } finally {
      await admin.query(`DELETE FROM tenants WHERE id = $1`, [a.tenantId]);
    }
  });

  it('atingiu o teto numa chamada medida: faixa ao dono, sem e-mail a ele', async () => {
    const name = `Empresa Teto ${randomUUID()}`;
    const a = await makeTenant(name, 10_000_000);
    try {
      await meteredSpend(a.tenantId, 10_000_000);

      expect(await database.listTenantAlerts(a.owner, a.tenantId)).toEqual([
        expect.objectContaining({
          kind: 'ai_budget_limit',
          message: 'A IA atingiu o limite de uso deste mês. Fale com a Pulso para liberar.',
        }),
      ]);

      await alertsService.notifyPending();
      // O único e-mail desta empresa é o de 80% à plataforma; ao dono, nada.
      expect(emailsFor(name).every((email) => email.to === platformAlertEmail)).toBe(true);
      expect(sent.some((email) => email.to === `${a.owner}@example.test`)).toBe(false);

      const pendency = await admin.query<{ dedupe_key: string; conversation_id: string | null }>(
        `SELECT dedupe_key, conversation_id FROM actionable_pendencies
          WHERE tenant_id = $1 AND reason_code = 'AI_BUDGET_LIMIT'`,
        [a.tenantId],
      );
      expect(pendency.rows).toHaveLength(1);
      expect(pendency.rows[0]?.conversation_id).toBeNull();
      expect(pendency.rows[0]?.dedupe_key).toMatch(/^ai-budget-limit:\d{4}-\d{2}$/);
    } finally {
      await admin.query(`DELETE FROM tenants WHERE id = $1`, [a.tenantId]);
    }
  });
});
