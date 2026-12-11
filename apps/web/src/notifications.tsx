import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import { Button, Icon, Page } from './ui/index.js';
import {
  disablePushNotifications,
  enablePushNotifications,
  loadPushServerConfig,
  notificationState,
  pushSupported,
  requiresIosInstall,
  type PushSetupResult,
} from './notifications-client.js';
import './notifications.css';

/** Sino decorativo: o texto do botão já dá o sentido. */
function BellIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 1 0-12 0c0 6-2 7.5-2 7.5h16S18 14 18 8M10 19.5a2.2 2.2 0 0 0 4 0" />
    </svg>
  );
}

/** Ícone de compartilhar dentro do passo a passo, como no design. */
function ShareIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12M8 7l4-4 4 4M6 13v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6" />
    </svg>
  );
}

/** Quadrado com mais, também dentro do passo a passo. */
function SquarePlusIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

/** O exemplo do aviso usa o cliente real que está esperando agora. */
const exampleKinds = { quote: 'Orçamento', payment: 'Comprovante', human: 'Atendimento' } as const;

type WaitingExample = { name: string; detail: string };

function readWaitingExample(body: {
  quotesAwaitingValue?: { items?: Array<{ contact?: { name?: string | null } }> };
  paymentsAwaitingVerification?: {
    items?: Array<{ contact?: { name?: string | null } }>;
  };
  humanAttention?: { items?: Array<{ conversationId?: string | null }> };
}): WaitingExample | null {
  const quote = body.quotesAwaitingValue?.items?.[0];
  if (quote) {
    const name = quote.contact?.name?.trim();
    if (name) return { name, detail: `${exampleKinds.quote} esperando uma pessoa` };
  }
  const payment = body.paymentsAwaitingVerification?.items?.[0];
  if (payment) {
    const name = payment.contact?.name?.trim();
    if (name) return { name, detail: `${exampleKinds.payment} para conferir` };
  }
  return null;
}

function messageFor(result: PushSetupResult): string {
  switch (result.status) {
    case 'denied':
      return 'O navegador bloqueou as notificações. Libere o aviso nas configurações do aparelho e tente de novo.';
    case 'unsupported':
      return 'Este navegador não entrega notificação no celular. Use o Safari no iPhone ou o Chrome no Android.';
    case 'server_disabled':
      return 'O aviso no celular ainda não foi ligado nesta instalação da Pulso.';
    case 'ios_install_required':
      return 'No iPhone, instale o painel na Tela de Início antes de ativar.';
    case 'error':
      return result.message ?? 'Não foi possível ativar as notificações. Tente novamente.';
    default:
      return '';
  }
}

/**
 * Tela "Ativar notificações" (#464): cada pessoa ativa o aviso no próprio
 * aparelho. O backend decide quem pode se inscrever (permissão de atender).
 */
