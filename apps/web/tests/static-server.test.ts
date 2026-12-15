import { request } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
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
  await writeFile(
    join(root, 'manifest.webmanifest'),
    JSON.stringify({ name: 'Pulso', start_url: '/', scope: '/' }),
  );
  await writeFile(join(root, 'assets/app-AbCd1234.js'), 'console.log("panel");');
  await writeFile(join(root, '.env'), 'PRIVATE_ENV_SECRET');
  await writeFile(join(temp, 'outside/secret.txt'), 'OUTSIDE_SECRET');
  await symlink(join(temp, 'outside'), join(root, 'leak'), 'junction');
  const landing = join(temp, 'landing');
  await mkdir(join(landing, 'assets'), { recursive: true });
  await writeFile(
    join(landing, 'index.html'),
    '<!doctype html><html><head><title>Landing Pulso</title><style>.x{opacity:0}</style></head>' +
      '<body><p style="transition-delay:80ms">oi</p><script src="site.js" defer></script></body></html>',
  );
  await writeFile(join(landing, 'site.js'), 'console.log("landing");');
  await writeFile(join(landing, 'README.md'), 'LANDING_README_SECRET');
  await writeFile(join(landing, 'pulso.css'), '/* landing */');
  await writeFile(join(landing, 'assets/pulso-share-whatsapp-20260916.jpg'), 'fake-jpeg');
  await mkdir(join(root, 'privacidade'), { recursive: true });
  await writeFile(
    join(root, 'privacidade', 'index.html'),
    '<!doctype html><title>Privacidade</title>',
  );
  server = await createStaticPanelServer({ root, landingRoot: landing });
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

