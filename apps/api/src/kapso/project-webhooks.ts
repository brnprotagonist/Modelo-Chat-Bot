/**
 * Webhooks de projeto das contas Kapso da Pulso: confere quais deixaram de
 * assinar algum dos 9 eventos do canal e, com `apply`, atualiza a lista e fixa
 * payload v2. O script `scripts/kapso-update-project-webhooks.ts` é o
 * executável; este módulo guarda o plano puro e o cliente HTTP.
 *
 * Env lido só pelo executável:
 *   KAPSO_PROJECT_ACCOUNTS_JSON  [{"label": "...", "apiKey": "..."}, ...]
 *   KAPSO_API_BASE_URL           padrão https://api.kapso.ai/platform/v1
 */
import { KAPSO_PROJECT_WEBHOOK_EVENTS } from './accounts.js';

export type KapsoProjectAccount = { label: string; apiKey: string };

export type KapsoWebhookSummary = {
  id: string;
  kind: string;
  url: string;
  events: string[];
  payloadVersion: string | null;
  phoneNumberId: string | null;
};

export type KapsoWebhookAdminClient = {
  listProjectWebhooks(apiKey: string): Promise<KapsoWebhookSummary[]>;
  updateProjectWebhook(
    apiKey: string,
    webhookId: string,
    input: { events: string[]; payloadVersion: 'v2' },
  ): Promise<void>;
};

export type ProjectWebhookChange = {
  accountLabel: string;
  apiKey: string;
  webhookId: string;
  url: string;
  missingEvents: string[];
  payloadVersion: string | null;
  /** Lista final: eventos atuais mais os que faltam, sem repetir. */
  nextEvents: string[];
  needsPayloadV2: boolean;
};

/** Lista os webhooks de projeto que precisam de ajuste. Não escreve nada. */
export async function inspectProjectWebhooks(
  client: KapsoWebhookAdminClient,
  accounts: KapsoProjectAccount[],
): Promise<ProjectWebhookChange[]> {
  const changes: ProjectWebhookChange[] = [];
  for (const account of accounts) {
    for (const webhook of await client.listProjectWebhooks(account.apiKey)) {
      // Webhooks de número (kind meta, com phone_number_id) ficam como estão.
      if (webhook.kind !== 'kapso' || webhook.phoneNumberId !== null) continue;
      const subscribed = new Set(webhook.events);
      const missingEvents = KAPSO_PROJECT_WEBHOOK_EVENTS.filter((event) => !subscribed.has(event));
      const needsPayloadV2 = webhook.payloadVersion !== 'v2';
      if (missingEvents.length === 0 && !needsPayloadV2) continue;
      // A ordem canônica vem primeiro; eventos de outros recursos ficam.
      const extraEvents = webhook.events.filter(
        (event) => !(KAPSO_PROJECT_WEBHOOK_EVENTS as readonly string[]).includes(event),
      );
      changes.push({
        accountLabel: account.label,
        apiKey: account.apiKey,
        webhookId: webhook.id,
        url: webhook.url,
        missingEvents: [...missingEvents],
        payloadVersion: webhook.payloadVersion,
        nextEvents: [...KAPSO_PROJECT_WEBHOOK_EVENTS, ...new Set(extraEvents)],
        needsPayloadV2,
      });
    }
  }
  return changes;
}

/**
 * Planeja e, só com `apply`, escreve. Devolve o plano e quantos webhooks foram
 * atualizados, para o teste provar que o dry-run não escreve.
 */
