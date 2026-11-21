import { createHash } from 'node:crypto';
import type { WhatsAppConnectionFailureReason } from '@pulso/database';

const MAX_PARAMS = 30;
const MAX_VALUE_LENGTH = 500;

/** Chaves cujo nome indica segredo, contato ou sessão e nunca podem ser gravadas. */
const DROPPED_KEY_PARTS = [
  'token',
  'secret',
  'password',
  'key',
  'auth',
  'session',
  'signature',
  'phone',
  'email',
];

/** Chaves exatas descartadas: `status` já é conhecido e as demais são credenciais. */
const DROPPED_KEYS = new Set(['status', 'code', 'state']);

/**
 * Guarda só o que ajuda a diagnosticar a falha. A Kapso não documenta a volta
 * com `status=failure`, então o valor recebido é cortado e as chaves sensíveis
 * são descartadas antes de qualquer gravação.
 */
export function sanitizeConnectionFailureParams(
  input: Record<string, string>,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  let kept = 0;
  // Ordenar antes de cortar mantém o resultado estável entre requisições.
  for (const key of Object.keys(input).sort()) {
    if (kept === MAX_PARAMS) break;
    const lower = key.toLowerCase();
    if (DROPPED_KEYS.has(lower)) continue;
    if (DROPPED_KEY_PARTS.some((part) => lower.includes(part))) continue;
    sanitized[key] = input[key]!.slice(0, MAX_VALUE_LENGTH);
    kept += 1;
  }
  return sanitized;
}

/**
 * Classifica o motivo a partir dos valores já sanitizados. A ordem importa: o
 * limite de portfólios vem antes de "registrado" e de conta restrita.
 */
export function classifyConnectionFailure(
  params: Record<string, string>,
): WhatsAppConnectionFailureReason | null {
  const text = Object.values(params).join(' ').toLowerCase();
  const portfolioWords = ['business', 'portfolio', 'negócio', 'negocio', 'portfólio'];
  if (
    text.includes('1690114') ||
    (text.includes('limit') && portfolioWords.some((word) => text.includes(word)))
  ) {
    return 'portfolio_limit';
  }
  if (text.includes('registered') || text.includes('registrado')) return 'number_registered';
  if (
    ['restrict', 'banned', 'disabled', 'bloquead', 'restrit'].some((word) => text.includes(word))
  ) {
    return 'restricted_account';
  }
  return null;
}

/** SHA-256 do JSON com as chaves ordenadas, para idempotência do registro. */
export function connectionFailureFingerprint(params: Record<string, string>): string {
  const sorted = Object.fromEntries(
    Object.keys(params)
      .sort()
      .map((key) => [key, params[key]]),
  );
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

/** Link do suporte no WhatsApp; qualquer valor fora dos dois domínios vira `null`. */
export function whatsAppSupportUrl(value: string | null | undefined): string | null {
  const candidate = value?.trim();
  if (!candidate) return null;
  if (
    !candidate.startsWith('https://wa.me/') &&
    !candidate.startsWith('https://api.whatsapp.com/')
  ) {
    return null;
  }
  return candidate;
}
