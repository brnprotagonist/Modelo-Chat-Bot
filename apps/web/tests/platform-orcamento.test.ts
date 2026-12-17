import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetchMock = vi.hoisted(() => vi.fn());
vi.mock('../src/api.js', () => ({ apiFetch: apiFetchMock }));

import {
  AiBudgetNotice,
  ORCAMENTO_PAGE_META,
  OrcamentoPage,
  OrcamentoPageContent,
  aiBudgetBadgeCount,
  aiBudgetNotice,
  loadAiBudget,
} from '../src/platform-orcamento';
import type { PlatformAiBudgetSummary } from '../src/platform-types';

function markup(summary: Parameters<typeof AiBudgetNotice>[0]['summary']) {
  return renderToStaticMarkup(createElement(AiBudgetNotice, { summary }));
}

function contentMarkup(props: Parameters<typeof OrcamentoPageContent>[0]) {
  return renderToStaticMarkup(createElement(OrcamentoPageContent, props));
}

const dentroDoLimite: PlatformAiBudgetSummary = {
  budgetUsd: 10,
  spentUsd: 4.9,
  percent: 49,
  level: 'ok',
};
const acimaDe50: PlatformAiBudgetSummary = {
  budgetUsd: 10,
  spentUsd: 5.5,
  percent: 55.5,
  level: 'warn50',
};
const acimaDe80: PlatformAiBudgetSummary = {
  budgetUsd: 10,
  spentUsd: 8.2,
  percent: 82,
  level: 'warn80',
};
const naoConfigurado: PlatformAiBudgetSummary = {
  budgetUsd: null,
  spentUsd: 3,
  percent: null,
  level: 'ok',
};

describe('aiBudgetNotice (portado do banner legado)', () => {
  it('avisa em atenção quando o gasto passa de 50% do orçamento do mês', () => {
    expect(aiBudgetNotice(acimaDe50)).toEqual({
      tone: 'attention',
      text: 'Gasto de IA passou de 50% do orçamento do mês (US$ 5,50 de US$ 10,00)',
    });
    expect(markup(acimaDe50)).toContain('role="status"');
  });

  it('usa o estilo de perigo quando o gasto passa de 80% do orçamento do mês', () => {
    expect(aiBudgetNotice(acimaDe80)).toEqual({
      tone: 'danger',
      text: 'Gasto de IA passou de 80% do orçamento do mês (US$ 8,20 de US$ 10,00)',
    });
    expect(markup(acimaDe80)).toContain('role="alert"');
  });

  it('mostra só os números quando o gasto está abaixo do primeiro aviso', () => {
    expect(aiBudgetNotice(dentroDoLimite)).toEqual({
      tone: 'quiet',
      text: 'Gasto de IA no mês: US$ 4,90 de US$ 10,00',
    });
  });

  it('diz que o orçamento não está configurado em vez de inventar um limite', () => {
    expect(aiBudgetNotice(naoConfigurado)).toEqual({
      tone: 'quiet',
      text: 'Orçamento de IA não configurado',
    });
    expect(markup(naoConfigurado)).toContain('Orçamento de IA não configurado');
  });

  it('não configurado: cartão âmbar com descrição e sem botão sem navegação', () => {
    const html = markup(naoConfigurado);
    expect(html).toContain('pa-notice pa-budget-prev');
    expect(html).toContain('data-tone="attention"');
    expect(html).toContain(
      'Sem um limite mensal, o gasto com a IA das empresas não tem teto nem aviso.',
    );
    expect(html).not.toContain('Ver orçamento');
  });

  it('com navegação, o cartão mostra "Ver orçamento" para a página de orçamento', () => {
    const html = renderToStaticMarkup(
      createElement(AiBudgetNotice, { summary: naoConfigurado, onOpenBudget: () => undefined }),
    );
    expect(html).toContain('>Ver orçamento</button>');
  });

  it('não mostra faixa nenhuma antes da primeira leitura', () => {
    expect(markup(null)).toBe('');
  });
});

describe('loadAiBudget', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
  });

  it('lê o resumo na mesma rota do painel legado', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      json: async () => acimaDe50,
    });
    await expect(loadAiBudget()).resolves.toEqual(acimaDe50);
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/platform/ai-budget');
  });

  it('devolve null quando a leitura falha, sem derrubar quem chama', async () => {
    apiFetchMock.mockResolvedValue({ ok: false, json: async () => ({}) });
    await expect(loadAiBudget()).resolves.toBeNull();

    apiFetchMock.mockRejectedValue(new Error('sem rede'));
    await expect(loadAiBudget()).resolves.toBeNull();
  });
});

describe('aiBudgetBadgeCount', () => {
  it('vale 1 nos níveis de aviso e 0 nos demais estados', () => {
    expect(aiBudgetBadgeCount(acimaDe50)).toBe(1);
    expect(aiBudgetBadgeCount(acimaDe80)).toBe(1);
    expect(aiBudgetBadgeCount(dentroDoLimite)).toBe(0);
    expect(aiBudgetBadgeCount(naoConfigurado)).toBe(1);
    expect(aiBudgetBadgeCount(null)).toBe(0);
  });
});

