import { promises as dns } from 'node:dns';
import { BlockList, isIP } from 'node:net';

export type ResolvedAddress = { address: string; family: number };

/**
 * Falhas de leitura do site com uma mensagem segura para o proprietário.
 * `code` é estável para testes; `message` já está em português.
 */
export class SiteRejectedError extends Error {
  readonly code: SiteReaderErrorCode;
  constructor(code: SiteReaderErrorCode, message: string) {
    super(message);
    this.name = 'SiteRejectedError';
    this.code = code;
  }
}

export type SiteReaderErrorCode =
  | 'invalid_url'
  | 'credentials_not_allowed'
  | 'scheme_not_allowed'
  | 'port_not_allowed'
  | 'private_address'
  | 'no_address'
  | 'too_many_redirects'
  | 'robots_disallowed'
  | 'not_html'
  | 'too_large'
  | 'timeout'
  | 'unreachable';

export const siteReaderMessages: Record<SiteReaderErrorCode, string> = {
  invalid_url: 'Informe um endereço de site válido, como https://suaempresa.com.br.',
  credentials_not_allowed: 'Não inclua usuário ou senha no endereço do site.',
  scheme_not_allowed: 'Só é possível ler endereços públicos http ou https.',
  port_not_allowed: 'Use um endereço público na porta padrão (80 ou 443).',
  private_address:
    'Esse endereço não é público. Informe o site da empresa na internet, sem endereços internos.',
  no_address: 'Não encontramos esse site. Confira o endereço e tente novamente.',
  too_many_redirects: 'O site redireciona vezes demais. Informe o endereço final.',
  robots_disallowed: 'O site não autoriza a leitura automática das páginas.',
  not_html: 'O endereço não devolve uma página do site.',
  too_large: 'O site é grande demais para ler com segurança.',
  timeout: 'O site demorou demais para responder. Tente novamente.',
  unreachable: 'Não conseguimos abrir o site. Confira o endereço ou tente outro site.',
};

const blockedV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "esta rede" e endereço não especificado
  ['10.0.0.0', 8], // privado
  ['100.64.0.0', 10], // CGNAT (inclui 100.100.100.200 de metadados)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, inclui 169.254.169.254 e 169.254.170.2
  ['172.16.0.0', 12], // privado
  ['192.0.0.0', 24], // reservado, inclui 192.0.0.192
  ['192.0.2.0', 24], // documentação
  ['192.168.0.0', 16], // privado
  ['198.18.0.0', 15], // benchmark
  ['198.51.100.0', 24], // documentação
  ['203.0.113.0', 24], // documentação
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reservado
  ['168.63.129.16', 32], // wire server da Azure
] as const) {
  blockedV4.addSubnet(network, prefix, 'ipv4');
}
const blockedV6 = new BlockList();
for (const [network, prefix] of [
  ['::', 128], // não especificado
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // NAT64 local
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentação
  ['2002::', 16], // 6to4
  ['fc00::', 7], // único local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blockedV6.addSubnet(network, prefix, 'ipv6');
}

function expandIpv6(address: string) {
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail === undefined ? [] : tail ? tail.split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  return [...left, ...Array<string>(missing).fill('0'), ...right].map((part) =>
    part.padStart(4, '0').toLowerCase(),
  );
}

/** Converte IPv4 mapeado em IPv6 (`::ffff:127.0.0.1` e `::ffff:7f00:1`) para IPv4. */
export function normalizeAddress(address: string): ResolvedAddress | null {
  const value = address
    .trim()
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  const version = isIP(value);
  if (version === 4) return { address: value, family: 4 };
  if (version !== 6) return null;
  const mapped = /^::ffff:(.+)$/.exec(value);
  if (mapped) {
    const dotted = mapped[1]!;
    if (isIP(dotted) === 4) return { address: dotted, family: 4 };
    const parts = expandIpv6(value);
    if (parts) {
      const octets = [parts[6]!, parts[7]!].flatMap((part) => {
        const number = Number.parseInt(part, 16);
        return [String(number >> 8), String(number & 0xff)];
      });
      return { address: octets.join('.'), family: 4 };
    }
  }
  return { address: value, family: 6 };
}

export function isPublicAddress(address: string) {
  const normalized = normalizeAddress(address);
  if (!normalized) return false;
  return !(normalized.family === 4
    ? blockedV4.check(normalized.address, 'ipv4')
    : blockedV6.check(normalized.address, 'ipv6'));
}

export type SiteUrlOptions = {
  /** Somente testes: libera loopback/rede privada e portas efêmeras. */
  allowPrivateNetwork?: boolean | undefined;
};

/**
 * Valida o endereço digitado pelo dono. Sem esquema, assume https.
 * Credenciais, esquemas diferentes de http(s) e portas fora do padrão são recusados.
 */
export function validateSiteUrl(raw: string, options: SiteUrlOptions = {}) {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500)
    throw new SiteRejectedError('invalid_url', siteReaderMessages.invalid_url);
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new SiteRejectedError('invalid_url', siteReaderMessages.invalid_url);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new SiteRejectedError('scheme_not_allowed', siteReaderMessages.scheme_not_allowed);
  if (url.username || url.password)
    throw new SiteRejectedError(
      'credentials_not_allowed',
      siteReaderMessages.credentials_not_allowed,
    );
  if (!url.hostname || url.hostname.includes('%'))
    throw new SiteRejectedError('invalid_url', siteReaderMessages.invalid_url);
  url.hostname = url.hostname.replace(/\.$/, '').toLowerCase();
  if (!options.allowPrivateNetwork) {
    const expectedPort = url.protocol === 'https:' ? '' : '';
    const defaultPort = url.protocol === 'https:' ? '443' : '80';
    if (url.port && url.port !== defaultPort && url.port !== expectedPort)
      throw new SiteRejectedError('port_not_allowed', siteReaderMessages.port_not_allowed);
  }
  url.hash = '';
  return url;
}

export async function resolveSiteAddresses(
  hostname: string,
  options: SiteUrlOptions & { resolve?: (host: string) => Promise<ResolvedAddress[]> } = {},
) {
  const literal = normalizeAddress(hostname);
  const addresses = literal
    ? [literal]
    : await (options.resolve ?? defaultResolve)(hostname).catch(() => [] as ResolvedAddress[]);
  if (!addresses.length) throw new SiteRejectedError('no_address', siteReaderMessages.no_address);
  if (!options.allowPrivateNetwork) {
    for (const address of addresses) {
      if (!isPublicAddress(address.address))
        throw new SiteRejectedError('private_address', siteReaderMessages.private_address);
    }
  }
  return addresses;
}

export async function defaultResolve(hostname: string): Promise<ResolvedAddress[]> {
  const result = await dns.lookup(hostname, { all: true, verbatim: true });
  return result.map(({ address, family }) => ({ address, family }));
}
