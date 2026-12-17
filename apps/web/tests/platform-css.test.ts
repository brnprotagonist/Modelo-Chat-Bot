import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';

function stripComments(css: string): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (quote !== null) {
      out += ch;
      if (ch === '\\') {
        out += css[i + 1] ?? '';
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 1;
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

function matchingClose(css: string, openIndex: number): number {
  let quote: string | null = null;
  let depth = 0;
  for (let i = openIndex; i < css.length; i += 1) {
    const ch = css[i];
    if (quote !== null) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return css.length;
}

function splitSelectors(prelude: string): string[] {
  const selectors: string[] = [];
  let quote: string | null = null;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < prelude.length; i += 1) {
    const ch = prelude[i];
    if (quote !== null) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      selectors.push(prelude.slice(start, i).trim());
      start = i + 1;
    }
  }
  selectors.push(prelude.slice(start).trim());
  return selectors.filter((selector) => selector.length > 0);
}

function collect(css: string, selectors: string[], keyframes: string[]): void {
  let i = 0;
  while (i < css.length) {
    while (i < css.length && /[\s;]/.test(css[i])) i += 1;
    if (i >= css.length) return;
    const start = i;
    let quote: string | null = null;
    while (i < css.length) {
      const ch = css[i];
      if (quote !== null) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{' || ch === ';') {
        break;
      }
      i += 1;
    }
    const prelude = css.slice(start, i).trim();
    if (css[i] === ';') {
      i += 1;
      continue;
    }
    if (css[i] !== '{') return;
    const close = matchingClose(css, i);
    const inner = css.slice(i + 1, close);
    if (
      prelude.startsWith('@media') ||
      prelude.startsWith('@supports') ||
      prelude.startsWith('@container')
    ) {
      collect(inner, selectors, keyframes);
    } else if (prelude.startsWith('@keyframes')) {
      const name = prelude.slice('@keyframes'.length).trim().split(/\s+/)[0];
      if (name) keyframes.push(name);
    } else if (!prelude.startsWith('@')) {
      selectors.push(...splitSelectors(prelude));
    }
    i = close + 1;
  }
}

function classNames(selector: string): string[] {
  return [...selector.matchAll(/\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)/g)].map((match) => match[1]);
}

function isScoped(selector: string): boolean {
  const underRoot = /^\.platform-admin(?=$|[\s.:[])/.test(selector);
  const classes = classNames(selector);
  const paOnly = classes.length > 0 && classes.every((name) => name.startsWith('pa-'));
  return underRoot || paOnly;
}

describe('platform.css (Administração)', () => {
  let css: string;
  let selectors: string[];
  let keyframes: string[];

  beforeAll(async () => {
    const raw = await readFile(new URL('../src/platform.css', import.meta.url), 'utf8');
    css = stripComments(raw);
    selectors = [];
    keyframes = [];
    collect(css, selectors, keyframes);
  });

  it('tem regras em quantidade que mostra o arquivo inteiro sendo lido', () => {
    expect(selectors.length).toBeGreaterThan(120);
    expect(keyframes.length).toBeGreaterThan(10);
  });

  it('todo seletor está sob .platform-admin ou usa só classes pa-', () => {
    const offenders = selectors.filter((selector) => !isScoped(selector));
    expect(offenders).toEqual([]);
  });

  it('nenhum @keyframes vaza nome sem o prefixo pa-', () => {
    expect(keyframes.filter((name) => !name.startsWith('pa-'))).toEqual([]);
  });

  it('cobre os grupos de componentes do desenho novo', () => {
    const markers = [
      // esqueleto, sidebar, cabeçalho, perfil
      '.pa-shell',
      '.pa-sidebar',
      '.pa-nav-item',
      '.pa-nav-count',
      '.pa-sidebar-status',
      '.pa-header',
      '.pa-admin-badge',
      '.pa-profile-trigger',
      '.pa-avatar',
      '.pa-live-pulse',
      // página, busca, aviso, saúde, radar, chips
      '.pa-page-head',
      '.pa-search',
      '.pa-notice',
      '.pa-health',
      '.pa-hm',
      '.pa-radar',
      '.pa-issue',
      '.pa-tools',
      '.pa-chip',
      // tabelas das empresas, Kapso e comparar
      '.pa-table',
      '.pa-thead',
      '.pa-trow',
      '.pa-co-av',
      '.pa-cell',
      '.pa-wst',
      '.pa-row-acts',
      '.pa-dup',
      '.pa-meta-m',
      '.pa-kgrid',
      '.pa-keymask',
      '.pa-compare-label',
      // detalhe e blocos dos pop-ups
      '.pa-det-top',
      '.pa-score',
      '.pa-chk',
      '.pa-danger-zone',
      '.pa-seg-pick',
      '.pa-invite',
      '.pa-budget-bar',
      // reserva e timeline
      '.pa-reserve',
      '.pa-res-num',
      '.pa-slot',
      '.pa-timeline',
      '.pa-tl-item',
      // estados vazio/loading/erro
      '.pa-state-card',
      '.pa-skeleton',
      '.pa-spinner',
      '.pa-illus',
      '.pa-empty-row',
      // toast e popover
      '.pa-toast-region',
      '.pa-toast',
      '.pa-popover',
      '.pa-popover-item',
      // camadas e modal
      '.pa-layer',
      '.pa-layer-backdrop',
      '.pa-modal',
      '.pa-modal-head',
      '.pa-modal-body',
      '.pa-modal-foot',
      '.pa-modal-steps',
      '.pa-success-step',
      '.pa-done-check',
    ];
    for (const marker of markers) {
      expect(css, marker).toContain(marker);
    }
  });

  it('traz foco visível, movimento reduzido e os breakpoints móveis', () => {
    expect(css).toContain(':focus-visible');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('@media (max-width: 1100px)');
    expect(css).toContain('@media (max-width: 880px)');
    expect(css).toContain('@media (max-width: 640px)');
    expect(css).toContain('.pa-mobile-navigation');
  });

  it('traz os tons do aviso de orçamento e as classes de Falhas/Kapso', () => {
    expect(css).toContain(".pa-budget-prev[data-tone='quiet']");
    expect(css).toContain(".pa-budget-prev[data-tone='attention']");
    expect(css).toContain(".pa-budget-prev[data-tone='danger']");
    expect(css).toContain('.pa-failure-params');
    expect(css).toContain('.pa-slot-disabled');
  });

  it('quebra a linha do radar em ≤640px para nenhum botão ficar cortado', () => {
    const narrow = css.slice(css.indexOf('@media (max-width: 640px)'));
    expect(narrow).toContain('.pa-issue');
    expect(narrow).toContain('flex-wrap: wrap');
    expect(css.indexOf('@media (max-width: 640px)')).toBeGreaterThan(-1);
  });

  it('não declara tokens em :root nem importa nada', () => {
    expect(css).not.toContain(':root');
    expect(css).not.toContain('@import');
  });
});
