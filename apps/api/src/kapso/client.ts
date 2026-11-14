export type KapsoPhoneNumber = {
  phoneNumberId: string;
  name: string | null;
  status: string | null;
  metaAppId: string | null;
  businessAccountId: string | null;
  displayPhoneNumber: string | null;
};

export type KapsoProjectWebhook = {
  id: string;
  projectId: string;
};

export type KapsoProjectWebhookInput = {
  url: string;
  secret: string;
  events: string[];
};

export type KapsoClient = {
  listPhoneNumbers(apiKey: string): Promise<KapsoPhoneNumber[]>;
  createProjectWebhook(
    apiKey: string,
    input: KapsoProjectWebhookInput,
  ): Promise<KapsoProjectWebhook>;
  deletePhoneNumber(apiKey: string, phoneNumberId: string): Promise<void>;
};

export class KapsoApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'KapsoApiError';
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type RawPhoneNumber = {
  id?: string;
  phone_number_id?: string;
  name?: string | null;
  status?: string | null;
  meta_app_id?: string | null;
  business_account_id?: string | null;
  display_phone_number?: string | null;
};

type RawPhoneNumberPage = {
  data?: RawPhoneNumber[];
  meta?: { total_pages?: number };
};

type RawWebhookResponse = {
  data?: { id?: string; project_id?: string };
};

/**
 * Um número sandbox compartilhado da Kapso não conta como número real do
 * projeto. A Kapso devolve `meta_app_id: null` para sandbox; o nome também é
 * checado como defesa para respostas antigas.
 */
export function isSandboxPhoneNumber(number: KapsoPhoneNumber): boolean {
  if (number.metaAppId === null) return true;
  return /sandbox/i.test(number.name ?? '') || /sandbox/i.test(number.displayPhoneNumber ?? '');
}

export function hasRealConnectedNumber(numbers: KapsoPhoneNumber[]): boolean {
  return numbers.some((number) => !isSandboxPhoneNumber(number));
}

function mapPhoneNumber(raw: RawPhoneNumber): KapsoPhoneNumber {
  return {
    phoneNumberId: raw.phone_number_id ?? raw.id ?? '',
    name: raw.name ?? null,
    status: raw.status ?? null,
    metaAppId: raw.meta_app_id ?? null,
    businessAccountId: raw.business_account_id ?? null,
    displayPhoneNumber: raw.display_phone_number ?? null,
  };
}

export function createKapsoClient(
  options: {
    fetch?: FetchLike;
    baseUrl?: string;
  } = {},
): KapsoClient {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const baseUrl = (options.baseUrl ?? 'https://api.kapso.ai/platform/v1').replace(/\/$/, '');

  async function request(apiKey: string, path: string, init: RequestInit = {}) {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        'X-API-Key': apiKey,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new KapsoApiError(
        response.status,
        `Kapso request failed (${response.status})${body ? `: ${body.slice(0, 300)}` : ''}`,
      );
    }
    return response;
  }

  return {
    async listPhoneNumbers(apiKey) {
      const numbers: KapsoPhoneNumber[] = [];
      for (let page = 1; page <= 50; page += 1) {
        const response = await request(apiKey, `/whatsapp/phone_numbers?per_page=100&page=${page}`);
        const body = (await response.json()) as RawPhoneNumberPage;
        numbers.push(...(body.data ?? []).map(mapPhoneNumber));
        const totalPages = body.meta?.total_pages ?? 1;
        if (page >= totalPages) break;
      }
      return numbers;
    },

    async createProjectWebhook(apiKey, input) {
      const response = await request(apiKey, '/whatsapp/webhooks', {
        method: 'POST',
        body: JSON.stringify({
          whatsapp_webhook: {
            url: input.url,
            secret_key: input.secret,
            events: input.events,
            payload_version: 'v2',
          },
        }),
      });
      const body = (await response.json()) as RawWebhookResponse;
      if (!body.data?.id) throw new KapsoApiError(502, 'Kapso did not return a webhook id');
      return { id: body.data.id, projectId: body.data.project_id ?? '' };
    },

    async deletePhoneNumber(apiKey, phoneNumberId) {
      try {
        await request(apiKey, `/whatsapp/phone_numbers/${encodeURIComponent(phoneNumberId)}`, {
          method: 'DELETE',
        });
      } catch (error) {
        // Já desconectado: a liberação continua idempotente.
        if (error instanceof KapsoApiError && error.status === 404) return;
        throw error;
      }
    },
  };
}
