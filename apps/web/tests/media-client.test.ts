import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchProtectedMedia, setSupportTenantId } from '../src/api.js';

function installWindowStorage() {
  const values = new Map<string, string>();
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
    dispatchEvent: vi.fn(),
  });
}

describe('panel protected media client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('loads media through apiFetch so platform support tenant context is preserved', async () => {
    installWindowStorage();
    setSupportTenantId('22222222-2222-4222-8222-222222222222');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('x-pulso-support-tenant')).toBe('22222222-2222-4222-8222-222222222222');
      expect(init?.credentials).toBe('include');
      return new Response(new Blob(['photo-bytes'], { type: 'image/jpeg' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const blob = await fetchProtectedMedia(
      '/api/conversations/c4000000-0000-4000-8000-000000000001/media/m4000000-0000-4000-8000-000000000001',
    );

    expect(blob.type).toBe('image/jpeg');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
