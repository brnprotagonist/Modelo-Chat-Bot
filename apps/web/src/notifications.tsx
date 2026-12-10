import { useCallback, useEffect, useState } from 'react';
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

const IOS_STEPS = [
  'Abra o painel no Safari do iPhone.',
  'Toque em Compartilhar.',
  'Escolha "Adicionar à Tela de Início".',
  'Abra o painel pelo ícone na tela de início.',
  'Toque em "Ativar notificações" e permita o aviso.',
];

/** Sino decorativo: o texto do botão já dá o sentido. */
function BellIcon() {
  return (
    <svg
      className="ui-icon notifications-bell"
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

  useEffect(() => {
    void refresh();
  }, [refresh]);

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
      <div className="notifications-grid">
        <section className="notifications-block" aria-labelledby="notifications-iphone">
          <header className="notifications-block-head">
            <div>
              <h2 id="notifications-iphone">No iPhone</h2>
              <p>iOS 16.4 ou mais recente. O iPhone só avisa com o painel na Tela de Início.</p>
            </div>
            <span className="notifications-block-icon" aria-hidden="true">
              <Icon name="phone" />
            </span>
          </header>
          <ol className="notifications-steps">
            {IOS_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>

        <section className="notifications-block" aria-labelledby="notifications-device">
          <header className="notifications-block-head">
            <div>
              <h2 id="notifications-device">Android e computador</h2>
              <p>Funciona direto no navegador, sem instalar nada.</p>
            </div>
            <span className="notifications-block-icon" aria-hidden="true">
              <BellIcon />
            </span>
          </header>

          <div className="notifications-state" aria-busy={loading}>
            {subscribed ? (
              <>
                <div className="notifications-status">
                  <span className="notifications-status-icon" aria-hidden="true">
                    <Icon name="check" />
                  </span>
                  <div className="notifications-status-copy">
                    <strong>Notificações ativadas</strong>
                    <span>Avisamos quando um cliente espera por você.</span>
                  </div>
                </div>
                <Button type="button" onClick={() => void deactivate()} disabled={busy}>
                  {busy ? 'Desativando…' : 'Desativar neste aparelho'}
                </Button>
              </>
            ) : (
              <>
                <p className="notifications-lead">
                  O aviso chega na hora em que a pendência abre e mais uma vez, 15 minutos depois,
                  se ela continuar aberta.
                </p>
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => void activate()}
                  disabled={activationBlocked}
                >
                  <BellIcon />
                  {busy ? 'Ativando…' : 'Ativar notificações'}
                </Button>
              </>
            )}
          </div>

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

          <div className="notifications-how">
            <span className="notifications-eyebrow">Como chega</span>
            <p className="notifications-hint">
              O aviso mostra o nome do cliente e o assunto que espera por você. Tocar no aviso abre
              o painel direto nesse cliente.
            </p>
          </div>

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
