import { useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import './platform-connection-failures.css';

export type ConnectionFailureReason =
  'portfolio_limit' | 'number_registered' | 'restricted_account' | null;

/** Falha registrada pela empresa e lida só pelo PLATFORM_ADMIN (#396). */
export type PlatformConnectionFailure = {
  id: string;
  tenantId: string;
  companyName: string;
  createdAt: string;
  reason: ConnectionFailureReason;
  params: Record<string, string>;
};

const reasonLabels: Record<string, string> = {
  portfolio_limit: 'Limite de portfólios na Meta',
  number_registered: 'Número ligado a outra API ou provedor',
  restricted_account: 'Conta ou portfólio restrito',
};

export const connectionFailureUnknownReason = 'Não informado';

/** Motivo em uma linha; o servidor decide, o painel só traduz. */
export function connectionFailureReasonLabel(reason: string | null): string {
  return (reason && reasonLabels[reason]) || connectionFailureUnknownReason;
}

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** `20/11/2026 18:42`, no fuso de quem está vendo a administração. */
export function formatConnectionFailureDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Data não informada';
  return dateTimeFormatter.format(date).replace(',', '');
}

/** Parâmetros como linhas `chave: valor`, em ordem estável e só texto. */
export function connectionFailureParamLines(params: Record<string, string>): string[] {
  return Object.keys(params)
    .sort()
    .map((key) => `${key}: ${params[key]}`);
}

export function ConnectionFailureList({ failures }: { failures: PlatformConnectionFailure[] }) {
  if (failures.length === 0) {
    return <p className="empty-state">Nenhuma falha de conexão registrada.</p>;
  }

  return (
    <table className="platform-failure-table">
      <caption>Falhas de conexão do WhatsApp registradas pelas empresas.</caption>
      <thead>
        <tr>
          <th scope="col">Empresa</th>
          <th scope="col">Quando</th>
          <th scope="col">Motivo</th>
        </tr>
      </thead>
      {failures.map((failure) => {
        const known = failure.reason !== null && failure.reason in reasonLabels;
        const lines = connectionFailureParamLines(failure.params);
        return (
          <tbody className="platform-failure-item" key={failure.id}>
            <tr>
              <td data-label="Empresa">{failure.companyName}</td>
              <td data-label="Quando">
                <time dateTime={failure.createdAt}>
                  {formatConnectionFailureDate(failure.createdAt)}
                </time>
              </td>
              <td data-label="Motivo">
                <span className={known ? 'status-chip danger' : 'status-chip'}>
                  {connectionFailureReasonLabel(failure.reason)}
                </span>
              </td>
            </tr>
            <tr className="platform-failure-params-row">
              <td colSpan={3}>
                <details>
                  <summary>Ver parâmetros</summary>
                  {lines.length === 0 ? (
                    <p className="platform-failure-params-empty">Nenhum parâmetro recebido.</p>
                  ) : (
                    <ul className="platform-failure-params">
                      {lines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )}
                </details>
              </td>
            </tr>
          </tbody>
        );
      })}
    </table>
  );
}

export function PlatformConnectionFailures() {
  const [failures, setFailures] = useState<PlatformConnectionFailure[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setFailures(null);
    setFailed(false);
    apiFetch('/api/platform/whatsapp-connection-failures')
      .then(async (response) => {
        if (!response.ok) throw new Error('platform_connection_failures_failed');
        const body = (await response.json()) as { failures?: unknown };
        if (!active) return;
        setFailures(
          Array.isArray(body.failures) ? (body.failures as PlatformConnectionFailure[]) : [],
        );
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  return (
    <>
      <div className="platform-title-row">
        <div>
          <span className="eyebrow">Pulso</span>
          <h1>Conexões com falha</h1>
          <p>Tentativas de conexão do WhatsApp que não terminaram. Ligue para a empresa.</p>
        </div>
      </div>

      {failed ? (
        <div className="platform-failure-error" role="alert">
          <p className="error">Não foi possível carregar as falhas de conexão.</p>
          <button
            className="secondary"
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Tentar de novo
          </button>
        </div>
      ) : failures === null ? (
        <p className="empty-state">Carregando falhas de conexão…</p>
      ) : (
        <ConnectionFailureList failures={failures} />
      )}
    </>
  );
}
