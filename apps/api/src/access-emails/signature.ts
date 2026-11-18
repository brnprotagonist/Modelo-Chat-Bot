import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { z } from 'zod';

const MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000;
const JWKS_CACHE_MS = 5 * 60 * 1000;

const webhookEventSchema = z.object({
  event_id: z.string().uuid(),
  event_type: z.string().min(1).max(100),
  user: z.object({
    email: z.string().email(),
    name: z.string().nullish(),
  }),
  event_data: z.record(z.string(), z.unknown()).optional(),
});

export type NeonAuthWebhookEvent = z.infer<typeof webhookEventSchema>;

export class WebhookVerificationError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export class WebhookJwksUnavailableError extends Error {}

export class WebhookPayloadError extends Error {}

type Jwk = JsonWebKey & { kid?: string };

function headerValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function decodeJwsHeader(value: string) {
  try {
    return z
      .object({ alg: z.literal('EdDSA'), typ: z.string().optional(), kid: z.string().optional() })
      .parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
  } catch {
    throw new WebhookVerificationError('invalid_signature_header');
  }
}

/**
 * O Neon Auth assina cada entrega com EdDSA (Ed25519) num JWS destacado e
 * publica a chave em JWKS. Não existe segredo compartilhado do webhook.
 */
export function createNeonAuthWebhookVerifier(input: {
  jwksUrl: string;
  fetch?: typeof fetch;
  now?: () => number;
  maxAgeMs?: number;
  jwksCacheMs?: number;
}) {
  const send = input.fetch ?? fetch;
  const now = input.now ?? Date.now;
  const maxAgeMs = input.maxAgeMs ?? MAX_SIGNATURE_AGE_MS;
  const jwksCacheMs = input.jwksCacheMs ?? JWKS_CACHE_MS;
  let cachedKeys: { keys: Jwk[]; fetchedAt: number } | null = null;

  async function fetchKeys(): Promise<Jwk[]> {
    let response: Response;
    try {
      response = await send(input.jwksUrl, { headers: { accept: 'application/json' } });
    } catch {
      throw new WebhookJwksUnavailableError('jwks_unreachable');
    }
    if (!response.ok) throw new WebhookJwksUnavailableError(`jwks_http_${response.status}`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new WebhookJwksUnavailableError('jwks_invalid_json');
    }
    const parsed = z.object({ keys: z.array(z.record(z.string(), z.unknown())) }).safeParse(body);
    if (!parsed.success) throw new WebhookJwksUnavailableError('jwks_invalid_payload');
    return parsed.data.keys as Jwk[];
  }

  async function publicKey(kid: string): Promise<Jwk> {
    if (cachedKeys && now() - cachedKeys.fetchedAt < jwksCacheMs) {
      const cached = cachedKeys.keys.find((key) => key.kid === kid);
      if (cached) return cached;
    }
    // Unknown kid também força uma atualização: o Neon pode ter rotacionado a chave.
    const keys = await fetchKeys();
    cachedKeys = { keys, fetchedAt: now() };
    const key = keys.find((candidate) => candidate.kid === kid);
    if (!key) throw new WebhookVerificationError('unknown_signing_key');
    return key;
  }

  return async function verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<NeonAuthWebhookEvent> {
    const signature = headerValue(headers['x-neon-signature']);
    const kid = headerValue(headers['x-neon-signature-kid']);
    const timestamp = headerValue(headers['x-neon-timestamp']);
    if (!signature || !kid || !timestamp) {
      throw new WebhookVerificationError('missing_signature');
    }
    const timestampMs = Number(timestamp);
    if (!Number.isSafeInteger(timestampMs)) {
      throw new WebhookVerificationError('invalid_timestamp');
    }
    if (Math.abs(now() - timestampMs) > maxAgeMs) {
      throw new WebhookVerificationError('stale_timestamp');
    }

    const [headerB64, emptyPayload, signatureB64] = signature.split('.');
    if (!headerB64 || emptyPayload !== '' || !signatureB64) {
      throw new WebhookVerificationError('invalid_signature_format');
    }
    decodeJwsHeader(headerB64);

    const payloadB64 = rawBody.toString('base64url');
    const signaturePayload = `${timestamp}.${payloadB64}`;
    const signingInput = `${headerB64}.${Buffer.from(signaturePayload, 'utf8').toString('base64url')}`;
    let signatureValid: boolean;
    try {
      signatureValid = verify(
        null,
        Buffer.from(signingInput),
        createPublicKey({ key: await publicKey(kid), format: 'jwk' }),
        Buffer.from(signatureB64, 'base64url'),
      );
    } catch {
      throw new WebhookVerificationError('invalid_signature');
    }
    if (!signatureValid) throw new WebhookVerificationError('invalid_signature');

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new WebhookPayloadError('invalid_payload');
    }
    const parsed = webhookEventSchema.safeParse(parsedJson);
    if (!parsed.success) throw new WebhookPayloadError('invalid_payload');

    const headerEventId = headerValue(headers['x-neon-event-id']);
    const headerEventType = headerValue(headers['x-neon-event-type']);
    if (headerEventId !== undefined && headerEventId !== parsed.data.event_id) {
      throw new WebhookPayloadError('event_id_mismatch');
    }
    if (headerEventType !== undefined && headerEventType !== parsed.data.event_type) {
      throw new WebhookPayloadError('event_type_mismatch');
    }
    return parsed.data;
  };
}

export type NeonAuthWebhookVerifier = ReturnType<typeof createNeonAuthWebhookVerifier>;

/** O JWKS fica na raiz do Neon Auth, ao lado dos endpoints de sessão. */
export function neonAuthJwksUrl(baseUrl: string) {
  return new URL(
    '.well-known/jwks.json',
    baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`,
  ).toString();
}
