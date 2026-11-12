import { createHmac } from 'node:crypto';
import type { buildApp } from '../src/app.js';

type TestApp = Awaited<ReturnType<typeof buildApp>>;

/**
 * Assina e envia webhooks da Meta para o app de teste.
 * Cada arquivo de teste usa um segredo próprio, por isso o helper recebe o segredo.
 */
export function webhookHelpers(appSecret: string) {
  function signature(body: string): string {
    return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
  }

  async function postWebhook(app: TestApp, body: string) {
    return app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
      payload: body,
    });
  }

  return { signature, postWebhook };
}

/**
 * Espera uma condição virar verdadeira, checando a cada `intervalMs`.
 * O timeout padrão vem do arquivo de teste, que já usava o seu próprio valor.
 */
export function createWaitFor(defaultTimeoutMs: number, intervalMs = 50) {
  return async function waitFor(
    predicate: () => boolean | Promise<boolean>,
    timeoutMs = defaultTimeoutMs,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await predicate())) {
      if (Date.now() >= deadline) throw new Error('condition was not reached before timeout');
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  };
}
