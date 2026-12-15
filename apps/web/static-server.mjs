import { Buffer } from 'node:buffer';
import process from 'node:process';
import console from 'node:console';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

// No domínio novo o mesmo servidor estático serve três coisas: a landing em
// /, o painel em /painel/ e a privacidade em /privacidade/; www.* só recebe
// redirect 301 para o domínio sem www. Da pasta landing/ só saem arquivos
// web públicos (ver LANDING_WEB_EXTENSIONS). Nos hosts antigos (e em
// localhost) o comportamento é o de sempre: o painel na raiz, com a
// privacidade em /privacidade/. Ver docs/engineering/dominio-pulsozap.md.
const NEW_DOMAIN_HOSTS = new Set(['pulsozap.online', 'www.pulsozap.online']);
const WWW_HOST = 'www.pulsozap.online';
const NEW_DOMAIN_ORIGIN = 'https://pulsozap.online';
const PANEL_PREFIX = '/painel';

// Só arquivos web públicos da pasta landing/ são servidos no domínio novo:
// README.md e qualquer arquivo não-web da pasta respondem 404, nunca o
// conteúdo. O painel (dist) não usa esta lista, para o host antigo ficar
// exatamente como era.
const LANDING_WEB_EXTENSIONS = new Set([
  '.html',
  '.css',
  '.js',
  '.json',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.txt',
  '.webmanifest',
]);

async function existingDirectory(path) {
  try {
    const directory = await realpath(path);
    return (await stat(directory)).isDirectory() ? directory : null;
  } catch {
    return null;
  }
}

