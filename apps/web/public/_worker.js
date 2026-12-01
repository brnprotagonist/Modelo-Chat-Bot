/* global URL, fetch, Request, Response, Headers */
const defaultApiOrigin = 'https://pulsoapi-production-846f.up.railway.app';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // O app instalado exige os dois arquivos com tipo e escopo certos; o
    // proxy precisa repassar o content-type do asset, não inventar.
    if (url.pathname === '/manifest.webmanifest' || url.pathname === '/sw.js') {
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      if (url.pathname === '/manifest.webmanifest') {
        headers.set('content-type', 'application/manifest+json');
      } else {
        headers.set('content-type', 'text/javascript; charset=utf-8');
        headers.set('service-worker-allowed', '/');
        headers.set('cache-control', 'no-cache');
      }
      return new Response(asset.body, {
        status: asset.status,
        statusText: asset.statusText,
        headers,
      });
    }
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const apiOrigin = env.PULSO_API_ORIGIN ?? defaultApiOrigin;
    const target = new URL(`${url.pathname}${url.search}`, apiOrigin);
    const response = await fetch(
      new Request(target, {
        method: request.method,
        headers: request.headers,
        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        redirect: 'manual',
        cache: 'no-store',
      }),
    );
    const headers = new Headers(response.headers);
    headers.set('cache-control', 'no-store');

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
