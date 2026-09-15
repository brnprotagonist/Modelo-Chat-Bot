import { afterEach, describe, expect, it, vi } from 'vitest';

const workerUrl = new URL('../../web/public/_worker.js', import.meta.url).href;

async function loadWorker() {
  return (await import(workerUrl)) as {
    default: {
      fetch(
        request: Request,
        env: { ASSETS: { fetch(request: Request): Promise<Response> } },
      ): Promise<Response>;
    };
  };
}

describe('Pulso panel same-origin API proxy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('forwards /api requests to Railway and preserves auth cookies both ways', async () => {
    const upstream = vi.fn(async (request: Request) => {
      expect(request.url).toBe('https://pulsoapi-production-846f.up.railway.app/api/me');
      expect(request.headers.get('cookie')).toContain('__Secure-neon-auth.session_token=abc');
      expect(request.headers.get('origin')).toBe('https://pulsoadm.pages.dev');
      return new Response('{"error":"unauthenticated"}', {
        status: 401,
        headers: {
          'content-type': 'application/json',
          'set-cookie':
            '__Secure-neon-auth.local.session_data=xyz; Path=/; HttpOnly; Secure; SameSite=None',
        },
      });
    });
    vi.stubGlobal('fetch', upstream);
    const { default: worker } = await loadWorker();

    const response = await worker.fetch(
      new Request('https://pulsoadm.pages.dev/api/me', {
        headers: {
          cookie: '__Secure-neon-auth.session_token=abc',
          origin: 'https://pulsoadm.pages.dev',
        },
      }),
      { ASSETS: { fetch: vi.fn() } },
    );

    expect(upstream).toHaveBeenCalledOnce();
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toContain(
      '__Secure-neon-auth.local.session_data=xyz',
    );
  });

  it('serves non-API requests from Pages assets', async () => {
    const assets = { fetch: vi.fn(async () => new Response('panel')) };
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const { default: worker } = await loadWorker();

    const response = await worker.fetch(new Request('https://pulsoadm.pages.dev/'), {
      ASSETS: assets,
    });

    expect(await response.text()).toBe('panel');
    expect(assets.fetch).toHaveBeenCalledOnce();
    expect(upstream).not.toHaveBeenCalled();
  });
});
