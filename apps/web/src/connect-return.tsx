import { useEffect, useState } from 'react';
import { loadSetupProgress, startWhatsAppConnection } from './api.js';

export const connectReturnPath = '/conectar/retorno';
export const reserveEmptyMessage = 'Estamos preparando sua conexão, avisaremos em breve';

const confirmationAttempts = 5;
const confirmationIntervalMs = 1500;

/**
 * Volta da página de conexão. O `status` da URL só orienta a espera: quem
 * confirma a conexão é o backend.
 */
export function ConnectReturnPage({ onContinue }: { onContinue: () => void }) {
  const [outcome, setOutcome] = useState<'checking' | 'connected' | 'failed'>('checking');
  const [retrying, setRetrying] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    const reportedSuccess = new URLSearchParams(window.location.search).get('status') === 'success';
    const check = async (attempt: number) => {
      const progress = await loadSetupProgress().catch(() => null);
      if (!active) return;
      if (progress?.facts.whatsappConnected) return setOutcome('connected');
      if (!reportedSuccess || attempt >= confirmationAttempts) return setOutcome('failed');
      window.setTimeout(() => void check(attempt + 1), confirmationIntervalMs);
    };
    void check(1);
    return () => {
      active = false;
    };
  }, []);

  async function retry() {
    setRetrying(true);
    setNotice('');
    const result = await startWhatsAppConnection().catch(() => ({ status: 'failed' as const }));
    if (result.status === 'redirect') return window.location.assign(result.url);
    setRetrying(false);
    setNotice(
      result.status === 'reserve_empty'
        ? reserveEmptyMessage
        : result.status === 'subscription_required'
          ? 'Ative a assinatura para conectar o WhatsApp.'
          : 'Não foi possível abrir a conexão. Tente de novo.',
    );
  }

  return (
    <section className="setup-step" aria-labelledby="connect-return-title">
      {outcome === 'checking' ? (
        <h1 id="connect-return-title" role="status">
          Conferindo a conexão…
        </h1>
      ) : outcome === 'connected' ? (
        <>
          <h1 id="connect-return-title">Conectado ✓</h1>
          <p>Seu WhatsApp está conectado. Falta só ligar a IA.</p>
          <button className="setup-primary" type="button" onClick={onContinue}>
            Continuar
          </button>
        </>
      ) : (
        <>
          <h1 id="connect-return-title">Não conectou, tente de novo</h1>
          <p>Nada foi perdido: a conexão continua de onde parou.</p>
          {notice ? <p role="status">{notice}</p> : null}
          <button className="setup-primary" type="button" onClick={retry} disabled={retrying}>
            {retrying ? 'Abrindo…' : 'Tentar de novo'}
          </button>
          <button className="setup-secondary" type="button" onClick={onContinue}>
            Voltar ao passo a passo
          </button>
        </>
      )}
    </section>
  );
}
