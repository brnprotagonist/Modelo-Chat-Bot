import type { PushPayload } from './worker.js';

/**
 * Notificação de teste (#516): o dono confere no próprio aparelho que o aviso
 * chega. O título não promete nada e a tag substitui um teste anterior em vez
 * de empilhar avisos na tela de bloqueio.
 */
export const TEST_PUSH_PAYLOAD: PushPayload = {
  title: '🔔 Pulso: o aviso chegou',
  url: '/#notificacoes',
  tag: 'pulso-teste',
};

/** Três testes por integrante a cada dez minutos. */
export const TEST_PUSH_LIMIT = 3;
export const TEST_PUSH_WINDOW_MS = 10 * 60 * 1_000;

export type TestPushGate =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Limite em memória, por (empresa, integrante): o backend é uma instância só,
 * como no resto do worker. Reiniciar a API libera o botão, e é só isso que o
 * teste precisa — a proteção real é não mandar aviso para outro aparelho.
 */
export function createTestPushLimiter(
  options: { limit?: number; windowMs?: number; now?: () => number } = {},
) {
  const limit = options.limit ?? TEST_PUSH_LIMIT;
  const windowMs = options.windowMs ?? TEST_PUSH_WINDOW_MS;
  const now = options.now ?? Date.now;
  const hits = new Map<string, number[]>();

  return {
    take(key: string): TestPushGate {
      const at = now();
      const recent = (hits.get(key) ?? []).filter((stamp) => at - stamp < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        const oldest = recent[recent.length - limit] ?? recent[0]!;
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - at) / 1_000)),
        };
      }
      recent.push(at);
      hits.set(key, recent);
      return { allowed: true, remaining: limit - recent.length };
    },
  };
}
