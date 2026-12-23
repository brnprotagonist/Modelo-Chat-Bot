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

  it.each([
    [true, 1],
    [false, 0],
  ])('wholePanel %s: o botão recarrega a página %i vez(es)', (wholePanel, reloads) => {
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    const boundary = new ErrorBoundary({ children: null, wholePanel });
    const setState = vi.spyOn(boundary, 'setState').mockImplementation(() => undefined);
    boundary.state = ErrorBoundary.getDerivedStateFromError(new Error('shell quebrou'));
    const section = boundary.render() as ReactElement<{ children: ReactElement[] }>;
    const button = section.props.children.find((child) => child.type === 'button') as ReactElement<{
      onClick: () => void;
    }>;

    button.props.onClick();

    expect(reload).toHaveBeenCalledTimes(reloads);
    expect(setState).toHaveBeenCalledTimes(1 - reloads);
  });
});
