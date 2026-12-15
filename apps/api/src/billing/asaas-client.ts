import { z } from 'zod';

export type AsaasFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export type AsaasCustomer = {
  name: string;
  email: string;
  phone: string;
  /** CPF ou CNPJ, com ou sem pontuação; só dígitos vão para o Asaas. */
  cpfCnpj: string;
};

export type AsaasBillingType = 'PIX' | 'CREDIT_CARD' | 'UNDEFINED';

export type PixSubscriptionResult = {
  externalSubscriptionId: string;
  externalCustomerId: string;
  pixCode: string;
  pixImage: string | null;
};

export type CardSubscriptionResult = {
  externalSubscriptionId: string;
  externalCustomerId: string;
  /** Página hospedada do Asaas onde o cliente digita o cartão. */
  invoiceUrl: string;
};

export class AsaasError extends Error {
  constructor(
    readonly kind: 'http' | 'invalid_response',
    readonly status: number | null = null,
  ) {
    super(kind === 'http' ? `asaas_http_${status}` : 'asaas_invalid_response');
    this.name = 'AsaasError';
  }
}

const customerSchema = z.object({ id: z.string().min(1) }).passthrough();

const customerListSchema = z.object({
  data: z
    .array(
      z
        .object({
          id: z.string().min(1),
          email: z.string().nullish(),
          cpfCnpj: z.string().nullish(),
        })
        .passthrough(),
    )
    .default([]),
});

const subscriptionSchema = z
  .object({
    id: z.string().min(1),
    customer: z.string().min(1).nullish(),
  })
  .passthrough();

const paymentSchema = z
  .object({
    id: z.string().min(1),
    invoiceUrl: z.string().url().nullish(),
  })
  .passthrough();

const paymentsListSchema = z.object({ data: z.array(paymentSchema).default([]) });

const pixQrCodeSchema = z.object({
  payload: z.string().min(1),
  encodedImage: z.string().min(1).optional(),
});

function digits(value: string): string {
  return value.replace(/\D/g, '');
}

function base64Image(value: string | undefined): string | null {
  if (!value) return null;
  return value.startsWith('data:') || /^https?:\/\//i.test(value)
    ? value
    : `data:image/png;base64,${value}`;
}

export function buildCustomerBody(customer: AsaasCustomer) {
  return {
    name: customer.name,
    email: customer.email,
    phone: digits(customer.phone),
    cpfCnpj: digits(customer.cpfCnpj),
  };
}

export function buildSubscriptionBody(input: {
  customerId: string;
  billingType: AsaasBillingType;
  amountCents: number;
  nextDueDate: string;
  externalReference: string;
}) {
  return {
    customer: input.customerId,
    billingType: input.billingType,
    value: input.amountCents / 100,
    nextDueDate: input.nextDueDate,
    cycle: 'MONTHLY',
    description: 'Plano Pulso mensal',
    externalReference: input.externalReference,
    // Sem pixAutomaticAuthorizationMode: o padrão já é OPTIONAL, a oferta de
    // Pix Automático na cobrança vigente (docs.asaas.com, "Oferta automática
    // de Pix Automático em assinaturas via API"). Só DISABLED desliga a
    // oferta; conta inelegível cria a assinatura sem a autorização.
  };
}

