import { z } from 'zod';

export type AmploPayFetch = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export type AmploPayCustomer = {
  name: string;
  email: string;
  phone: string;
  document: string;
};

export type PixSubscriptionResult = {
  externalSubscriptionId: string;
  externalCustomerId: string | null;
  pixCode: string;
  pixImage: string | null;
};

export class AmploPayError extends Error {
  constructor(
    readonly kind: 'http' | 'invalid_response',
    readonly status: number | null = null,
  ) {
    super(kind === 'http' ? `amplopay_http_${status}` : 'amplopay_invalid_response');
    this.name = 'AmploPayError';
  }
}

const pixResponseSchema = z
  .object({
    id: z.string().min(1).optional(),
    subscriptionId: z.string().min(1).optional(),
    transactionId: z.string().min(1).optional(),
    subscription: z
      .object({
        id: z.string().min(1).optional(),
        identifier: z.string().min(1).optional(),
      })
      .passthrough()
      .optional(),
    pix: z
      .object({
        code: z.string().min(1).optional(),
        image: z.string().min(1).optional(),
        base64: z.string().optional(),
      })
      .passthrough()
      .optional(),
    qrCode: z.string().min(1).optional(),
    qrCodeImage: z.string().min(1).optional(),
  })
  .passthrough();

const checkoutResponseSchema = z
  .object({ success: z.boolean().optional(), checkoutUrl: z.string().url() })
  .passthrough();

function base64Image(value: string | undefined): string | null {
  if (!value) return null;
  return value.startsWith('data:') ? value : `data:image/png;base64,${value}`;
}

export function buildPixSubscriptionBody(input: {
  identifier: string;
  amountCents: number;
  planId: string;
  customer: AmploPayCustomer;
  callbackUrl?: string;
}) {
  const amount = input.amountCents / 100;
  return {
    identifier: input.identifier,
    amount,
    client: input.customer,
    product: { id: input.planId, name: 'Plano Pulso', price: amount },
    subscription: { periodicityType: 'MONTHS', periodicity: 1, firstChargeIn: 0 },
    ...(input.callbackUrl ? { callbackUrl: input.callbackUrl } : {}),
  };
}

export function buildCheckoutBody(input: {
  identifier: string;
  planId: string;
  amountCents: number;
  customer: AmploPayCustomer;
  thankYouPage: string;
}) {
  return {
    identifier: input.identifier,
    product: {
      externalId: input.planId,
      name: 'Plano Pulso',
      offer: {
        name: 'Plano mensal',
        price: input.amountCents,
        offerType: 'NATIONAL',
        currency: 'BRL',
        lang: 'pt-BR',
      },
    },
    settings: {
      paymentMethods: ['CREDIT_CARD'],
      acceptedDocs: ['CPF'],
      thankYouPage: input.thankYouPage,
      askForAddress: false,
      colors: {
        primary: '#8CF2B4',
        background: '#0A0A0A',
        text: '#F2F1ED',
        buttonText: '#0A0A0A',
      },
    },
    customer: input.customer,
  };
}

export function createAmploPayClient(options: {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  fetch: AmploPayFetch;
}) {
  const baseUrl = options.baseUrl.replace(/\/$/, '');

  async function post(path: string, body: unknown): Promise<unknown> {
    let response;
    try {
      response = await options.fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-public-key': options.publicKey,
          'x-secret-key': options.secretKey,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new AmploPayError('http', null);
    }
    if (!response.ok) throw new AmploPayError('http', response.status);
    try {
      return await response.json();
    } catch {
      throw new AmploPayError('invalid_response');
    }
  }

  return {
    async createPixSubscription(input: {
      identifier: string;
      amountCents: number;
      planId: string;
      customer: AmploPayCustomer;
      callbackUrl?: string;
    }): Promise<PixSubscriptionResult> {
      const parsed = pixResponseSchema.safeParse(
        await post('/gateway/pix/subscription', buildPixSubscriptionBody(input)),
      );
      if (!parsed.success) throw new AmploPayError('invalid_response');
      const body = parsed.data;
      const pixCode = body.pix?.code ?? body.qrCode;
      const externalSubscriptionId =
        body.subscription?.id ??
        body.subscriptionId ??
        body.id ??
        body.transactionId ??
        input.identifier;
      if (!pixCode) throw new AmploPayError('invalid_response');
      return {
        externalSubscriptionId,
        externalCustomerId: null,
        pixCode,
        pixImage: body.pix?.image ?? body.qrCodeImage ?? base64Image(body.pix?.base64),
      };
    },

    async createCheckout(input: {
      identifier: string;
      planId: string;
      amountCents: number;
      customer: AmploPayCustomer;
      thankYouPage: string;
    }): Promise<{ checkoutUrl: string }> {
      const parsed = checkoutResponseSchema.safeParse(
        await post('/gateway/checkout', buildCheckoutBody(input)),
      );
      if (!parsed.success) throw new AmploPayError('invalid_response');
      return { checkoutUrl: parsed.data.checkoutUrl };
    },
  };
}

export type AmploPayClient = ReturnType<typeof createAmploPayClient>;
