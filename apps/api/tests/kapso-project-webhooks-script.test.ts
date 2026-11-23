import { describe, expect, it } from 'vitest';
import {
  accountsFromEnv,
  inspectProjectWebhooks,
  runProjectWebhookUpdate,
  type KapsoWebhookAdminClient,
  type KapsoWebhookSummary,
} from '../src/kapso/project-webhooks.js';

const ALL_EVENTS = [
  'whatsapp.phone_number.created',
  'whatsapp.phone_number.deleted',
  'whatsapp.phone_number.offboarded',
  'whatsapp.phone_number.disconnected',
  'whatsapp.phone_number.reconnected',
  'whatsapp.account.disabled',
  'whatsapp.account.restricted',
  'whatsapp.account.reinstated',
  'whatsapp.account.violation',
];

function webhook(overrides: Partial<KapsoWebhookSummary> = {}): KapsoWebhookSummary {
  return {
    id: 'webhook-1',
    kind: 'kapso',
    url: 'https://api.pulso.test/webhooks/kapso/project',
    events: [...ALL_EVENTS],
    payloadVersion: 'v2',
    phoneNumberId: null,
    ...overrides,
  };
}

class FakeAdminClient implements KapsoWebhookAdminClient {
  updates: Array<{
    apiKey: string;
    webhookId: string;
    input: { events: string[]; payloadVersion: 'v2' };
  }> = [];

  constructor(private readonly webhooksByKey: Record<string, KapsoWebhookSummary[]>) {}

  async listProjectWebhooks(apiKey: string) {
    return this.webhooksByKey[apiKey] ?? [];
  }

  async updateProjectWebhook(
    apiKey: string,
    webhookId: string,
    input: { events: string[]; payloadVersion: 'v2' },
  ) {
    this.updates.push({ apiKey, webhookId, input });
  }
}

describe('kapso-update-project-webhooks script', () => {
  it('lists the events missing from project webhooks and writes nothing without --apply', async () => {
    const client = new FakeAdminClient({
      'key-a': [
        webhook({ events: ['whatsapp.phone_number.created'], payloadVersion: 'v1' }),
        // Webhook de número não é tocado pelo script.
        webhook({ id: 'number-webhook', kind: 'meta', events: [], phoneNumberId: 'phone-1' }),
      ],
    });
    const lines: string[] = [];

    const result = await runProjectWebhookUpdate({
      client,
      accounts: [{ label: 'Conta A', apiKey: 'key-a' }],
      apply: false,
      log: (line) => lines.push(line),
    });

    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]).toMatchObject({
      accountLabel: 'Conta A',
      webhookId: 'webhook-1',
      payloadVersion: 'v1',
      needsPayloadV2: true,
    });
    expect(result.changes[0]!.missingEvents).toHaveLength(8);
    expect(result.applied).toBe(0);
    expect(client.updates).toHaveLength(0);
    expect(lines).toContain('dry-run: 1 webhook(s) precisam de ajuste; nada foi escrito.');
    expect(lines.join('\n')).toContain('payload_version: v1 -> v2');
  });

  it('merges the missing events and fixes payload v2 only with --apply', async () => {
    const client = new FakeAdminClient({
      'key-a': [
        webhook({
          events: ['whatsapp.phone_number.created', 'whatsapp.phone_number.disconnected'],
          payloadVersion: null,
        }),
      ],
    });

    const result = await runProjectWebhookUpdate({
      client,
      accounts: [{ label: 'Conta A', apiKey: 'key-a' }],
      apply: true,
      log: () => undefined,
    });

    expect(result.applied).toBe(1);
    expect(client.updates).toEqual([
      {
        apiKey: 'key-a',
        webhookId: 'webhook-1',
        input: { events: ALL_EVENTS, payloadVersion: 'v2' },
      },
    ]);
  });

  it('leaves a fully subscribed webhook alone', async () => {
    const client = new FakeAdminClient({ 'key-a': [webhook()] });
    const lines: string[] = [];

    const result = await runProjectWebhookUpdate({
      client,
      accounts: [{ label: 'Conta A', apiKey: 'key-a' }],
      apply: true,
      log: (line) => lines.push(line),
    });

    expect(result.changes).toHaveLength(0);
    expect(result.applied).toBe(0);
    expect(client.updates).toHaveLength(0);
    expect(lines).toEqual(['Todos os webhooks de projeto já assinam os 9 eventos com payload v2.']);
  });

  it('reads account keys from the environment only and rejects an empty key', () => {
    expect(
      accountsFromEnv({
        KAPSO_PROJECT_ACCOUNTS_JSON: '[{"label":"Conta A","apiKey":"key-a"},{"apiKey":"key-b"}]',
      }),
    ).toEqual([
      { label: 'Conta A', apiKey: 'key-a' },
      { label: 'conta-2', apiKey: 'key-b' },
    ]);
    expect(() => accountsFromEnv({})).toThrow(/KAPSO_PROJECT_ACCOUNTS_JSON/);
    expect(() => accountsFromEnv({ KAPSO_PROJECT_ACCOUNTS_JSON: '[{"label":"Conta A"}]' })).toThrow(
      /sem apiKey/,
    );
  });

  it('inspects without writing', async () => {
    const client = new FakeAdminClient({
      'key-a': [webhook({ events: [], payloadVersion: 'v2' })],
    });
    const changes = await inspectProjectWebhooks(client, [{ label: 'Conta A', apiKey: 'key-a' }]);
    expect(changes[0]!.missingEvents).toHaveLength(9);
    expect(client.updates).toHaveLength(0);
  });
});
