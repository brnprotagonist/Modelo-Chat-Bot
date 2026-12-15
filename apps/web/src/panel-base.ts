/**
 * Base do painel em tempo de execução. O mesmo bundle é servido na raiz do
 * host antigo (pulsoadm.dashblock.fun) e em /painel no domínio novo
 * (pulsozap.online), então o prefixo é lido da URL atual, nunca do build.
 * Ver docs/engineering/dominio-pulsozap.md.
 */
const PANEL_PREFIX = '/painel';

export function panelBasePath(): string {
  const path = window.location.pathname;
  return path === PANEL_PREFIX || path.startsWith(`${PANEL_PREFIX}/`) ? PANEL_PREFIX : '';
}

/** pathname sem o prefixo /painel e sem barras finais: '/painel/ligar-ia' vira '/ligar-ia'. */
export function panelPathname(): string {
  const base = panelBasePath();
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (!base) return path;
  return path === base ? '/' : path.slice(base.length);
}

/** Prefixa um caminho absoluto do painel com a base atual: '/#hoje' vira '/painel/#hoje' sob /painel. */
export function panelHref(path: string): string {
  const base = panelBasePath();
  if (!base || path === base || path.startsWith(`${base}/`)) return path;
  return base + path;
}
