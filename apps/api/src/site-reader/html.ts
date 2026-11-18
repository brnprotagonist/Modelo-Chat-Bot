const entities: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  aacute: 'á',
  atilde: 'ã',
  ccedil: 'ç',
  eacute: 'é',
  ecirc: 'ê',
  iacute: 'í',
  oacute: 'ó',
  otilde: 'õ',
  uacute: 'ú',
};

export function decodeHtmlEntities(value: string) {
  return value.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, name: string) => {
    if (name.startsWith('#')) {
      const code =
        name[1]?.toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return entities[name.toLowerCase()] ?? match;
  });
}

const ignoredBlocks =
  /<(script|style|noscript|template|svg|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

export function htmlTitle(html: string) {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1] ?? '';
  return decodeHtmlEntities(title).replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Texto visível aproximado: sem scripts, estilos, tags e comentários. */
export function htmlToText(html: string) {
  const withoutIgnored = html.replace(ignoredBlocks, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const withBreaks = withoutIgnored
    .replace(/<(?:br|hr)\b[^>]*>/gi, '\n')
    .replace(
      /<\/(?:p|div|section|article|header|footer|main|aside|nav|h[1-6]|li|tr|table|ul|ol|dl|dd|dt|blockquote|form)\s*>/gi,
      '\n',
    )
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withBreaks)
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const ignoredLinkTargets = /^(?:mailto|tel|javascript|data|ftp|file):/i;
const assetPath =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|pdf|zip|rar|7z|mp4|mov|avi|mp3|wav|css|js|mjs|json|xml|woff2?|ttf|eot)$/i;

/** Links internos na ordem em que aparecem, sem duplicar. */
export function extractInternalLinks(html: string, base: URL) {
  const links: URL[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const raw = decodeHtmlEntities((match[1] ?? match[2] ?? match[3] ?? '').trim());
    if (!raw || raw.startsWith('#') || ignoredLinkTargets.test(raw)) continue;
    let url: URL;
    try {
      url = new URL(raw, base);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    if (url.hostname.toLowerCase() !== base.hostname.toLowerCase()) continue;
    if (url.username || url.password) continue;
    if (assetPath.test(url.pathname)) continue;
    url.hash = '';
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(url);
  }
  return links;
}

/**
 * Ordena páginas internas prováveis (sobre, serviços, produtos, contato) antes
 * de páginas genéricas. O limite de 4 é aplicado pelo leitor do site.
 */
export function rankInternalLinks(links: URL[], home: URL) {
  const score = (url: URL) => {
    const path = decodeURIComponent(url.pathname).toLowerCase();
    if (path === '/' || path === '') return -100;
    let value = 0;
    if (/(sobre|quem-somos|a-empresa|empresa|about|quem somos)/.test(path)) value += 4;
    if (/(servic|produt|portfolio|o-que-fazemos|solucoes|servicos)/.test(path)) value += 3;
    if (/(contato|contact|fale-conosco)/.test(path)) value += 2;
    if (/(preco|orcamento|planos|valores|tabela)/.test(path)) value += 1;
    if (/(blog|noticia|politica|privacidade|termos|login|carrinho|conta)/.test(path)) value -= 3;
    if (url.pathname === home.pathname && url.search === home.search) value -= 100;
    return value;
  };
  return [...links].sort((a, b) => score(b) - score(a));
}
