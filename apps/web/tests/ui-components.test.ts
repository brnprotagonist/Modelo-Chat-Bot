import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Badge } from '../src/ui/badge';
import { Button } from '../src/ui/button';
import { EmptyState } from '../src/ui/empty-state';
import { ErrorState } from '../src/ui/error-state';
import { Field } from '../src/ui/field';
import { List, ListRow } from '../src/ui/list';
import { Page } from '../src/ui/page';
import { Section } from '../src/ui/section';
import { Skeleton, SkeletonText } from '../src/ui/skeleton';
import { Tabs, nextTabIndex } from '../src/ui/tabs';
import { Toast } from '../src/ui/toast';

function html(node: ReactNode) {
  return renderToStaticMarkup(createElement('div', null, node));
}

/** Procura o primeiro elemento de um componente na árvore, sem DOM. */
function findByType(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (!isValidElement(node)) return null;
  if (node.type === type) return node as ReactElement<Record<string, unknown>>;
  const children = (node.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    const found = findByType(child, type);
    if (found) return found;
  }
  return null;
}

describe('Page', () => {
  it('mostra título, descrição e ações na largura toda', () => {
    const markup = html(
      createElement(Page, {
        title: 'Hoje',
        description: 'O que precisa de você agora',
        actions: createElement(Button, { variant: 'primary' }, 'Atualizar'),
        children: createElement('p', null, 'conteúdo'),
      }),
    );
    expect(markup).toContain('Hoje');
    expect(markup).toContain('O que precisa de você agora');
    expect(markup).toContain('Atualizar');
    expect(markup).toContain('conteúdo');
    expect(markup).toContain('class="ui-page"');
  });

  it('sem ações e sem descrição não cria os blocos vazios', () => {
    const markup = html(createElement(Page, { title: 'Conversas' }));
    expect(markup).not.toContain('ui-page-actions');
    expect(markup).not.toContain('ui-page-description');
  });
});

describe('Section', () => {
  it('mostra título, contagem e ação', () => {
    const markup = html(
      createElement(Section, {
        title: 'O que precisa de você agora',
        meta: '2 pendências',
        action: createElement('a', { href: '#crm' }, 'Ver todas'),
        children: createElement('p', null, 'linhas'),
      }),
    );
    expect(markup).toContain('O que precisa de você agora');
    expect(markup).toContain('2 pendências');
    expect(markup).toContain('Ver todas');
    expect(markup).toContain('linhas');
  });
});

