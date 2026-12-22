import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app';
import { ErrorBoundary } from '../src/error-boundary';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ErrorBoundary do painel', () => {
  it('cobre o painel inteiro, inclusive o shell', () => {
    vi.stubGlobal('window', { location: { hash: '' } });
    let tree: ReactElement<{ wholePanel?: boolean; children: ReactElement }> | undefined;
    renderToStaticMarkup(
      createElement(() => {
        tree = App() as typeof tree;
        return null;
      }),
    );

    expect(tree?.type).toBe(ErrorBoundary);
    expect(tree?.props.wholePanel).toBe(true);
    expect((tree?.props.children.type as { name: string }).name).toBe('PanelApp');
  });

  it('registra no console o erro capturado', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = new Error('shell quebrou');

    new ErrorBoundary({ children: null }).componentDidCatch(failure, {
      componentStack: ' at AppShell',
    });

    expect(log).toHaveBeenCalledWith('Falha ao renderizar a página', failure, ' at AppShell');
  });

  it('não promete um menu funcionando quando o painel inteiro falhou', () => {
    const boundary = new ErrorBoundary({ children: null, wholePanel: true });
    boundary.state = ErrorBoundary.getDerivedStateFromError(new Error('shell quebrou'));
    const markup = renderToStaticMarkup(boundary.render() as ReactElement);

    expect(markup).toContain('Recarregar o painel');
    expect(markup).not.toContain('menu');
  });
});
