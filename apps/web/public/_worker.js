/* global URL, fetch, Request, Response, Headers */
const defaultApiOrigin = 'https://pulsoapi-production-846f.up.railway.app';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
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
