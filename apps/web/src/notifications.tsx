import { useCallback, useEffect, useState } from 'react';
import { apiFetch, sendTestPushNotification } from './api.js';
import { Button, Icon, Page } from './ui/index.js';
import {
  currentPushPlatform,
  disablePushNotifications,
  enablePushNotifications,
  isStandaloneDisplay,
  loadPushServerConfig,
  notificationState,
  pushSupported,
  type PushPlatform,
  type PushSetupResult,
} from './notifications-client.js';
import {
  androidDeniedGuideSteps,
  androidHomeGuideSteps,
  iosSafariGuideSteps,
  iosStandaloneGuideSteps,
  NotificationWalkthrough,
  trySharePanel,
  type NotificationGuideStep,
} from './notifications-walkthrough.js';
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

/** O exemplo do aviso usa o cliente real que está esperando agora. */
const exampleDetails = {
  quote: 'Aguardando o valor do orçamento',
  payment: 'Comprovante para conferir',
} as const;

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
    if (name) return { name, detail: exampleDetails.quote };
  }
  const payment = body.paymentsAwaitingVerification?.items?.[0];
  if (payment) {
    const name = payment.contact?.name?.trim();
    if (name) return { name, detail: exampleDetails.payment };
  }
  return null;
}

function messageFor(result: PushSetupResult): string {
  switch (result.status) {
    case 'denied':
      return 'O navegador bloqueou as notificações. Libere o aviso nas configurações do aparelho e tente de novo.';
    case 'unsupported':
      return 'Este navegador não entrega notificação neste aparelho.';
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

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

function isIosInstall(
  platform: PushPlatform,
): platform is 'ios-safari' | 'ios-chrome' | 'ios-other-browser' {
  return platform === 'ios-safari' || platform === 'ios-chrome' || platform === 'ios-other-browser';
}

/**
 * Tela "Ativar notificações" (#464, #515, #516): cada pessoa ativa o aviso no
 * próprio aparelho, sem escolher o aparelho. No iPhone/iPad em aba, tocar
 * abre o passo a passo de instalar pelo ícone; aberto pelo ícone, o passo
 * final pede a permissão. No Android e no computador a permissão vem direto
 * do botão; no Android, uma ação opcional coloca o ícone na tela inicial.
 */
export function NotificationsPage({ onBack }: { onBack: () => void }) {
  const [loading, setLoading] = useState(true);
  const [subscribed, setSubscribed] = useState(false);
  const [supported, setSupported] = useState(true);
  const [serverEnabled, setServerEnabled] = useState(true);
  const [platform, setPlatform] = useState<PushPlatform>(() => currentPushPlatform());
  const [standalone, setStandalone] = useState(() => isStandaloneDisplay());
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [homeDismissed, setHomeDismissed] = useState(false);
  const [homeGuide, setHomeGuide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [guideSteps, setGuideSteps] = useState<NotificationGuideStep[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [waiting, setWaiting] = useState<WaitingExample | null>(null);

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setHomeDismissed(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const refresh = useCallback(async () => {
    setPlatform(currentPushPlatform());
    setStandalone(isStandaloneDisplay());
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

  /** Pede a permissão e inscreve este aparelho; `true` quando ativou. */
  const subscribe = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await enablePushNotifications();
      if (result.status === 'subscribed') {
        setSubscribed(true);
        setNotice('Notificações ativadas neste aparelho.');
        return true;
      }
      setError(messageFor(result));
      const detected = currentPushPlatform();
      setPlatform(detected);
      if (result.status === 'denied') {
        setSubscribed(false);
        if (detected === 'android') setGuideSteps(androidDeniedGuideSteps());
      }
      if (result.status === 'ios_install_required' && isIosInstall(detected)) {
        setGuideSteps(iosSafariGuideSteps(false, detected));
      }
      return false;
    } catch {
      setError('Não foi possível ativar as notificações. Verifique sua conexão e tente novamente.');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  async function activate() {
    if (busy) return;
    setError('');
    setNotice('');
    const detected = currentPushPlatform();
    setPlatform(detected);
    setStandalone(isStandaloneDisplay());
    if (isIosInstall(detected)) {
      // O passo a passo aparece antes da folha: ela só devolve a promessa ao
      // fechar, e nem toda folha aberta pelo site traz "Adicionar à Tela de
      // Início". O passo Compartilhar fica para quem precisar reabrir.
      setGuideSteps(iosSafariGuideSteps(false, detected));
      void trySharePanel();
      return;
    }
    if (detected === 'ios-standalone') {
      setGuideSteps(iosStandaloneGuideSteps());
      return;
    }
    await subscribe();
  }

  async function putOnHomeScreen() {
    if (installPrompt) {
      const prompt = installPrompt;
      setInstallPrompt(null);
      setHomeDismissed(true);
      try {
        await prompt.prompt();
        await prompt.userChoice;
      } catch {
        // O navegador recusou o aviso nativo; o passo a passo manual segue disponível em nova visita.
      }
      return;
    }
    setHomeGuide(true);
    setGuideSteps(androidHomeGuideSteps());
  }

  async function activateFromGuide() {
    await subscribe();
    setGuideSteps(null);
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

  async function sendTest() {
    if (testBusy) return;
    setTestBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await sendTestPushNotification();
      if (result.status === 'sent') setNotice('Enviada. Olhe a tela de bloqueio.');
      else setError(result.message);
    } catch {
      setError('O envio não saiu. Tente de novo.');
    } finally {
      setTestBusy(false);
    }
  }

  const iosInstall = isIosInstall(platform);
  const activationBlocked = loading || busy || (!iosInstall && (!supported || !serverEnabled));
  const showHomeAction = subscribed && platform === 'android' && !standalone && !homeDismissed;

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
        <section className="notifications-block" aria-labelledby="notifications-device">
          <header className="notifications-block-head">
            <div>
              <h2 id="notifications-device">Neste aparelho</h2>
            </div>
            <BellIcon />
          </header>

          <div className="notifications-state" aria-busy={loading}>
            {subscribed ? (
              <>
                <div className="notifications-status">
                  <span className="notifications-status-icon" aria-hidden="true">
                    <Icon name="check" />
                  </span>
                  <div>
                    <strong>Notificações ativadas</strong>
                    <span>Avisamos quando alguém esperar por você.</span>
                  </div>
                </div>
                <Button type="button" onClick={() => void sendTest()} disabled={testBusy || busy}>
                  {testBusy ? 'Enviando…' : 'Enviar notificação de teste'}
                </Button>
                {showHomeAction ? (
                  <Button type="button" onClick={() => void putOnHomeScreen()}>
                    Colocar na tela inicial
                  </Button>
                ) : null}
              </>
            ) : (
              <span data-notif-guide="activate">
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => void activate()}
                  disabled={activationBlocked}
                >
                  <BellIcon />
                  {busy ? 'Ativando…' : 'Ativar notificações'}
                </Button>
              </span>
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

          {!supported && !iosInstall ? (
            <p className="notifications-hint" role="status">
              Este navegador não entrega notificação neste aparelho.
            </p>
          ) : null}
          {supported && !serverEnabled && !iosInstall ? (
            <p className="notifications-hint" role="status">
              O aviso no celular ainda não foi ligado nesta instalação da Pulso.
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

      {guideSteps ? (
        <NotificationWalkthrough
          steps={guideSteps}
          busy={busy}
          onClose={() => {
            setGuideSteps(null);
            if (homeGuide) {
              setHomeGuide(false);
              setHomeDismissed(true);
            }
          }}
          onAction={() => void activateFromGuide()}
        />
      ) : null}
    </Page>
  );
}
