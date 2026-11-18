import { Component, type ErrorInfo, type ReactNode } from 'react';

export const errorBoundaryLabel = 'Algo deu errado · Recarregar esta parte';

/** Falha ao baixar o chunk lazy não se resolve remontando o mesmo `lazy`. */
function isChunkLoadError(error: unknown) {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /ChunkLoadError|dynamically imported module|module script failed|Failed to fetch/i.test(
    text,
  );
}

type ErrorBoundaryProps = {
  children: ReactNode;
  /** Mudar este valor (por exemplo, a página) limpa o erro e tenta renderizar de novo. */
  resetKey?: unknown;
};

type ErrorBoundaryState = {
  error: Error | null;
};

/**
 * Isola a falha de renderização de uma página: o menu e o cabeçalho continuam
 * funcionando e o dono consegue recarregar só aquela parte.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Falha ao renderizar a página', error, info.componentStack);
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private retry = () => {
    if (this.state.error && isChunkLoadError(this.state.error)) {
      window.location.reload();
      return;
    }
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section
        className="error-boundary"
        role="alert"
        aria-label={errorBoundaryLabel}
        data-testid="error-boundary"
      >
        <h2>Algo deu errado</h2>
        <p>Esta parte do painel não carregou. O menu continua funcionando.</p>
        <button type="button" onClick={this.retry}>
          Recarregar esta parte
        </button>
      </section>
    );
  }
}