export async function createStaticPanelServer({ root, apiOrigin, landingRoot }) {
  const directory = await realpath(root);
  const landing =
    landingRoot === undefined
      ? await existingDirectory(resolve(dirname(fileURLToPath(import.meta.url)), '../../landing'))
      : landingRoot === null
        ? null
        : await existingDirectory(landingRoot);
  const allowedIn = (base) => (file) => file.startsWith(base + sep);
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=31536000',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    'Content-Security-Policy': [
      "default-src 'self'",
      // Turnstile do cadastro e do login: script e iframe vêm da Cloudflare.
      "script-src 'self' https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "font-src 'self'",
      "media-src 'self' blob:",
      "connect-src 'self'" + (apiOrigin ? ' ' + new URL(apiOrigin).origin : ''),
      "frame-src 'self' blob: https://challenges.cloudflare.com",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  };

  // Resolve um caminho efetivo dentro de um diretório. Devolve o arquivo
  // real, um sinal de pasta sem barra final, ou null quando não existe.
  async function resolveIn(base, effectivePath) {
    const allowed = allowedIn(base);
    let candidate = resolve(base, '.' + effectivePath);
    if (!allowed(candidate) && candidate !== base) return 'forbidden';
    if (effectivePath.endsWith('/')) candidate = resolve(candidate, 'index.html');
    let actual;
    try {
      actual = await realpath(candidate);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      return null;
    }
    if (!allowed(actual) && actual !== base) return 'forbidden';
    const info = await stat(actual);
    if (info.isDirectory()) return 'directory';
    if (!info.isFile()) return null;
    return { actual, info };
  }

  return createServer(async (request, response) => {
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    const finish = (status, text) => {
      response.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? '' : text);
    };
    if (!['GET', 'HEAD'].includes(request.method ?? '')) {
      response.setHeader('Allow', 'GET, HEAD');
      finish(405, 'Method not allowed');
      return;
    }
    try {
      let url;
      try {
        url = new URL(request.url ?? '/', 'http://localhost');
      } catch {
        finish(400, 'Invalid request');
        return;
      }
      // www é só redirect permanente para o domínio sem www, com o mesmo
      // caminho e a mesma query: o túnel manda todo o www para cá (4173) e
      // o site nunca é servido em www.pulsozap.online.
      if ((request.headers.host ?? '').split(':')[0]?.toLowerCase() === WWW_HOST) {
        response.writeHead(301, {
          Location: NEW_DOMAIN_ORIGIN + url.pathname + url.search,
          'Cache-Control': 'no-store',
        });
        response.end();
        return;
      }
      let path;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        finish(400, 'Invalid request');
        return;
      }
      if (
        path.includes('\0') ||
        path.includes('\\') ||
        path.split('/').some((part) => part.startsWith('.'))
      ) {
        finish(403, 'Forbidden');
        return;
      }
      const host = (request.headers.host ?? '').split(':')[0]?.toLowerCase() ?? '';
      const onNewDomain = NEW_DOMAIN_HOSTS.has(host);
      if (onNewDomain && (path === '/admin' || path.startsWith('/admin/'))) {
        // A administração da plataforma é o próprio painel para a sessão
        // PLATFORM (ver app.tsx): /admin só aponta a porta de entrada.
        response.writeHead(302, {
          Location: PANEL_PREFIX + '/' + url.search,
          'Cache-Control': 'no-store',
        });
        response.end();
        return;
      }
      if (onNewDomain && path === PANEL_PREFIX) {
        response.writeHead(308, {
          Location: PANEL_PREFIX + '/' + url.search,
          'Cache-Control': 'no-store',
        });
        response.end();
        return;
      }
      // Candidatos em ordem: cada um tenta servir o caminho efetivo no seu
      // diretório. No domínio novo, /painel/* tira o prefixo e vai ao painel;
      // a raiz e os arquivos da landing têm prioridade; o que faltar cai para
      // o painel (assets com hash e rotas absolutas antigas do SPA).
      const candidates = [];
      if (onNewDomain && path.startsWith(PANEL_PREFIX + '/')) {
        candidates.push({
          base: directory,
          effectivePath: path.slice(PANEL_PREFIX.length),
          spa: true,
        });
      } else if (onNewDomain && (path === '/' || path === '/index.html')) {
        if (landing)
          candidates.push({ base: landing, effectivePath: path, spa: false, publicWebOnly: true });
        candidates.push({ base: directory, effectivePath: path, spa: true });
      } else if (onNewDomain) {
        if (landing)
          candidates.push({ base: landing, effectivePath: path, spa: false, publicWebOnly: true });
        candidates.push({ base: directory, effectivePath: path, spa: true });
      } else {
        candidates.push({ base: directory, effectivePath: path, spa: true });
      }
      let served = null;
      for (const candidate of candidates) {
        const resolved = await resolveIn(candidate.base, candidate.effectivePath);
        if (resolved === 'forbidden') {
          finish(403, 'Forbidden');
          return;
        }
        if (resolved === 'directory') {
          // Rota de pasta sem barra final, como /privacidade: manda para
          // /privacidade/ preservando o caminho pedido (com /painel junto).
          response.writeHead(308, {
            // Usa o caminho ainda codificado e uma barra só no início: "/%2Fx" ou "//x"
            // nunca viram um Location "//x", que o navegador leria como outro domínio.
            Location: '/' + url.pathname.replace(/^\/+/, '') + '/' + url.search,
            'Cache-Control': 'no-store',
          });
          response.end();
          return;
        }
        if (resolved) {
          if (
            candidate.publicWebOnly &&
            !LANDING_WEB_EXTENSIONS.has(extname(resolved.actual).toLowerCase())
          ) {
            continue;
          }
          served = { ...resolved, effectivePath: candidate.effectivePath };
          break;
        }
      }
      if (!served) {
        const spa = candidates.find((candidate) => candidate.spa);
        const effectivePath = spa?.effectivePath ?? path;
        if (
          spa &&
          !extname(effectivePath) &&
          !effectivePath.startsWith('/assets/') &&
          !effectivePath.startsWith('/api/')
        ) {
          const fallback = await resolveIn(spa.base, '/index.html');
          if (fallback && fallback !== 'forbidden' && fallback !== 'directory') {
            served = { ...fallback, effectivePath };
          }
        }
      }
      if (!served) {
        finish(404, 'Not found');
        return;
      }
      const { actual, info, effectivePath } = served;
      const immutable = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(effectivePath);
      // O <link rel="manifest"> do painel é absoluto (/manifest.webmanifest)
      // e o arquivo é servido da raiz do dist nos dois formatos. No domínio
      // novo o painel mora em /painel/, então um PWA instalado precisa abrir
      // /painel/ — não a landing. No host antigo o arquivo vai como está.
      let manifestBody = null;
      if (onNewDomain && extname(actual).toLowerCase() === '.webmanifest') {
        try {
          const manifest = JSON.parse(await readFile(actual, 'utf8'));
          manifest.start_url = PANEL_PREFIX + '/';
          manifest.scope = PANEL_PREFIX + '/';
          manifestBody = JSON.stringify(manifest, null, 2) + '\n';
        } catch {
          manifestBody = null;
        }
      }
      response.writeHead(200, {
        'Content-Type': mime[extname(actual).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': String(manifestBody ? Buffer.byteLength(manifestBody) : info.size),
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      if (request.method === 'HEAD') response.end();
      else if (manifestBody !== null) response.end(manifestBody);
      else {
        const stream = createReadStream(actual);
        stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy());
        stream.pipe(response);
      }
    } catch {
      if (!response.headersSent) finish(500, 'Unable to serve panel');
      else response.destroy();
    }
  });
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const root = process.env.PANEL_DIST ?? fileURLToPath(new URL('./dist/', import.meta.url));
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid panel port');
  const server = await createStaticPanelServer({
    root,
    apiOrigin: process.env.VITE_API_BASE_URL,
    landingRoot: process.env.LANDING_DIST ?? undefined,
  });
  server.listen(port, '127.0.0.1', () => console.log('Pulso static panel ready on loopback'));
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      server.close();
      server.closeIdleConnections();
    });
  }
}
