import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaticPanelServer } from '../static-server.mjs';

let temp: string;
let base: string;
let server: Awaited<ReturnType<typeof createStaticPanelServer>>;
beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'pulso-panel-test-'));
  expect(dirname(resolve(temp))).toBe(resolve(tmpdir()));
  const root = join(temp, 'dist');
  await mkdir(join(root, 'assets'), { recursive: true });
  await mkdir(join(temp, 'outside'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>Pulso</title>');
  await writeFile(join(root, 'assets/app-AbCd1234.js'), 'console.log("panel");');
  await writeFile(join(root, '.env'), 'PRIVATE_ENV_SECRET');
  await writeFile(join(temp, 'outside/secret.txt'), 'OUTSIDE_SECRET');
  await symlink(join(temp, 'outside'), join(root, 'leak'), 'junction');
  server = await createStaticPanelServer({ root });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No TCP listener');
  base = 'http://127.0.0.1:' + address.port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  expect(dirname(resolve(temp))).toBe(resolve(tmpdir()));
  await rm(temp, { recursive: true, force: true });
});
describe('production static panel server', () => {
  it('serves HTML with the existing security and microphone policy', async () => {
    const r = await fetch(base + '/');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<title>Pulso</title>');
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('permissions-policy')).toContain('microphone=(self)');
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(r.headers.get('cache-control')).toContain('no-cache');
  });

  it('permite o script e o iframe do Turnstile no cadastro e no login', async () => {
    const csp = (await fetch(base + '/cadastro')).headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(csp).toContain("frame-src 'self' blob: https://challenges.cloudflare.com");
  });
  it('supports HEAD without returning a response body', async () => {
    const get = await fetch(base + '/');
    const head = await fetch(base + '/', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(await get.text())));
    expect(await head.text()).toBe('');
  });
  it('uses SPA fallback for navigation while missing assets stay missing', async () => {
    const route = await fetch(base + '/clientes/selecionado', { headers: { accept: 'text/html' } });
    expect(route.status).toBe(200);
    expect(await route.text()).toContain('<title>Pulso</title>');
    const asset = await fetch(base + '/assets/missing.js');
    expect(asset.status).toBe(404);
    expect(await asset.text()).not.toContain('<title>Pulso</title>');
  });
  it('redireciona uma pasta sem barra final, como /privacidade', async () => {
    await mkdir(join(temp, 'dist', 'privacidade'), { recursive: true });
    await writeFile(
      join(temp, 'dist', 'privacidade', 'index.html'),
      '<!doctype html><title>Privacidade</title>',
    );
    const redirect = await fetch(base + '/privacidade', { redirect: 'manual' });
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe('/privacidade/');
    // Um caminho com barra codificada ou dupla não pode virar redirecionamento para outro host.
    for (const sneaky of ['/%2Fprivacidade', '//privacidade']) {
      const response = await fetch(base + sneaky, { redirect: 'manual' });
      const location = response.headers.get('location');
      if (location) expect(location.startsWith('//')).toBe(false);
      if (location) expect(location.startsWith('/')).toBe(true);
    }
    const page = await fetch(base + '/privacidade/');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>Privacidade</title>');
  });
  it('serves hashed assets with the correct MIME and immutable cache', async () => {
    const r = await fetch(base + '/assets/app-AbCd1234.js');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('javascript');
    expect(r.headers.get('cache-control')).toContain('immutable');
    expect(await r.text()).toBe('console.log("panel");');
  });
  it('rejects non-read methods', async () => {
    const r = await fetch(base + '/', { method: 'POST', body: 'ignored' });
    expect(r.status).toBe(405);
    expect(r.headers.get('allow')).toBe('GET, HEAD');
  });
  it('does not expose dotfiles or encoded traversal', async () => {
    for (const path of ['/.env', '/%2e%2e%2foutside/secret.txt']) {
      const r = await fetch(base + path);
      expect([403, 404]).toContain(r.status);
      expect(await r.text()).not.toMatch(/PRIVATE_ENV_SECRET|OUTSIDE_SECRET/);
    }
  });
  it('does not follow a directory link outside the dist root', async () => {
    const r = await fetch(base + '/leak/secret.txt');
    expect([403, 404]).toContain(r.status);
    expect(await r.text()).not.toContain('OUTSIDE_SECRET');
  });
});