function getWithHost(path: string, host: string) {
  const url = new URL(base);
  return new Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>((resolvePromise, reject) => {
    const req = request(
      { hostname: url.hostname, port: url.port, path, method: 'GET', headers: { host } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolvePromise({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('domínio novo pulsozap.online por caminho, hosts antigos intactos', () => {
  const NEW = 'pulsozap.online';
  const OLD = 'pulsoadm.dashblock.fun';

  it('serve a landing em / no domínio novo e o painel em / no host antigo', async () => {
    const landing = await getWithHost('/', NEW);
    expect(landing.status).toBe(200);
    expect(landing.body).toContain('<title>Landing Pulso</title>');
    const panelCss = await getWithHost('/pulso.css', NEW);
    expect(panelCss.body).toContain('/* landing */');
    const oldRoot = await getWithHost('/', OLD);
    expect(oldRoot.status).toBe(200);
    expect(oldRoot.body).toContain('<title>Pulso</title>');
    expect(oldRoot.body).not.toContain('Landing Pulso');
  });

  it('serve o painel em /painel/ com fallback SPA e assets com hash', async () => {
    const home = await getWithHost('/painel/', NEW);
    expect(home.status).toBe(200);
    expect(home.body).toContain('<title>Pulso</title>');
    const deep = await getWithHost('/painel/ligar-ia', NEW);
    expect(deep.status).toBe(200);
    expect(deep.body).toContain('<title>Pulso</title>');
    const asset = await getWithHost('/painel/assets/app-AbCd1234.js', NEW);
    expect(asset.status).toBe(200);
    expect(asset.body).toContain('console.log("panel");');
    expect(asset.headers['cache-control']).toContain('immutable');
    const bare = await getWithHost('/painel', NEW);
    expect(bare.status).toBe(308);
    expect(bare.headers.location).toBe('/painel/');
  });

  it('resolve assets do painel pedidos pela raiz do domínio novo', async () => {
    const asset = await getWithHost('/assets/app-AbCd1234.js', NEW);
    expect(asset.status).toBe(200);
    expect(asset.body).toContain('console.log("panel");');
    const share = await getWithHost('/assets/pulso-share-whatsapp-20260916.jpg', NEW);
    expect(share.status).toBe(200);
    expect(share.body).toBe('fake-jpeg');
    const rootRoute = await getWithHost('/ligar-ia', NEW);
    expect(rootRoute.status).toBe(200);
    expect(rootRoute.body).toContain('<title>Pulso</title>');
  });

  it('expõe a privacidade em /privacidade/ dos dois lados', async () => {
    for (const host of [NEW, OLD]) {
      const page = await getWithHost('/privacidade/', host);
      expect(page.status).toBe(200);
      expect(page.body).toContain('<title>Privacidade</title>');
    }
    const redirect = await getWithHost('/privacidade', NEW);
    expect(redirect.status).toBe(308);
    expect(redirect.headers.location).toBe('/privacidade/');
  });

  it('aponta /admin para o painel no domínio novo', async () => {
    const admin = await getWithHost('/admin', NEW);
    expect(admin.status).toBe(302);
    expect(admin.headers.location).toBe('/painel/');
  });

  it('não serve HTML do painel para /api/ no servidor estático', async () => {
    const api = await getWithHost('/api/me', NEW);
    expect(api.status).toBe(404);
    expect(api.body).not.toContain('<title>Pulso</title>');
  });

  it('a CSP da landing permite o script externo e os estilos inline, sem script inline', async () => {
    const landing = await getWithHost('/', NEW);
    expect(landing.status).toBe(200);
    const scriptTags = landing.body.match(/<script\b[^>]*>/gi) ?? [];
    expect(scriptTags.length).toBeGreaterThan(0);
    for (const tag of scriptTags) expect(tag).toMatch(/\bsrc=/i);
    const csp = String(landing.headers['content-security-policy'] ?? '');
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    const script = await getWithHost('/site.js', NEW);
    expect(script.status).toBe(200);
    expect(script.body).toContain('console.log("landing");');
  });

  it('a landing real não tem script inline e carrega site.js', async () => {
    const root = new URL('../../../', import.meta.url);
    const html = await readFile(new URL('landing/index.html', root), 'utf8');
    const scriptTags = html.match(/<script\b[^>]*>/gi) ?? [];
    expect(scriptTags.length).toBeGreaterThan(0);
    for (const tag of scriptTags) expect(tag).toMatch(/\bsrc="site\.js"/i);
    expect(await readFile(new URL('landing/site.js', root), 'utf8')).toContain('(function ()');
  });

  it('www.pulsozap.online redireciona 301 para o domínio sem www, com caminho e query', async () => {
    const deep = await getWithHost('/painel/ligar-ia?x=1&y=2', 'www.pulsozap.online');
    expect(deep.status).toBe(301);
    expect(deep.headers.location).toBe('https://pulsozap.online/painel/ligar-ia?x=1&y=2');
    const api = await getWithHost('/api/me', 'www.pulsozap.online');
    expect(api.status).toBe(301);
    expect(api.headers.location).toBe('https://pulsozap.online/api/me');
    const home = await getWithHost('/', 'www.pulsozap.online');
    expect(home.status).toBe(301);
    expect(home.headers.location).toBe('https://pulsozap.online/');
  });

  it('não serve arquivos não-web da pasta landing no domínio novo', async () => {
    const readme = await getWithHost('/README.md', NEW);
    expect(readme.status).toBe(404);
    expect(readme.body).not.toContain('LANDING_README_SECRET');
  });

  it('manifesto do PWA abre o painel no domínio novo e a raiz no antigo', async () => {
    for (const path of ['/manifest.webmanifest', '/painel/manifest.webmanifest']) {
      const manifest = await getWithHost(path, NEW);
      expect(manifest.status, path).toBe(200);
      expect(String(manifest.headers['content-type'])).toContain('application/manifest+json');
      const parsed = JSON.parse(manifest.body) as { start_url?: string; scope?: string };
      expect(parsed.start_url).toBe('/painel/');
      expect(parsed.scope).toBe('/painel/');
    }
    const old = await getWithHost('/manifest.webmanifest', OLD);
    expect(old.status).toBe(200);
    const parsedOld = JSON.parse(old.body) as { start_url?: string; scope?: string };
    expect(parsedOld.start_url).toBe('/');
    expect(parsedOld.scope).toBe('/');
  });

  it('mantém o comportamento antigo no host antigo', async () => {
    const cadastro = await getWithHost('/cadastro', OLD);
    expect(cadastro.status).toBe(200);
    expect(cadastro.body).toContain('<title>Pulso</title>');
    const missing = await getWithHost('/assets/missing.js', OLD);
    expect(missing.status).toBe(404);
    const root = await getWithHost('/', '127.0.0.1');
    expect(root.body).toContain('<title>Pulso</title>');
  });
});