describe('List', () => {
  it('mostra linhas densas com descrição e horário', () => {
    const markup = html(
      createElement(
        List,
        { label: 'Pendências' },
        createElement(ListRow, {
          title: 'Orçamento aguardando resposta',
          description: 'Maria Silva pediu o preço',
          trailing: '12 min',
          leading: 'OR',
        }),
        createElement(ListRow, { title: 'Comprovante para conferir' }),
      ),
    );
    expect(markup).toContain('aria-label="Pendências"');
    expect(markup).toContain('Orçamento aguardando resposta');
    expect(markup).toContain('12 min');
    expect(markup.match(/data-testid="ui-list-row"/g)?.length).toBe(2);
  });

  it('lista vazia renderiza a moldura sem linhas', () => {
    const markup = html(createElement(List, { label: 'Pendências' }));
    expect(markup).toContain('ui-list');
    expect(markup).not.toContain('ui-list-row');
  });

  it('linha clicável chama a ação', () => {
    const onClick = vi.fn();
    const tree = ListRow({ title: 'Abrir', onClick, actionLabel: 'Abrir pendência' });
    const button = findByType(tree, 'button');
    expect(button?.props['aria-label']).toBe('Abrir pendência');
    (button?.props.onClick as () => void)();
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('EmptyState', () => {
  it('mostra texto e ação', () => {
    const markup = html(
      createElement(EmptyState, {
        title: 'Nenhuma pendência aberta',
        description: 'As pendências aparecem aqui.',
        action: createElement(Button, { variant: 'soft' }, 'Ver conversas'),
      }),
    );
    expect(markup).toContain('Nenhuma pendência aberta');
    expect(markup).toContain('As pendências aparecem aqui.');
    expect(markup).toContain('Ver conversas');
  });

  it('existe sem ação', () => {
    const markup = html(createElement(EmptyState, { title: 'Nada aqui' }));
    expect(markup).toContain('Nada aqui');
    expect(markup).not.toContain('ui-state-actions');
  });
});

describe('ErrorState', () => {
  it('mostra erro com "Tentar de novo" e dispara o retry', () => {
    const onRetry = vi.fn();
    const markup = html(createElement(ErrorState, { onRetry }));
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('Tentar de novo');

    const button = findByType(ErrorState({ onRetry }), Button);
    (button?.props.onClick as () => void)();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe('Skeleton', () => {
  it('usa as dimensões reais informadas', () => {
    const markup = html(createElement(Skeleton, { width: '180px', height: '26px', radius: '6px' }));
    expect(markup).toContain('width:180px');
    expect(markup).toContain('height:26px');
    expect(markup).toContain('border-radius:6px');
    expect(markup).toContain('aria-label="Carregando"');
  });

  it('texto esqueleto termina com uma linha mais curta', () => {
    const markup = html(createElement(SkeletonText, { lines: 3 }));
    expect(markup.match(/data-testid="ui-skeleton"/g)?.length).toBe(3);
    expect(markup).toContain('60%');
  });
});

describe('Toast', () => {
  it('aparece visível por padrão e esconde sem desmontar', () => {
    expect(html(createElement(Toast, { message: 'Rascunho salvo' }))).toContain(
      'data-visible="true"',
    );
    expect(html(createElement(Toast, { message: 'Rascunho salvo', visible: false }))).toContain(
      'data-visible="false"',
    );
  });

  it('anuncia em voz educada, e só o erro é assertivo', () => {
    const info = html(createElement(Toast, { message: 'Rascunho salvo' }));
    expect(info).toContain('role="status"');
    expect(info).toContain('aria-live="polite"');
    expect(info).toContain('aria-atomic="true"');

    const danger = html(
      createElement(Toast, { message: 'Não foi possível salvar', tone: 'danger' }),
    );
    expect(danger).toContain('role="alert"');
    expect(danger).toContain('aria-live="assertive"');

    const success = html(createElement(Toast, { message: 'Salvo', tone: 'success' }));
    expect(success).toContain('aria-live="polite"');
  });
});

describe('Button', () => {
  it('aceita variante e tamanho sem perder o clique', () => {
    const onClick = vi.fn();
    const button = Button({ variant: 'primary', size: 'sm', onClick, children: 'Salvar' });
    expect(button.props['data-variant']).toBe('primary');
    expect(button.props['data-size']).toBe('sm');
    (button.props.onClick as () => void)();
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('Field', () => {
  it('liga rótulo, dica e exemplo ao controle', () => {
    const markup = html(
      createElement(Field, {
        id: 'preco',
        label: 'Preço da sessão',
        hint: 'Valor em reais',
        example: 'R$ 150,00 por sessão',
        control: (props: Record<string, unknown>) =>
          createElement('input', { ...props, defaultValue: '150' }),
      }),
    );
    expect(markup).toContain('for="preco"');
    expect(markup).toContain('id="preco"');
    expect(markup).toContain('aria-describedby="preco-hint"');
    expect(markup).toContain('Valor em reais');
    expect(markup).toContain('R$ 150,00 por sessão');
    expect(markup).not.toContain('ui-field-error');
  });

  it('erro substitui a dica e marca o campo inválido', () => {
    const markup = html(
      createElement(Field, {
        id: 'preco',
        label: 'Preço da sessão',
        hint: 'Valor em reais',
        error: 'Informe um valor em reais',
        control: (props: Record<string, unknown>) => createElement('input', props),
      }),
    );
    expect(markup).toContain('data-invalid="true"');
    expect(markup).toContain('aria-invalid="true"');
    expect(markup).toContain('aria-describedby="preco-error"');
    expect(markup).toContain('Informe um valor em reais');
    expect(markup).not.toContain('Valor em reais');
  });

  it('marca campo opcional', () => {
    const markup = html(
      createElement(Field, {
        id: 'apelido',
        label: 'Apelido',
        optional: true,
        control: (props: Record<string, unknown>) => createElement('input', props),
      }),
    );
    expect(markup).toContain('(opcional)');
  });
});

describe('Tabs', () => {
  it('mostra a primeira aba selecionada e o painel dela', () => {
    const markup = html(
      createElement(Tabs, {
        label: 'Meu Assistente',
        tabs: [
          { id: 'entrevista', label: 'Entrevista', content: 'Pergunta atual' },
          { id: 'teste', label: 'Teste', content: 'Conversa de teste' },
        ],
      }),
    );
    expect(markup).toContain('role="tablist"');
    expect(markup).toContain('aria-selected="true"');
    expect(markup.match(/aria-selected="false"/g)?.length).toBe(1);
    expect(markup).toContain('Pergunta atual');
    expect(markup).not.toContain('Conversa de teste');
  });

  it('as setas andam em ciclo e Home/End vão às pontas', () => {
    expect(nextTabIndex(3, 0, 'ArrowRight')).toBe(1);
    expect(nextTabIndex(3, 2, 'ArrowRight')).toBe(0);
    expect(nextTabIndex(3, 0, 'ArrowLeft')).toBe(2);
    expect(nextTabIndex(3, 1, 'ArrowLeft')).toBe(0);
    expect(nextTabIndex(3, 2, 'Home')).toBe(0);
    expect(nextTabIndex(3, 0, 'End')).toBe(2);
    expect(nextTabIndex(3, 1, 'Enter')).toBe(-1);
    expect(nextTabIndex(0, 0, 'ArrowRight')).toBe(-1);
  });
});

describe('Badge', () => {
  it('usa o tom de estado informado', () => {
    expect(html(createElement(Badge, { tone: 'success' }, 'Comprou'))).toContain(
      'data-tone="success"',
    );
    expect(html(createElement(Badge, null, 'Novo'))).toContain('data-tone="neutral"');
  });

  it('marca a Etapa com data-stage, para a cor vir do design', () => {
    const markup = html(createElement(Badge, { stage: 'comprovante' }, 'Comprovante enviado'));
    expect(markup).toContain('data-stage="comprovante"');
    expect(markup).toContain('Comprovante enviado');
    expect(html(createElement(Badge, null, 'Novo'))).not.toContain('data-stage');
  });
});

describe('estados dentro de cartão', () => {
  it('aceita a versão sem moldura para não fazer card em card', () => {
    expect(html(createElement(EmptyState, { title: 'Nada aqui', flat: true }))).toContain(
      'data-flat="true"',
    );
    expect(html(createElement(ErrorState, { onRetry: () => {}, flat: true }))).toContain(
      'data-flat="true"',
    );
    expect(html(createElement(EmptyState, { title: 'Nada aqui' }))).not.toContain('data-flat');
  });
});
