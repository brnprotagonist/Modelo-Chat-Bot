import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import {
  readAiCreditBalanceUsd,
  withAiProviderBlockAlert,
  type AiCreditOptions,
} from '../src/alerts/ai-credit.js';
import type { OperationalAlertEmail } from '../src/alerts/messages.js';
import { createOperationalAlertsService } from '../src/alerts/service.js';
import { AiProviderUnavailableError } from '../src/sales/ai-provider-error.js';
import type { ContextPack } from '../src/sales/contracts.js';

const apiKey = 'chave-secreta-do-gateway';
const platformAlertEmail = 'platform@example.test';

function logCapture() {
  const lines: string[] = [];
  const write = (...args: unknown[]) => void lines.push(JSON.stringify(args));
  return { lines, logger: { error: write, warn: write } };
}

function credit(respond: () => Response | Promise<Response>) {
  const request = vi.fn<typeof fetch>(async () => respond());
  const options: AiCreditOptions = {
    apiKey,
    baseUrl: 'https://ai-gateway.example.test/v1/',
    alertThresholdUsd: 3,
    fetch: request,
  };
  return { request, options };
}

const balance = (value: unknown) => Response.json({ balance: value, total_used: '13.60' });

describe('leitura do saldo da Vercel AI Gateway', () => {
  it('lê o saldo só pela rota gratuita de crédito', async () => {
    const { request, options } = credit(() => balance('1.39'));
    expect(await readAiCreditBalanceUsd(options)).toBe(1.39);
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe('https://ai-gateway.example.test/v1/credits');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
  });

  it.each([
    ['401', () => new Response(`invalid key ${apiKey}`, { status: 401 })],
    ['503', () => new Response('unavailable', { status: 503 })],
    ['saldo ausente', () => balance(undefined)],
    ['saldo vazio', () => balance('')],
    ['corpo que não é JSON', () => new Response('<html>')],
    ['rede', () => Promise.reject(new TypeError(`"Bearer ${apiKey}" is an invalid header value`))],
  ])('falha (%s) devolve null e registra um aviso sem a chave', async (_name, respond) => {
    const { lines, logger } = logCapture();
    expect(await readAiCreditBalanceUsd(credit(respond).options, logger)).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('ai_credit_check_failed');
    expect(lines[0]).not.toContain(apiKey);
  });
});