describe('OrcamentoPageContent', () => {
  it('mostra limite, gasto, percentual e nível como a API devolve, sem controle editável', () => {
    const html = contentMarkup({ summary: dentroDoLimite });
    expect(html).toContain('>Limite mensal</span>');
    expect(html).toContain('>US$ 10,00</strong>');
    expect(html).toContain('>para todas as empresas</small>');
    expect(html).toContain('>Gasto no mês</span>');
    expect(html).toContain('>US$ 4,90</strong>');
    expect(html).toContain('>49% do limite</small>');
    expect(html).toContain('>Nível do gasto</span>');
    expect(html).toContain('>Dentro do limite</strong>');
    expect(html).toContain('>avisos em 50% e 80% do limite</small>');
    expect(html).toContain('Gasto de IA no mês: US$ 4,90 de US$ 10,00');
    expectNoEditableControl(html);
  });

  it('anuncia o nível warn50 com o percentual exato da API', () => {
    const html = contentMarkup({ summary: acimaDe50 });
    expect(html).toContain('>55,5% do limite</small>');
    expect(html).toContain('>Acima de 50%</strong>');
    expect(html).toContain('role="status"');
    expect(html).toContain('Gasto de IA passou de 50% do orçamento do mês (US$ 5,50 de US$ 10,00)');
    expectNoEditableControl(html);
  });

  it('anuncia o nível warn80 como alerta', () => {
    const html = contentMarkup({ summary: acimaDe80 });
    expect(html).toContain('>82% do limite</small>');
    expect(html).toContain('>Acima de 80%</strong>');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Gasto de IA passou de 80% do orçamento do mês (US$ 8,20 de US$ 10,00)');
    expectNoEditableControl(html);
  });

  it('mostra "Sem dado" no lugar do percentual quando a API não devolve percentual', () => {
    const html = contentMarkup({
      summary: { budgetUsd: 10, spentUsd: 3, percent: null, level: 'ok' },
    });
    expect(html).toContain('>Sem dado</small>');
  });

  it('mostra o estado não configurado sem inventar número e sem botão de configurar', () => {
    const html = contentMarkup({ summary: naoConfigurado });
    expect(html).toContain('class="pa-state-card"');
    expect(html).toContain('>Orçamento de IA não configurado</h2>');
    expect(html).toContain(
      'Sem um limite mensal, o gasto com a IA das empresas não tem teto nem aviso.',
    );
    expect(html).not.toContain('US$ 3,00');
    expectNoEditableControl(html);
  });

  it('mostra o carregando enquanto lê, em vez do erro', () => {
    const html = contentMarkup({ summary: null, loading: true });
    expect(html).toContain('Carregando orçamento de IA…');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('Não foi possível carregar');
  });

  it('mostra o erro quando a leitura falha e o botão chama a nova tentativa', () => {
    const onRetry = vi.fn();
    const tree = OrcamentoPageContent({ summary: null, onRetry });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('role="alert"');
    expect(html).toContain('>Não foi possível carregar o orçamento de IA</h2>');

    const buttons = collectButtons(tree);
    expect(buttons.map((button) => button.text)).toEqual(['Tentar de novo']);
    buttons[0].onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

/** Nenhum controle de edição na página somente leitura. */
function expectNoEditableControl(html: string) {
  for (const tag of ['<button', '<input', '<select', '<textarea']) {
    expect(html, tag).not.toContain(tag);
  }
  for (const text of ['Alterar', 'Configurar orçamento', 'Configurar agora', 'Salvar', 'Pausar']) {
    expect(html, text).not.toContain(text);
  }
}

/** Botões da árvore já renderizada, com o texto visível e o clique. */
function collectButtons(node: ReactNode): { text: string; onClick: () => void }[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  const children = (element.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  const own =
    element.type === 'button' && typeof element.props.onClick === 'function'
      ? [
          {
            text: list.filter((child) => typeof child === 'string').join(''),
            onClick: element.props.onClick as () => void,
          },
        ]
      : [];
  return [...own, ...list.flatMap((child) => collectButtons(child))];
}

describe('OrcamentoPage', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
  });

  it('expõe o título e o subtítulo do desenho para o esqueleto', () => {
    expect(ORCAMENTO_PAGE_META).toEqual({
      title: 'Orçamento de IA',
      subtitle:
        'Quanto a plataforma pode gastar com a IA por mês, e o que acontece perto do limite.',
    });
  });

  it('renderiza o resumo recebido sem buscar nada', () => {
    const html = renderToStaticMarkup(createElement(OrcamentoPage, { summary: acimaDe50 }));
    expect(html).toContain('>US$ 10,00</strong>');
    expect(html).toContain('>Acima de 50%</strong>');
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('sem resumo pronto, começa no carregando', () => {
    const html = renderToStaticMarkup(createElement(OrcamentoPage, {}));
    expect(html).toContain('Carregando orçamento de IA…');
  });
});
