import process from 'node:process';
import console from 'node:console';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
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
};
export async function createStaticPanelServer({ root, apiOrigin }) {
  const directory = await realpath(root);
  const allowed = (file) => file.startsWith(directory + sep);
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
      let candidate = resolve(directory, '.' + path);
      if (!allowed(candidate) && candidate !== directory) {
        finish(403, 'Forbidden');
        return;
      }
      if (path.endsWith('/')) candidate = resolve(candidate, 'index.html');
      let actual;
      try {
        actual = await realpath(candidate);
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        if (extname(path) || path.startsWith('/assets/') || path.startsWith('/api/')) {
          finish(404, 'Not found');
          return;
        }
        actual = await realpath(resolve(directory, 'index.html'));
      }
      if (!allowed(actual)) {
        finish(403, 'Forbidden');
        return;
      }
      const info = await stat(actual);
      if (info.isDirectory()) {
        // Rota de pasta sem barra final, como /privacidade: manda para /privacidade/.
        response.writeHead(308, {
          // Usa o caminho ainda codificado e uma barra só no início: "/%2Fx" ou "//x"
          // nunca viram um Location "//x", que o navegador leria como outro domínio.
          Location: '/' + url.pathname.replace(/^\/+/, '') + '/' + url.search,
          'Cache-Control': 'no-store',
        });
        response.end();
        return;
      }
      if (!info.isFile()) {
        finish(404, 'Not found');
        return;
      }
      const immutable = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(path);
      response.writeHead(200, {
        'Content-Type': mime[extname(actual)] ?? 'application/octet-stream',
        'Content-Length': String(info.size),
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      if (request.method === 'HEAD') response.end();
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
  const server = await createStaticPanelServer({ root, apiOrigin: process.env.VITE_API_BASE_URL });
  server.listen(port, '127.0.0.1', () => console.log('Pulso static panel ready on loopback'));
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      server.close();
      server.closeIdleConnections();
    });
  }
}
