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

/** Três testes entregues por integrante a cada dez minutos. */
export const TEST_PUSH_LIMIT = 3;
/** Falhas totais também têm teto: sem ele, liberar a vaga no erro viraria spam grátis. */
export const TEST_PUSH_FAILURE_LIMIT = 10;
export const TEST_PUSH_WINDOW_MS = 10 * 60 * 1_000;
/** Teto de um envio: aparelho nenhum pode segurar o pedido HTTP além disso. */
export const TEST_PUSH_SEND_TIMEOUT_MS = 10_000;

export type TestPushGate =
  | { allowed: true; reservation: TestPushReservation }
  | { allowed: false; retryAfterSeconds: number };

export type TestPushReservation = {
  /** O envio entregou em algum aparelho: a vaga fica gasta até sair da janela. */
  commit(): void;
  /** Nenhum aparelho recebeu: libera a vaga e conta uma falha rumo ao teto. */
  release(): void;
};

/**
 * Limite em memória, por (empresa, integrante): o backend é uma instância só,
 * como no resto do worker. Reiniciar a API libera o botão, e é só isso que o
 * teste precisa — a proteção real é não mandar aviso para outro aparelho.
 *
 * A vaga é reservada no início do envio (é o que impede dois cliques ao mesmo
 * tempo de furar o teto) e só vira gasto quando algum aparelho recebe. Se
 * todos falham, a reserva volta e o erro entra na lista de falhas, com teto
 * próprio mais alto: repetir clique num serviço de push caído para logo.
 */
export function createTestPushLimiter(
  options: {
    limit?: number;
    failureLimit?: number;
    windowMs?: number;
    now?: () => number;
  } = {},
) {
  const limit = options.limit ?? TEST_PUSH_LIMIT;
  const failureLimit = options.failureLimit ?? TEST_PUSH_FAILURE_LIMIT;
  const windowMs = options.windowMs ?? TEST_PUSH_WINDOW_MS;
  const now = options.now ?? Date.now;
  type Entry = { sent: number[]; failed: number[] };
  const hits = new Map<string, Entry>();

  // Chaves de quem não volta nunca acumularam para sempre: a cada verificação
  // saem da memória as entradas sem nenhum registro dentro da janela.
  function prune(at: number) {
    for (const [key, entry] of hits) {
      entry.sent = entry.sent.filter((stamp) => at - stamp < windowMs);
      entry.failed = entry.failed.filter((stamp) => at - stamp < windowMs);
      if (entry.sent.length === 0 && entry.failed.length === 0) hits.delete(key);
    }
  }

  const retryAfter = (stamps: number[], at: number) =>
    Math.max(1, Math.ceil((stamps[0]! + windowMs - at) / 1_000));

  return {
    begin(key: string): TestPushGate {
      const at = now();
      prune(at);
      const entry = hits.get(key) ?? { sent: [], failed: [] };
      hits.set(key, entry);
      if (entry.failed.length >= failureLimit)
        return { allowed: false, retryAfterSeconds: retryAfter(entry.failed, at) };
      if (entry.sent.length >= limit)
        return { allowed: false, retryAfterSeconds: retryAfter(entry.sent, at) };
      entry.sent.push(at);
      let settled = false;
      const reservation: TestPushReservation = {
        commit() {
          settled = true;
        },
        release() {
          if (settled) return;
          settled = true;
          const releasedAt = now();
          prune(releasedAt);
          const index = entry.sent.indexOf(at);
          if (index >= 0) entry.sent.splice(index, 1);
          entry.failed.push(releasedAt);
          if (entry.sent.length === 0 && entry.failed.length === 0) hits.delete(key);
        },
      };
      return { allowed: true, reservation };
    },
    /** Chaves no mapa hoje; exposto para o teste de poda conferir a memória. */
    size() {
      return hits.size;
    },
  };
}
