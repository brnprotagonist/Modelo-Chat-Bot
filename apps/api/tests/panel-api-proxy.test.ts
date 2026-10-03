import { afterEach, describe, expect, it, vi } from 'vitest';

const workerUrl = new URL('../../web/public/_worker.js', import.meta.url).href;

async function loadWorker() {
  return (await import(workerUrl)) as {
    default: {
      fetch(
        request: Request,
        env: {
          ASSETS: { fetch(request: Request): Promise<Response> };
          PULSO_API_ORIGIN?: string;
        },
      ): Promise<Response>;
    };
  };
}

describe('Pulso panel same-origin API proxy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('forwards /api requests to the current OCI endpoint and preserves auth cookies both ways', async () => {
    const upstream = vi.fn(async (request: Request) => {
      expect(request.url).toBe('https://pulso-api.dashblock.fun/api/me');
      expect(request.headers.get('cookie')).toContain('__Secure-neon-auth.session_token=abc');
      expect(request.headers.get('origin')).toBe('https://pulsoadm.pages.dev');
      expect(request.cache).toBe('no-store');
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
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('uses the configured API origin override when present', async () => {
    const upstream = vi.fn(async (request: Request) => {
      expect(request.url).toBe('https://temporary-backend.example/api/me');
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', upstream);
    const { default: worker } = await loadWorker();

    const response = await worker.fetch(new Request('https://pulsoadm.pages.dev/api/me'), {
      ASSETS: { fetch: vi.fn() },
      PULSO_API_ORIGIN: 'https://temporary-backend.example',
    });

    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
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
  it('keeps operational API reads uncached in the browser client', async () => {
    const source = await (
      await import('node:fs/promises')
    ).readFile(new URL('../../web/src/api.ts', import.meta.url), 'utf8');
    expect(source).toContain("cache: init.cache ?? 'no-store'");
  });
});
