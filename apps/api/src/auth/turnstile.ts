import { createHmac } from 'node:crypto';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileVerifier = {
  verify(input: { token: string; remoteIp: string }): Promise<boolean>;
};

export type TurnstileVerifierOptions = {
  secretKey: string;
  verifyUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Valida o token do Cloudflare Turnstile no servidor. Sem chave configurada o
 * recurso fica desligado e o fluxo de acesso continua como antes (#368).
 */
export function createTurnstileVerifier(options: TurnstileVerifierOptions): TurnstileVerifier {
  const verifyUrl = options.verifyUrl ?? TURNSTILE_VERIFY_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;

  return {
    async verify({ token, remoteIp }) {
      if (!token) return false;
      const form = new URLSearchParams({
        secret: options.secretKey,
        response: token,
        ...(remoteIp ? { remoteip: remoteIp } : {}),
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(verifyUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: controller.signal,
        });
        if (!response.ok) return false;
        const body = (await response.json().catch(() => null)) as { success?: unknown } | null;
        return body?.success === true;
      } catch {
        // Falha de rede não vira token válido: o formulário pede para tentar de novo.
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function turnstileSecretFromEnv(input: NodeJS.ProcessEnv = process.env): string | null {
  const secret = input.TURNSTILE_SECRET_KEY?.trim();
  return secret ? secret : null;
}

/** HMAC usado nas chaves de limite; nunca guarda o e-mail em texto. */
export function emailRateLimitKey(email: string, secret: string): string {
  return createHmac('sha256', secret).update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
}
