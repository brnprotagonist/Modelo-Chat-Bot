import { createPublicKey, verify, type JsonWebKey, type KeyObject } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export type NeonAuthWebhookResult =
  { status: 'verified'; payload: unknown } | { status: 'invalid' } | { status: 'unavailable' };

export type NeonAuthWebhookVerifier = {
  verify(input: { rawBody: Buffer; headers: IncomingHttpHeaders }): Promise<NeonAuthWebhookResult>;
};

const MAX_AGE_MS = 5 * 60 * 1000;

function headerValue(headers: IncomingHttpHeaders, name: string) {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * O Neon Auth assina cada entrega com Ed25519 (JWS destacado) e publica a chave
 * em `/.well-known/jwks.json`; a assinatura cobre o corpo bruto e o timestamp.
 */
export function createNeonAuthWebhookVerifier(input: {
  jwksUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxAgeMs?: number;
  resolvePublicKey?: (kid: string) => Promise<KeyObject | null>;
}): NeonAuthWebhookVerifier {
  const fetchImpl = input.fetchImpl ?? fetch;
  const now = input.now ?? Date.now;
  const maxAgeMs = input.maxAgeMs ?? MAX_AGE_MS;
  let keys: Map<string, KeyObject> | null = null;

  async function loadKeys() {
    const response = await fetchImpl(input.jwksUrl, { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error('jwks_unavailable');
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) throw new Error('jwks_invalid');
    const loaded = new Map<string, KeyObject>();
    for (const jwk of body.keys) {
      if (typeof jwk !== 'object' || jwk === null) continue;
      const kid = (jwk as { kid?: unknown }).kid;
      if (typeof kid !== 'string' || kid === '') continue;
      try {
        loaded.set(kid, createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' }));
      } catch {
        continue;
      }
    }
    return loaded;
  }

  async function resolveKey(kid: string) {
    if (input.resolvePublicKey) return input.resolvePublicKey(kid);
    if (!keys) keys = await loadKeys();
    const cached = keys.get(kid);
    if (cached) return cached;
    // Rotação de chave: o `kid` novo só aparece no JWKS depois de um refresh.
    keys = await loadKeys();
    return keys.get(kid) ?? null;
  }

  return {
    async verify({ rawBody, headers }) {
      const signature = headerValue(headers, 'x-neon-signature');
      const kid = headerValue(headers, 'x-neon-signature-kid');
      const timestamp = headerValue(headers, 'x-neon-timestamp');
      if (!signature || !kid || !timestamp) return { status: 'invalid' };

      const parts = signature.split('.');
      const headerB64 = parts[0];
      const signatureB64 = parts[2];
      if (parts.length !== 3 || parts[1] !== '' || !headerB64 || !signatureB64) {
        return { status: 'invalid' };
      }

      const timestampMs = Number(timestamp);
      if (!Number.isFinite(timestampMs) || Math.abs(now() - timestampMs) > maxAgeMs) {
        return { status: 'invalid' };
      }

      let publicKey: KeyObject | null;
      try {
        publicKey = await resolveKey(kid);
      } catch {
        return { status: 'unavailable' };
      }
      if (!publicKey) return { status: 'invalid' };

      const payloadB64 = rawBody.toString('base64url');
      const signaturePayload = `${timestamp}.${payloadB64}`;
      const signingInput = `${headerB64}.${Buffer.from(signaturePayload, 'utf8').toString('base64url')}`;
      const valid = verify(
        null,
        Buffer.from(signingInput, 'utf8'),
        publicKey,
        Buffer.from(signatureB64, 'base64url'),
      );
      if (!valid) return { status: 'invalid' };

      try {
        return { status: 'verified', payload: JSON.parse(rawBody.toString('utf8')) as unknown };
      } catch {
        return { status: 'verified', payload: null };
      }
    },
  };
}
