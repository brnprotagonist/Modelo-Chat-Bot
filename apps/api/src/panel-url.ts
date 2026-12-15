/**
 * Resolve um caminho do painel contra a URL pública do painel preservando
 * o prefixo dela. Com PANEL_PUBLIC_URL=https://pulsoia.online/painel,
 * resolvePanelPath(url, '/conectar') dá https://pulsoia.online/painel/conectar;
 * com a origem antiga (https://pulsoadm.dashblock.fun) o resultado é o de hoje.
 * Um caminho absoluto (`new URL('/conectar', base)`) descartaria o /painel.
 */
export function resolvePanelPath(panelPublicUrl: string, path: string): URL {
  const base = panelPublicUrl.endsWith('/') ? panelPublicUrl : `${panelPublicUrl}/`;
  return new URL(path.replace(/^\/+/, ''), base);
}