export function createAsaasClient(options: {
  baseUrl: string;
  apiKey: string;
  fetch: AsaasFetch;
  timeoutMs?: number;
}) {
  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const timeoutMs = options.timeoutMs ?? 10_000;
  // O Asaas valida o cartão durante a criação da assinatura e recomenda
  // timeout de pelo menos 60s nessa chamada: abortar cedo e tentar de novo
  // pode criar uma segunda assinatura cobrando o mesmo cliente.
  const cardTimeoutMs = Math.max(timeoutMs, 60_000);

  async function request(
    method: string,
    path: string,
    body?: unknown,
    timeout = timeoutMs,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let response;
    try {
      response = await options.fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          access_token: options.apiKey,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
    } catch {
      throw new AsaasError('http', null);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) throw new AsaasError('http', response.status);
    try {
      return await response.json();
    } catch {
      if (method === 'DELETE') return {};
      throw new AsaasError('invalid_response');
    }
  }

  async function ensureCustomer(customer: AsaasCustomer): Promise<string> {
    const query = new URLSearchParams({ email: customer.email });
    const parsed = customerListSchema.safeParse(await request('GET', `/customers?${query}`));
    if (!parsed.success) throw new AsaasError('invalid_response');
    const documentDigits = digits(customer.cpfCnpj);
    const existing = parsed.data.data.find(
      (candidate) =>
        candidate.email?.toLowerCase() === customer.email.toLowerCase() &&
        (!candidate.cpfCnpj || !documentDigits || digits(candidate.cpfCnpj) === documentDigits),
    );
    if (existing) return existing.id;
    const created = customerSchema.safeParse(
      await request('POST', '/customers', buildCustomerBody(customer)),
    );
    if (!created.success) throw new AsaasError('invalid_response');
    return created.data.id;
  }

  async function createSubscription(input: {
    identifier: string;
    amountCents: number;
    customer: AsaasCustomer;
    billingType: AsaasBillingType;
    nextDueDate: string;
  }): Promise<{ externalSubscriptionId: string; externalCustomerId: string }> {
    const customerId = await ensureCustomer(input.customer);
    const timeout = input.billingType === 'CREDIT_CARD' ? cardTimeoutMs : undefined;
    const parsed = subscriptionSchema.safeParse(
      await request(
        'POST',
        '/subscriptions',
        buildSubscriptionBody({
          customerId,
          billingType: input.billingType,
          amountCents: input.amountCents,
          nextDueDate: input.nextDueDate,
          externalReference: input.identifier,
        }),
        timeout,
      ),
    );
    if (!parsed.success) throw new AsaasError('invalid_response');
    return {
      externalSubscriptionId: parsed.data.id,
      externalCustomerId: parsed.data.customer ?? customerId,
    };
  }

  async function firstPayment(subscriptionId: string) {
    const parsed = paymentsListSchema.safeParse(
      await request('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}/payments`),
    );
    if (!parsed.success || !parsed.data.data[0]) throw new AsaasError('invalid_response');
    return parsed.data.data[0];
  }

  /**
   * Desfaz uma assinatura criada cujo QR code ou checkout não chegou à Pulso:
   * sem linha no banco ela cobraria o cliente sem termos como identificá-la.
   * A falha da limpeza não substitui o erro original.
   */
  async function discardSubscription(externalSubscriptionId: string): Promise<void> {
    try {
      await request('DELETE', `/subscriptions/${encodeURIComponent(externalSubscriptionId)}`);
    } catch {
      // O erro original é o que o chamador precisa receber.
    }
  }

  return {
    async createPixSubscription(input: {
      identifier: string;
      amountCents: number;
      customer: AsaasCustomer;
      nextDueDate: string;
    }): Promise<PixSubscriptionResult> {
      const subscription = await createSubscription({ ...input, billingType: 'PIX' });
      try {
        const payment = await firstPayment(subscription.externalSubscriptionId);
        const qr = pixQrCodeSchema.safeParse(
          await request('GET', `/payments/${encodeURIComponent(payment.id)}/pixQrCode`),
        );
        if (!qr.success) throw new AsaasError('invalid_response');
        return {
          ...subscription,
          pixCode: qr.data.payload,
          pixImage: base64Image(qr.data.encodedImage),
        };
      } catch (error) {
        await discardSubscription(subscription.externalSubscriptionId);
        throw error;
      }
    },

    async createCardSubscription(input: {
      identifier: string;
      amountCents: number;
      customer: AsaasCustomer;
      nextDueDate: string;
    }): Promise<CardSubscriptionResult> {
      const subscription = await createSubscription({ ...input, billingType: 'CREDIT_CARD' });
      try {
        const payment = await firstPayment(subscription.externalSubscriptionId);
        if (!payment.invoiceUrl) throw new AsaasError('invalid_response');
        return { ...subscription, invoiceUrl: payment.invoiceUrl };
      } catch (error) {
        await discardSubscription(subscription.externalSubscriptionId);
        throw error;
      }
    },

    async cancelSubscription(externalSubscriptionId: string): Promise<void> {
      try {
        await request('DELETE', `/subscriptions/${encodeURIComponent(externalSubscriptionId)}`);
      } catch (error) {
        // Assinatura já removida (a resposta da primeira tentativa se perdeu):
        // o cancelamento converge em vez de prender o alerta para sempre.
        if (error instanceof AsaasError && error.status === 404) return;
        throw error;
      }
    },
  };
}

export type AsaasClient = ReturnType<typeof createAsaasClient>;
