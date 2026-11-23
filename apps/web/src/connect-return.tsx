import { useEffect, useRef, useState } from 'react';
import {
  loadCompanyProfile,
  loadSetupProgress,
  recordWhatsAppConnectionFailure,
  type WhatsAppConnectionFailure,
  type WhatsAppConnectionFailureReason,
} from './api.js';
import { ConnectBeforeDialog } from './connect-before.js';
import { MetaTasksNotice } from './meta-tasks-notice.js';
import { Button, Page, Section } from './ui/index.js';
import './setup-assistant.css';

export const connectReturnPath = '/conectar/retorno';
export const reserveEmptyMessage = 'Estamos preparando sua conexão, avisaremos em breve';
export const connectNumberFallback = 'Número confirmado pela Meta';

const confirmationAttempts = 5;
const confirmationIntervalMs = 1500;

export type ConnectionFailureError = {
  reason: WhatsAppConnectionFailureReason;
  title: string;
  solution: string;
  probable: boolean;
};

/** Os três tropeços comuns da Meta, com a solução em uma linha cada. */
export const connectionFailureErrors: Array<Omit<ConnectionFailureError, 'probable'>> = [
  {
    reason: 'portfolio_limit',
    title: 'Limite de portfólios na Meta',
    solution: 'Volte e selecione o portfólio empresarial que você já tem, em vez de criar outro.',
  },
  {
    reason: 'number_registered',
    title: 'Número ligado a outra API ou provedor',
    solution: 'Desconecte o número lá antes de tentar de novo.',
  },
  {
    reason: 'restricted_account',
    title: 'Conta ou portfólio restrito',
    solution: 'Use outro portfólio ou resolva a restrição na Meta.',
  },
];

/**
 * Destaca o motivo reconhecido pelo servidor e o coloca primeiro; sem motivo,
 * a ordem é a de sempre.
 */
export function orderConnectionFailureErrors(reason: string | null): ConnectionFailureError[] {
  return connectionFailureErrors
    .map((error) => ({ ...error, probable: error.reason === reason }))
    .sort((left, right) => Number(right.probable) - Number(left.probable));
}

/** Todos os parâmetros da volta, como o servidor espera: texto puro. */
export function connectionFailureParams(search: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(search));
}

/**
 * A volta declara falha? Quando declara, a tela ensina os tropeços da Meta
 * mesmo que o backend já registre o WhatsApp conectado de antes.
 */
export function reportsConnectionFailure(search: string): boolean {
  return new URLSearchParams(search).get('status') === 'failure';
}

/**
 * Volta da página de conexão. O `status` da URL só orienta a espera: quem
 * confirma a conexão é o backend. A falha também é registrada no backend uma
 * única vez, para a Pulso saber quem precisa de ajuda.
 */
export function ConnectReturnPage({ onContinue }: { onContinue: () => void }) {
  const [outcome, setOutcome] = useState<'checking' | 'connected' | 'failed' | 'error'>('checking');
  const [failure, setFailure] = useState<WhatsAppConnectionFailure | null>(null);
  const [number, setNumber] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [before, setBefore] = useState(false);
  const recorded = useRef(false);

  useEffect(() => {
    let active = true;
    // O número vem do mesmo perfil que a aba WhatsApp mostra; sem ele, o
    // sucesso continua valendo e a tela diz que a Meta ainda não informou.
    void loadCompanyProfile()
      .then((profile) => {
        if (active) setNumber(profile.whatsapp.number);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const search = window.location.search;
    const params = new URLSearchParams(search);
    const reportedSuccess = params.get('status') === 'success';
    const reportedFailure = reportsConnectionFailure(search);
    if (reportedFailure && !recorded.current) {
      recorded.current = true;
      void recordWhatsAppConnectionFailure(connectionFailureParams(search)).then((result) => {
        if (active && result) setFailure(result);
      });
    }
    const check = async (attempt: number) => {
      let progress: Awaited<ReturnType<typeof loadSetupProgress>>;
      try {
        progress = await loadSetupProgress();
      } catch {
        if (active) setOutcome('error');
        return;
      }
      if (!active) return;
      if (progress?.facts.whatsappConnected) return setOutcome('connected');
      if (!reportedSuccess || attempt >= confirmationAttempts) return setOutcome('failed');
      window.setTimeout(() => void check(attempt + 1), confirmationIntervalMs);
    };
    // A Meta já disse que não terminou: ensinar o caminho importa mais do que
    // conferir o fato, que pode estar ligado de uma conexão anterior.
    if (reportedFailure) setOutcome('failed');
    else void check(1);
    return () => {
      active = false;
    };
  }, []);

  function checkAgain() {
    setNotice('');
    setOutcome('checking');
    void (async () => {
      try {
        const progress = await loadSetupProgress();
        setOutcome(progress?.facts.whatsappConnected ? 'connected' : 'failed');
      } catch {
        setOutcome('error');
      }
    })();
  }

  const errors = orderConnectionFailureErrors(failure?.reason ?? null);

  if (outcome === 'checking') {
    return (
      <Page title="Conferindo a conexão…">
        <p className="connect-return-status" role="status">
          Isso leva alguns segundos.
        </p>
      </Page>
    );
  }

  if (outcome === 'connected') {
    return (
      <Page
        title="Conectado ✓"
        description="Seu WhatsApp está conectado. Falta só ligar a IA."
        actions={
          <Button variant="primary" onClick={onContinue}>
            Continuar
          </Button>
        }
      >
        <Section title="Seu número">
          <p className="connect-return-number">{number ?? connectNumberFallback}</p>
        </Section>
        <MetaTasksNotice />
      </Page>
    );
  }

  if (outcome === 'error') {
    return (
      <Page
        title="Não foi possível conferir a conexão"
        description="Verifique sua conexão e tente de novo. Nada foi perdido."
      >
        <div className="connect-return-actions">
          <Button variant="primary" onClick={checkAgain}>
            Tentar de novo
          </Button>
          <Button variant="ghost" onClick={onContinue}>
            Voltar ao passo a passo
          </Button>
        </div>
      </Page>
    );
  }

  return (
    <Page
      title="A conexão não terminou"
      description="Nada foi perdido. Na maioria dos casos, um destes três pontos resolve antes de tentar de novo."
    >
      <Section title="O que conferir antes de tentar de novo">
        <ul className="connect-return-errors">
          {errors.map((error) => (
            <li key={error.reason} data-probable={error.probable}>
              <p className="connect-return-error-title">
                {error.title}
                {error.probable ? (
                  <span className="connect-return-probable">Provável causa</span>
                ) : null}
              </p>
              <p>{error.solution}</p>
            </li>
          ))}
        </ul>
      </Section>
      {notice ? (
        <p className="connect-return-notice" role="status">
          {notice}
        </p>
      ) : null}
      <div className="connect-return-actions">
        <Button variant="primary" onClick={() => setBefore(true)}>
          Tentar de novo
        </Button>
        {failure?.supportUrl ? (
          <a
            className="connect-return-support"
            href={failure.supportUrl}
            target="_blank"
            rel="noopener"
          >
            Falar com a Pulso
          </a>
        ) : null}
        <Button variant="ghost" onClick={onContinue}>
          Voltar ao passo a passo
        </Button>
      </div>
      {before ? (
        <ConnectBeforeDialog
          onClose={() => setBefore(false)}
          onError={setNotice}
          describeError={(code) =>
            code === 'reserve_empty'
              ? reserveEmptyMessage
              : code === 'subscription_required'
                ? 'Ative a assinatura para conectar o WhatsApp.'
                : undefined
          }
        />
      ) : null}
    </Page>
  );
}
