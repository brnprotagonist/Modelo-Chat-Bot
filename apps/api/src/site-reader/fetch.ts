import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import {
  resolveSiteAddresses,
  SiteRejectedError,
  siteReaderMessages,
  validateSiteUrl,
  type ResolvedAddress,
  type SiteUrlOptions,
} from './guard.js';

export const MAX_REDIRECTS = 3;
export const MAX_PAGE_BYTES = 1024 * 1024;
export const PAGE_TIMEOUT_MS = 10_000;
export const SITE_USER_AGENT = 'PulsoSiteReader/1.0 (+https://pulso.com.br/site-reader)';

export type FetchedPage = {
  url: URL;
  status: number;
  contentType: string;
  location?: string;
  body: Buffer;
  truncated: boolean;
};

export type SiteRequest = (
  url: URL,
  address: ResolvedAddress,
  input: { signal: AbortSignal; maxBytes: number; timeoutMs: number; accept: string },
) => Promise<Omit<FetchedPage, 'url'>>;

export type SiteFetchDeps = {
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  request?: SiteRequest;
  timeoutMs?: number;
};

export type FetchPageOptions = SiteUrlOptions & {
  signal: AbortSignal;
  maxBytes?: number;
  accept?: string;
  timeoutMs?: number;
  /** Devolve qualquer status 3xx/4xx/5xx em vez de falhar (usado no robots.txt). */
  returnAnyStatus?: boolean;
  deps?: SiteFetchDeps;
};

function pinnedLookup(address: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options?.all) callback(null, [{ address: address.address, family: address.family }]);
    else callback(null, address.address, address.family);
  };
}

/**
 * Conexão HTTP presa ao IP já verificado. Assim o DNS não é consultado de novo
 * entre a checagem e o connect (DNS rebinding), e nenhum cookie é enviado.
 */
export const pinnedSiteRequest: SiteRequest = (url, address, input) =>
  new Promise((resolve, reject) => {
    const agent =
      url.protocol === 'https:'
        ? new https.Agent({ lookup: pinnedLookup(address), keepAlive: false })
        : new http.Agent({ lookup: pinnedLookup(address), keepAlive: false });
    const request = (url.protocol === 'https:' ? https : http).request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method: 'GET',
        agent,
        signal: input.signal,
        headers: {
          accept: input.accept,
          'accept-encoding': 'identity',
          'user-agent': SITE_USER_AGENT,
          connection: 'close',
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        const finish = (extra?: Error) => {
          if (extra) {
            response.destroy();
            reject(extra);
            return;
          }
          resolve({
            status: response.statusCode ?? 0,
            contentType: String(response.headers['content-type'] ?? ''),
            ...(response.headers.location ? { location: response.headers.location } : {}),
            body: Buffer.concat(chunks, size),
            truncated,
          });
        };
        response.on('data', (chunk: Buffer) => {
          if (truncated) return;
          const remaining = input.maxBytes - size;
          if (chunk.length >= remaining) {
            chunks.push(chunk.subarray(0, Math.max(0, remaining)));
            size += Math.max(0, remaining);
            truncated = true;
            finish();
            return;
          }
          chunks.push(chunk);
          size += chunk.length;
        });
        response.on('end', () => finish());
        response.on('error', (error) => finish(error));
        response.on('aborted', () => finish(new Error('aborted')));
      },
    );
    request.setTimeout(input.timeoutMs, () =>
      request.destroy(new SiteRejectedError('timeout', siteReaderMessages.timeout)),
    );
    request.on('error', (error) => {
      if (error instanceof SiteRejectedError) reject(error);
      else if (input.signal.aborted)
        reject(new SiteRejectedError('timeout', siteReaderMessages.timeout));
      else reject(new SiteRejectedError('unreachable', siteReaderMessages.unreachable));
    });
    request.end();
  });

function redirectTarget(location: string, current: URL) {
  try {
    return new URL(location, current);
  } catch {
    throw new SiteRejectedError('invalid_url', siteReaderMessages.invalid_url);
  }
}

/**
 * Busca uma página seguindo redirects manualmente. Cada salto é validado e
 * resolvido de novo antes de conectar, então um redirect para IP interno falha.
 */
export async function fetchSitePage(
  rawUrl: string,
  options: FetchPageOptions,
): Promise<FetchedPage> {
  const deps = options.deps ?? {};
  const request = deps.request ?? pinnedSiteRequest;
  const timeoutMs = options.timeoutMs ?? deps.timeoutMs ?? PAGE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_PAGE_BYTES;
  const accept = options.accept ?? 'text/html,application/xhtml+xml';
  let url = validateSiteUrl(rawUrl, options);
  for (let hop = 0; ; hop += 1) {
    const [address] = await resolveSiteAddresses(url.hostname, {
      allowPrivateNetwork: options.allowPrivateNetwork,
      ...(deps.resolve ? { resolve: deps.resolve } : {}),
    });
    const response = await request(url, address!, {
      signal: options.signal,
      maxBytes,
      timeoutMs,
      accept,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.location;
      if (!location) throw new SiteRejectedError('unreachable', siteReaderMessages.unreachable);
      if (hop >= MAX_REDIRECTS)
        throw new SiteRejectedError('too_many_redirects', siteReaderMessages.too_many_redirects);
      url = validateSiteUrl(redirectTarget(location, url).toString(), options);
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      if (options.returnAnyStatus)
        return {
          url,
          status: response.status,
          contentType: response.contentType,
          body: response.body,
          truncated: response.truncated,
        };
      throw new SiteRejectedError('unreachable', siteReaderMessages.unreachable);
    }
    return {
      url,
      status: response.status,
      contentType: response.contentType,
      body: response.body,
      truncated: response.truncated,
    };
  }
}
