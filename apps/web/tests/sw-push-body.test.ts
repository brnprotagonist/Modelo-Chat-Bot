import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';

const swPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sw.js');

type ShownNotification = { title: string; options: Record<string, unknown> };

async function runPush(payload: unknown): Promise<ShownNotification[]> {
  const source = await readFile(swPath, 'utf8');
  const listeners = new Map<string, (event: unknown) => void>();
  const shown: ShownNotification[] = [];
  const self = {
    addEventListener(type: string, listener: (event: unknown) => void) {
      listeners.set(type, listener);
    },
    registration: {
      scope: 'http://localhost/',
      showNotification(title: string, options: Record<string, unknown>) {
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
    clients: {
      claim: () => Promise.resolve(),
      matchAll: async () => [],
      openWindow: async () => null,
    },
    location: { origin: 'http://localhost' },
  };
  new Script(source).runInNewContext({ self, URL });
  const handler = listeners.get('push');
  if (!handler) throw new Error('sw.js não registrou o ouvinte de push');
  let pending: Promise<unknown> | undefined;
  handler({
    data: { json: () => payload },
    waitUntil(promise: Promise<unknown>) {
      pending = promise;
    },
  });
  await pending;
  return shown;
}

describe('service worker do painel (push)', () => {
  it('passa o corpo do aviso para showNotification, com tag, destino e ícone', async () => {
    const shown = await runPush({
      title: 'Talita está esperando você 💬',
      body: 'Quer saber o valor de Lavagem de carro. Toque para responder.',
      url: '/?conversa=conv-1',
      tag: 'pend-1',
    });
    expect(shown).toEqual([
      {
        title: 'Talita está esperando você 💬',
        options: {
          body: 'Quer saber o valor de Lavagem de carro. Toque para responder.',
          tag: 'pend-1',
          data: { url: '/?conversa=conv-1' },
          icon: '/icon-192.png',
          badge: '/pulso-mark.svg',
          renotify: true,
        },
      },
    ]);
  });

  it('sem corpo no payload, mostra o aviso sem corpo', async () => {
    const shown = await runPush({ title: 'Talita está esperando você 💬', url: '/', tag: 'p-2' });
    expect(shown).toHaveLength(1);
    expect(shown[0]!.options.body).toBeUndefined();
    expect(shown[0]!.options.tag).toBe('p-2');
    expect(shown[0]!.options.data).toEqual({ url: '/' });
  });
});