export async function runProjectWebhookUpdate(options: {
  client: KapsoWebhookAdminClient;
  accounts: KapsoProjectAccount[];
  apply: boolean;
  log?: (line: string) => void;
}): Promise<{ changes: ProjectWebhookChange[]; applied: number }> {
  const log = options.log ?? ((line: string) => console.log(line));
  const changes = await inspectProjectWebhooks(options.client, options.accounts);

  if (changes.length === 0) {
    log('Todos os webhooks de projeto já assinam os 9 eventos com payload v2.');
    return { changes, applied: 0 };
  }

  for (const change of changes) {
    log(`Conta ${change.accountLabel}`);
    log(`  webhook ${change.webhookId}`);
    log(`  url ${change.url}`);
    log(
      change.missingEvents.length === 0
        ? '  eventos: todos presentes'
        : `  faltam ${change.missingEvents.length}: ${change.missingEvents.join(', ')}`,
    );
    if (change.needsPayloadV2) {
      log(`  payload_version: ${change.payloadVersion ?? 'nulo'} -> v2`);
    }
  }

  if (!options.apply) {
    log(`dry-run: ${changes.length} webhook(s) precisam de ajuste; nada foi escrito.`);
    return { changes, applied: 0 };
  }

  let applied = 0;
  for (const change of changes) {
    await options.client.updateProjectWebhook(change.apiKey, change.webhookId, {
      events: change.nextEvents,
      payloadVersion: 'v2',
    });
    applied += 1;
  }
  log(`aplicado: ${applied} webhook(s) atualizados.`);
  return { changes, applied };
}

type RawWebhookList = {
  data?: Array<{
    id?: string;
    kind?: string;
    url?: string;
    events?: unknown;
    payload_version?: string | null;
    phone_number_id?: string | null;
  }>;
  meta?: { total_pages?: number };
};

function mapWebhook(raw: NonNullable<RawWebhookList['data']>[number]): KapsoWebhookSummary {
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    kind: typeof raw.kind === 'string' ? raw.kind : 'kapso',
    url: typeof raw.url === 'string' ? raw.url : '',
    events: Array.isArray(raw.events)
      ? raw.events.filter((event): event is string => typeof event === 'string')
      : [],
    payloadVersion: typeof raw.payload_version === 'string' ? raw.payload_version : null,
    phoneNumberId:
      typeof raw.phone_number_id === 'string' && raw.phone_number_id.length > 0
        ? raw.phone_number_id
        : null,
  };
}

export function createKapsoWebhookAdminClient(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): KapsoWebhookAdminClient {
  async function request(apiKey: string, endpoint: string, init?: RequestInit): Promise<Response> {
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}${endpoint}`, {
      ...init,
      headers: {
        'X-API-Key': apiKey,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) {
      throw new Error(`Kapso ${init?.method ?? 'GET'} ${endpoint} falhou com ${response.status}`);
    }
    return response;
  }

  return {
    async listProjectWebhooks(apiKey) {
      const webhooks: KapsoWebhookSummary[] = [];
      for (let page = 1; page <= 50; page += 1) {
        const response = await request(apiKey, `/whatsapp/webhooks?per_page=100&page=${page}`);
        const body = (await response.json()) as RawWebhookList;
        webhooks.push(...(body.data ?? []).map(mapWebhook));
        if (page >= (body.meta?.total_pages ?? 1)) break;
      }
      return webhooks;
    },

    async updateProjectWebhook(apiKey, webhookId, input) {
      await request(apiKey, `/whatsapp/webhooks/${encodeURIComponent(webhookId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          whatsapp_webhook: { events: input.events, payload_version: input.payloadVersion },
        }),
      });
    },
  };
}

export function accountsFromEnv(env: NodeJS.ProcessEnv = process.env): KapsoProjectAccount[] {
  const raw = env.KAPSO_PROJECT_ACCOUNTS_JSON?.trim();
  if (!raw) throw new Error('KAPSO_PROJECT_ACCOUNTS_JSON é obrigatória');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('KAPSO_PROJECT_ACCOUNTS_JSON não é JSON válido');
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('KAPSO_PROJECT_ACCOUNTS_JSON precisa de ao menos uma conta');
  }
  return parsed.map((item: unknown, index: number) => {
    const record = (typeof item === 'object' && item !== null ? item : {}) as Record<
      string,
      unknown
    >;
    const apiKey = typeof record.apiKey === 'string' ? record.apiKey.trim() : '';
    if (!apiKey) throw new Error(`conta ${index + 1} sem apiKey`);
    const label =
      typeof record.label === 'string' && record.label.trim()
        ? record.label.trim()
        : `conta-${index + 1}`;
    return { label, apiKey };
  });
}
