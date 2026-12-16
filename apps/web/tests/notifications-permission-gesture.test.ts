import { afterEach, describe, expect, it, vi } from 'vitest';

const order: string[] = [];

vi.mock('../src/api.js', () => ({
  apiFetch: vi.fn(async () => {
    order.push('fetch');
    return new Response(JSON.stringify({ enabled: false, publicKey: null }), { status: 200 });
  }),
}));

describe('ativar notificações', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    order.length = 0;
  });

  it('pede a permissão no toque, antes de qualquer chamada de rede', async () => {
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
      serviceWorker: {},
    });
    vi.stubGlobal('window', {
      PushManager: function PushManager() {},
      Notification: {},
      matchMedia: () => ({ matches: false }),
    });
    vi.stubGlobal('Notification', {
      permission: 'default',
      requestPermission: vi.fn(async () => {
        order.push('permission');
        return 'granted';
      }),
    });

    const { enablePushNotifications } = await import('../src/notifications-client');
    const result = await enablePushNotifications();

    expect(order).toEqual(['permission', 'fetch']);
    expect(result).toEqual({ status: 'server_disabled' });
  });
});