export function NotificationsPage({ onBack }: { onBack: () => void }) {
  const [loading, setLoading] = useState(true);
  const [subscribed, setSubscribed] = useState(false);
  const [supported, setSupported] = useState(true);
  const [serverEnabled, setServerEnabled] = useState(true);
  const [iosInstall, setIosInstall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [waiting, setWaiting] = useState<WaitingExample | null>(null);

  const refresh = useCallback(async () => {
    setIosInstall(requiresIosInstall());
    if (!pushSupported()) {
      setSupported(false);
      setLoading(false);
      return;
    }
    try {
      setSubscribed((await notificationState()) === 'subscribed');
      const config = await loadPushServerConfig();
      setServerEnabled(config.enabled);
    } catch {
      setError('Não foi possível ler o estado das notificações. Tente novamente.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadWaiting = useCallback(async () => {
    try {
      const response = await apiFetch('/api/action-center');
      if (!response.ok) return;
      setWaiting(readWaitingExample(await response.json()));
    } catch {
      // O exemplo é enfeite: sem dado real, o aviso mostra o texto genérico.
    }
  }, []);

  useEffect(() => {
    void refresh();
    void loadWaiting();
  }, [refresh, loadWaiting]);

  async function activate() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await enablePushNotifications();
      if (result.status === 'subscribed') {
        setSubscribed(true);
        setNotice('Notificações ativadas neste aparelho.');
      } else {
        setError(messageFor(result));
        if (result.status === 'denied') setSubscribed(false);
      }
    } catch {
      setError('Não foi possível ativar as notificações. Verifique sua conexão e tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  async function deactivate() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await disablePushNotifications();
      if (result.status === 'error') setError(messageFor(result));
      else {
        setSubscribed(false);
        setNotice('Notificações desativadas neste aparelho.');
      }
    } catch {
      setError('Não foi possível desativar as notificações. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  const activationBlocked = loading || busy || !supported || !serverEnabled || iosInstall;

  return (
    <Page
      title="Ativar notificações"
      description="Receba um aviso no celular quando um cliente esperar por você."
      actions={
        <Button onClick={onBack} type="button">
          Voltar ao painel
        </Button>
      }
    >
      <div className="notifications-layout">
        <section className="notifications-block" aria-labelledby="notifications-iphone">
          <header className="notifications-block-head">
            <div>
              <h2 id="notifications-iphone">No iPhone</h2>
              <p>O iPhone só avisa se o painel estiver na Tela de Início.</p>
            </div>
            <Icon name="phone" />
          </header>
          <ol className="notifications-steps">
            <li>
              <span>
                Abra o painel no <strong>Safari</strong>.
              </span>
            </li>
            <li>
              <span>
                Toque em <strong>Compartilhar</strong> <ShareIcon />
              </span>
            </li>
            <li>
              <span>
                Escolha <strong>Adicionar à Tela de Início</strong> <SquarePlusIcon />
              </span>
            </li>
            <li>
              <span>
                Abra a Pulso pela Tela de Início e toque em <strong>Ativar notificações</strong>.
              </span>
            </li>
          </ol>
        </section>

        <section className="notifications-block" aria-labelledby="notifications-device">
          <header className="notifications-block-head">
            <div>
              <h2 id="notifications-device">Android e computador</h2>
              <p>Funciona direto no navegador.</p>
            </div>
            <BellIcon />
          </header>

          <div className="notifications-state" aria-busy={loading}>
            {subscribed ? (
              <div className="notifications-status">
                <span className="notifications-status-icon" aria-hidden="true">
                  <Icon name="check" />
                </span>
                <div>
                  <strong>Notificações ativadas</strong>
                  <span>Avisamos quando alguém esperar por você.</span>
                </div>
              </div>
            ) : (
              <Button
                variant="primary"
                type="button"
                onClick={() => void activate()}
                disabled={activationBlocked}
              >
                <BellIcon />
                {busy ? 'Ativando…' : 'Ativar notificações'}
              </Button>
            )}
            {subscribed ? (
              <button
                className="notifications-off"
                type="button"
                onClick={() => void deactivate()}
                disabled={busy}
              >
                {busy ? 'Desativando…' : 'Desativar neste aparelho'}
              </button>
            ) : null}
          </div>

          <span className="notifications-eyebrow">Como chega</span>
          <div className="notifications-lock">
            <div className="notifications-preview">
              <img src="/pulso-mark.svg" alt="" width={38} height={38} />
              <div>
                <small>
                  <span>Pulso</span>
                  <span>agora</span>
                </small>
                <strong>
                  {waiting ? `${waiting.name} está esperando você` : 'Aviso de cliente esperando'}
                </strong>
                <span>
                  {waiting ? waiting.detail : 'O nome e o assunto do cliente aparecem aqui.'}
                </span>
              </div>
            </div>
          </div>
          <span className="notifications-hint">
            Toque no aviso para ver: o painel abre direto no cliente.
          </span>

          {!supported ? (
            <p className="notifications-hint" role="status">
              Este navegador não entrega notificação no celular. Use o Chrome no Android ou o Safari
              no iPhone.
            </p>
          ) : null}
          {supported && !serverEnabled ? (
            <p className="notifications-hint" role="status">
              O aviso no celular ainda não foi ligado nesta instalação da Pulso.
            </p>
          ) : null}
          {iosInstall ? (
            <p className="notifications-hint" role="status">
              No iPhone, instale o painel na Tela de Início antes de ativar. O passo a passo está ao
              lado.
            </p>
          ) : null}

          {notice ? (
            <p className="notifications-notice" role="status">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p className="notifications-error" role="alert">
              {error}
            </p>
          ) : null}
        </section>
      </div>
    </Page>
  );
}
