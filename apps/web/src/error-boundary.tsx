import { Component, type ErrorInfo, type ReactNode } from 'react';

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
  /** A falha levou também o menu e o cabeçalho: o texto não pode prometer o menu. */
  wholePanel?: boolean;
};

type ErrorBoundaryState = {
  error: Error | null;
};

/**
 * Isola a falha de renderização. Em volta de uma página, o menu e o cabeçalho
 * continuam funcionando; em volta do painel (`wholePanel`), evita a tela em branco.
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
    if (this.props.wholePanel || isChunkLoadError(this.state.error)) {
      window.location.reload();
      return;
    }
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;
    const { wholePanel } = this.props;
    const retryLabel = wholePanel ? 'Recarregar o painel' : 'Recarregar esta parte';
    return (
      <section
        className="error-boundary"
        role="alert"
        aria-label={`Algo deu errado · ${retryLabel}`}
        data-testid="error-boundary"
      >
        <h2>Algo deu errado</h2>
        <p>
          {wholePanel
            ? 'O painel não carregou.'
            : 'Esta parte do painel não carregou. O menu continua funcionando.'}
        </p>
        <button type="button" onClick={this.retry}>
          {retryLabel}
        </button>
      </section>
    );
  }
}