describe('aviso de recusa do provedor nos turnos de venda', () => {
  const context = {} as ContextPack;

  it('avisa a cada 402, encerra no primeiro turno respondido e repassa o erro', async () => {
    const calls: string[] = [];
    const results: Array<Error | string> = [
      new AiProviderUnavailableError('BUDGET'),
      new AiProviderUnavailableError('RATE_LIMIT'),
      'resposta',
      'resposta',
    ];
    const decide = withAiProviderBlockAlert(
      async () => {
        const next = results.shift()!;
        if (next instanceof Error) throw next;
        return next;
      },
      {
        reportAiProviderBlocked: async () => void calls.push('report'),
        resolveAiProviderBlocked: async () => void calls.push('resolve'),
      },
    );
    await expect(decide(context)).rejects.toMatchObject({ kind: 'BUDGET' });
    await expect(decide(context)).rejects.toMatchObject({ kind: 'RATE_LIMIT' });
    expect(await decide(context)).toBe('resposta');
    expect(await decide(context)).toBe('resposta');
    await vi.waitFor(() => expect(calls).toEqual(['report', 'resolve']));
  });

  it('uma falha do aviso não muda o turno e o encerramento é tentado de novo', async () => {
    const { lines, logger } = logCapture();
    const resolve = vi.fn(async () => {});
    resolve.mockRejectedValueOnce(new Error('banco fora do ar'));
    const decide = withAiProviderBlockAlert(
      async () => 'resposta',
      { reportAiProviderBlocked: async () => {}, resolveAiProviderBlocked: resolve },
      logger,
    );
    expect(await decide(context)).toBe('resposta');
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    expect(await decide(context)).toBe('resposta');
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
    expect(lines[0]).toContain('ai_provider_alert_failed');
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

describeWithDatabase('alerta de crédito de IA da plataforma', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await admin.end();
    await database.close();
  });

  function service(respond: () => Response | Promise<Response>) {
    const emails: OperationalAlertEmail[] = [];
    const { lines, logger } = logCapture();
    const alerts = createOperationalAlertsService({
      database,
      panelPublicUrl: 'https://painel.example.test',
      platformAlertEmail,
      monthlyMessageLimit: 2000,
      emailSender: async (email) => void emails.push(email),
      aiCredit: credit(respond).options,
      logger,
    });
    const creditEmails = () =>
      emails.filter((email) => /crédito da IA|A IA parou/.test(email.subject));
    return { alerts, creditEmails, lines };
  }

  async function rows(kind: string) {
    const result = await admin.query<{ occurrence: string; message: string; open: boolean }>(
      `SELECT occurrence, message, resolved_at IS NULL AS open FROM operational_alerts
       WHERE kind = $1 AND tenant_id IS NULL ORDER BY occurrence`,
      [kind],
    );
    return result.rows;
  }

  it('saldo baixo avisa uma vez por dia e a recuperação encerra o alerta', async () => {
    let current = '1.39';
    const { alerts, creditEmails, lines } = service(() => balance(current));

    await alerts.run(new Date('2027-03-10T12:00:00Z'));
    current = '1.10';
    await alerts.run(new Date('2027-03-10T13:00:00Z'));
    expect(creditEmails()).toHaveLength(1);
    expect(creditEmails()[0]).toMatchObject({
      to: platformAlertEmail,
      subject: 'O crédito da IA está acabando',
    });
    expect(creditEmails()[0]!.text).toContain('US$ 1,39, abaixo de US$ 3,00');
    expect(await rows('ai_budget_warn80')).toEqual([
      { occurrence: '2027-03-10', message: expect.stringContaining('US$ 1,10'), open: true },
    ]);

    // 02:59Z ainda é o mesmo dia em Brasília; às 03:00Z começa o dia seguinte.
    await alerts.run(new Date('2027-03-11T02:59:00Z'));
    expect(creditEmails()).toHaveLength(1);
    await alerts.run(new Date('2027-03-11T03:00:00Z'));
    expect(creditEmails()).toHaveLength(2);
    expect((await rows('ai_budget_warn80')).map((row) => [row.occurrence, row.open])).toEqual([
      ['2027-03-10', false],
      ['2027-03-11', true],
    ]);

    current = '20.00';
    await alerts.run(new Date('2027-03-11T04:00:00Z'));
    expect((await rows('ai_budget_warn80')).every((row) => !row.open)).toBe(true);

    // Cai de novo no mesmo dia: o painel volta a mostrar, sem outro e-mail.
    current = '0.50';
    await alerts.run(new Date('2027-03-11T05:00:00Z'));
    expect((await rows('ai_budget_warn80')).map((row) => row.open)).toEqual([false, true]);
    expect(creditEmails()).toHaveLength(2);
    expect(lines.join()).not.toContain(apiKey);
  });

  it('uma leitura que falha não abre nem encerra o alerta', async () => {
    const before = await rows('ai_budget_warn80');
    const { alerts, creditEmails, lines } = service(() => new Response('', { status: 401 }));
    await alerts.run(new Date('2027-04-10T12:00:00Z'));
    expect(await rows('ai_budget_warn80')).toEqual(before);
    expect(creditEmails()).toEqual([]);
    expect(lines.join()).toContain('http_401');
    expect(lines.join()).not.toContain(apiKey);
  });

  it('a recusa por orçamento avisa na hora, uma vez por dia, até a IA voltar', async () => {
    const { alerts, creditEmails } = service(() => balance('20.00'));
    await alerts.reportAiProviderBlocked(new Date('2027-05-10T12:00:00Z'));
    await alerts.reportAiProviderBlocked(new Date('2027-05-10T12:05:00Z'));
    // O saldo da conta não prova que o orçamento do time ou da chave foi liberado.
    await alerts.run(new Date('2027-05-10T13:00:00Z'));
    expect(creditEmails()).toEqual([
      expect.objectContaining({
        to: platformAlertEmail,
        subject: 'A IA parou: a Vercel recusou por orçamento',
      }),
    ]);
    expect((await rows('ai_budget_limit')).map((row) => row.open)).toEqual([true]);

    await alerts.resolveAiProviderBlocked(new Date('2027-05-10T14:00:00Z'));
    expect((await rows('ai_budget_limit')).map((row) => row.open)).toEqual([false]);
  });
});
