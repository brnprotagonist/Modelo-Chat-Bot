import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch } from './api.js';

export function CreateAccountPage({
  onReady,
  onLogin,
}: {
  onReady(): Promise<boolean>;
  onLogin(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFeedback('');
    try {
      const result = await apiFetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          email: form.get('email'),
          password: form.get('password'),
        }),
      });
      if (!result.ok) {
        setFeedback(
          'Não foi possível criar a conta. Se você já tem acesso, entre ou recupere sua senha.',
        );
        return;
      }
      if (!(await onReady()))
        setFeedback('Conta criada. Verifique seu e-mail e entre para continuar.');
    } catch {
      setFeedback('Não foi possível conectar. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-card">
        <span className="brand-wordmark" role="img" aria-label="Pulso" />
        <h1>Criar minha conta</h1>
        <p>Depois, conecte sua empresa e seu WhatsApp Business.</p>
        <form onSubmit={submit}>
          <label>
            Seu nome
            <input name="name" autoComplete="name" required minLength={2} maxLength={160} />
          </label>
          <label>
            E-mail
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label>
            Senha
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
            />
          </label>
          {feedback && <p role="status">{feedback}</p>}
          <button disabled={busy}>{busy ? 'Criando…' : 'Criar conta'}</button>
          <button className="auth-link" type="button" onClick={onLogin}>
            Já tenho conta
          </button>
        </form>
      </section>
    </main>
  );
}

export function CreateCompanyPage({ onReady }: { onReady(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name');
    setBusy(true);
    setFeedback('');
    try {
      const response = await apiFetch(
        '/api/onboarding/company',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name }),
        },
        { supportTenantId: null },
      );
      if (!response.ok) {
        const result = (await response.json()) as { error?: string };
        setFeedback(
          result.error === 'invitation_pending'
            ? 'Você já tem um convite de equipe. Abra o link recebido por e-mail para entrar na empresa correta.'
            : result.error === 'membership_revoked'
              ? 'Seu acesso anterior foi revogado. Entre em contato com o proprietário da empresa.'
              : 'Não foi possível cadastrar a empresa. Tente novamente.',
        );
        return;
      }
      await onReady();
    } catch {
      setFeedback(
        'Não foi possível confirmar o cadastro. Tente novamente; a mesma conta não criará outra empresa.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-card">
        <span className="brand-wordmark" role="img" aria-label="Pulso" />
        <h1>Cadastre sua empresa</h1>
        <p>Serviços, preços e regras serão configurados conversando com o Meu Assistente.</p>
        <form onSubmit={submit}>
          <label>
            Nome da empresa
            <input name="name" required minLength={2} maxLength={160} autoComplete="organization" />
          </label>
          {feedback && <p role="alert">{feedback}</p>}
          <button disabled={busy}>{busy ? 'Salvando…' : 'Continuar'}</button>
        </form>
      </section>
    </main>
  );
}

type Status = {
  connectionState: string;
  displayPhoneNumber: string | null;
  aiEnabled: boolean;
  assistantReady: boolean;
  syncState: 'NOT_STARTED' | 'PENDING' | 'COMPLETE' | 'DECLINED' | 'NEEDS_ATTENTION';
  syncProgress: number;
  syncCanStart: boolean;
};
type Setup = { status: Status | null; connectionAvailable: boolean; runtimeReady: boolean };
type FacebookSdk = {
  init(input: Record<string, unknown>): void;
  login(
    callback: (result: { authResponse?: { code?: string } }) => void,
    options: Record<string, unknown>,
  ): void;
};
type FacebookWindow = Window & { FB?: FacebookSdk };

async function loadFacebookSdk(): Promise<FacebookSdk> {
  const target = window as FacebookWindow;
  if (target.FB) return target.FB;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/pt_BR/sdk.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('sdk_unavailable'));
    };
    document.head.append(script);
  });
  if (!target.FB) throw new Error('sdk_unavailable');
  return target.FB;
}

export function CompanySetupCard({ onActivated }: { onActivated(): Promise<void> }) {
  const connectionCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => connectionCleanup.current?.(), []);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(false);
  const [facebook, setFacebook] = useState<FacebookSdk | null>(null);
  const [attempt, setAttempt] = useState<{
    state: string;
    appId: string;
    configId: string;
    graphApiVersion: string;
  } | null>(null);
  async function refresh() {
    const response = await apiFetch('/api/onboarding');
    if (!response.ok) throw new Error('setup_unavailable');
    const value = (await response.json()) as Setup;
    setSetup(value);
  }
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch('/api/onboarding', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('setup_unavailable');
        const value = (await response.json()) as Setup;
        if (!controller.signal.aborted) setSetup(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFeedback('Não foi possível carregar as etapas. Atualize as verificações.');
      });
    return () => controller.abort();
  }, []);

  async function cancelAttempt(state: string) {
    const response = await apiFetch('/api/onboarding/connection/cancel', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state }),
    });
    if (!response.ok) throw new Error('cancellation_unconfirmed');
  }

  async function prepare() {
    setBusy(true);
    setFeedback('');
    let preparedState: string | undefined;
    try {
      const sdk = await loadFacebookSdk();
      const response = await apiFetch('/api/onboarding/connection/start', { method: 'POST' });
      if (!response.ok) throw new Error('setup_unavailable');
      const value = (await response.json()) as NonNullable<typeof attempt>;
      preparedState = value.state;
      sdk.init({ appId: value.appId, version: value.graphApiVersion, cookie: false, xfbml: false });
      setFacebook(sdk);
      setAttempt(value);
    } catch {
      if (preparedState) await cancelAttempt(preparedState).catch(() => {});
      setFeedback(
        'A conexão não está disponível agora. Atualize as verificações e tente novamente.',
      );
    } finally {
      setBusy(false);
    }
  }

  function connect() {
    if (!facebook || !attempt) return;
    connectionCleanup.current?.();
    let active = true;
    const controller = new AbortController();
    setBusy(true);
    setFeedback('');
    let code: string | undefined;
    let assets: { wabaId: string; phoneNumberId?: string } | undefined;
    let finishing = false;
    const timer = window.setTimeout(
      () => finish('A autorização expirou. Prepare uma nova conexão.'),
      5 * 60_000,
    );
    function cleanup() {
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
    }
    connectionCleanup.current = () => {
      active = false;
      controller.abort();
      cleanup();
    };
    function finish(message: string) {
      cleanup();
      if (!active) return;
      active = false;
      void (finishing ? Promise.resolve() : cancelAttempt(attempt!.state))
        .then(() => setFeedback(message))
        .catch(() =>
          setFeedback('Não foi possível confirmar o cancelamento. Atualize as verificações.'),
        )
        .finally(() => {
          setBusy(false);
          setAttempt(null);
        });
    }
    async function complete() {
      if (!active || !code || !assets || finishing) return;
      finishing = true;
      cleanup();
      try {
        const response = await apiFetch('/api/onboarding/connection/complete', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...assets, code, state: attempt!.state }),
        });
        if (!response.ok) {
          const value = (await response.json()) as { error?: string };
          finish(
            value.error === 'coexistence_required'
              ? 'Não foi confirmada a coexistência. Seu número não será migrado para uso exclusivo da API.'
              : 'Não foi possível confirmar a conexão. Prepare uma nova tentativa.',
          );
          return;
        }
        finish('WhatsApp conectado com coexistência. A IA continua desativada até você ativá-la.');
        await refresh();
      } catch {
        finish(
          'Não foi possível confirmar o resultado. Atualize as verificações antes de tentar novamente.',
        );
      }
    }
    function receive(event: MessageEvent) {
      if (!['https://www.facebook.com', 'https://web.facebook.com'].includes(event.origin)) return;
      let data: unknown = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== 'object') return;
      const payload = data as {
        type?: string;
        event?: string;
        data?: { waba_id?: string; phone_number_id?: string };
      };
      if (payload.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (payload.event === 'CANCEL' || payload.event === 'ERROR') {
        finish('Conexão não concluída. Você pode tentar novamente.');
        return;
      }
      if (
        ['FINISH', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'].includes(payload.event ?? '') &&
        /^\d+$/.test(payload.data?.waba_id ?? '') &&
        (payload.data?.phone_number_id === undefined || /^\d+$/.test(payload.data.phone_number_id))
      ) {
        assets = {
          wabaId: payload.data!.waba_id!,
          ...(payload.data?.phone_number_id ? { phoneNumberId: payload.data.phone_number_id } : {}),
        };
        void complete();
      }
    }
    window.addEventListener('message', receive);
    try {
      // The Meta configuration must enable the current coexistence product; server verification is authoritative.
      facebook.login(
        (result) => {
          code = result.authResponse?.code;
          if (!code) finish('Autorização cancelada.');
          else void complete();
        },
        {
          config_id: attempt.configId,
          response_type: 'code',
          override_default_response_type: true,
          extras: { featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
        },
      );
    } catch {
      finish(
        'Não foi possível abrir a autorização. Confira se o navegador permite a janela da Meta.',
      );
    }
  }

  async function activate() {
    setBusy(true);
    setFeedback('');
    try {
      const response = await apiFetch('/api/onboarding/activate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: confirmation }),
      });
      if (!response.ok) {
        setFeedback(
          'A configuração ainda não está pronta para ativação. Atualize as verificações.',
        );
        return;
      }
      await onActivated();
    } catch {
      setFeedback('Não foi possível confirmar a ativação. Atualize as verificações.');
    } finally {
      setBusy(false);
    }
  }
  const connected = setup?.status?.connectionState === 'CONNECTED';
  const synchronized =
    setup?.status?.syncState === 'COMPLETE' || setup?.status?.syncState === 'DECLINED';
  if (setup?.status?.aiEnabled)
    return (
      <section className="settings-card company-setup">
        <span className="eyebrow">WhatsApp Business coexistente</span>
        <h2>Atendimento da IA ativo</h2>
        <p>Número conectado: {setup.status.displayPhoneNumber}</p>
        <p>
          Para recuperar a conexão, pause a IA e autorize novamente o mesmo número. Um envio já
          iniciado pode terminar.
        </p>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setFeedback('');
            void apiFetch('/api/onboarding/pause', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ confirm: true }),
            })
              .then(async (response) => {
                if (!response.ok) throw new Error('pause_failed');
                await refresh();
                await onActivated();
              })
              .catch(() =>
                setFeedback('Não foi possível confirmar a pausa. Atualize as verificações.'),
              )
              .finally(() => setBusy(false));
          }}
        >
          Pausar IA e preparar reconexão
        </button>
        {feedback && <p role="status">{feedback}</p>}
      </section>
    );
  return (
    <section className="settings-card company-setup" aria-labelledby="company-setup-title">
      <span className="eyebrow">Primeiros passos</span>
      <h2 id="company-setup-title">Prepare sua empresa para atender</h2>
      <ol>
        <li>
          <strong>Empresa cadastrada</strong>
        </li>
        <li>
          <strong>Conecte seu WhatsApp Business</strong>
          <p>
            {connected
              ? `Conectado: ${setup?.status?.displayPhoneNumber}`
              : 'Mantenha o aplicativo Business e conecte a Pulso ao mesmo número.'}
          </p>
          {!setup?.connectionAvailable && setup && (
            <p>A conexão oficial está aguardando habilitação pela Pulso.</p>
          )}
          {!connected && (
            <button
              type="button"
              disabled={busy || !setup?.connectionAvailable}
              onClick={() => (attempt ? connect() : void prepare())}
            >
              {busy ? 'Aguarde…' : attempt ? 'Continuar na Meta' : 'Preparar conexão'}
            </button>
          )}
          {!connected && attempt && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void cancelAttempt(attempt.state)
                  .then(() => {
                    setAttempt(null);
                    setFeedback('Autorização cancelada. Você pode preparar uma nova conexão.');
                  })
                  .catch(() =>
                    setFeedback(
                      'Não foi possível confirmar o cancelamento. Atualize as verificações.',
                    ),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              Cancelar preparação
            </button>
          )}
          <p>
            A Meta prepara contatos e histórico autorizado para concluir a conexão. Nesta versão,
            mensagens antigas não são importadas nem usadas para configurar a IA.
          </p>
          {connected && (
            <>
              <p role="status">
                {setup?.status?.syncState === 'COMPLETE'
                  ? 'Preparação da conexão concluída.'
                  : setup?.status?.syncState === 'DECLINED'
                    ? 'Conexão preparada. Você não compartilhou o histórico.'
                    : setup?.status?.syncState === 'NEEDS_ATTENTION'
                      ? 'Não foi possível confirmar a preparação da conexão. A IA permanece pausada. Não repetiremos solicitações incertas automaticamente; revise a conexão com o suporte.'
                      : `Preparando a conexão${setup?.status?.syncProgress ? `: ${setup.status.syncProgress}%` : ''}. Mantenha o WhatsApp Business aberto no celular e atualize as verificações.`}
              </p>
              {setup?.status?.syncCanStart && (
                <button
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    setFeedback('');
                    void apiFetch('/api/onboarding/synchronization', { method: 'POST' })
                      .then(async (response) => {
                        if (!response.ok) throw new Error('sync_unavailable');
                        await refresh();
                      })
                      .catch(() =>
                        setFeedback(
                          'Não foi possível confirmar a preparação. Atualize as verificações.',
                        ),
                      )
                      .finally(() => setBusy(false));
                  }}
                >
                  Continuar preparação da conexão
                </button>
              )}
            </>
          )}
        </li>
        <li>
          <strong>Configure e teste no Meu Assistente</strong>
          <p>
            Cadastre seus serviços, preços e regras pelo Meu Assistente e teste no simulador.
            Depois, atualize as verificações aqui.
          </p>
          <p>
            {setup?.status?.assistantReady
              ? 'Configuração publicada encontrada.'
              : 'Ainda falta uma configuração publicada.'}
          </p>
        </li>
        <li>
          <strong>Ative quando estiver pronto</strong>
          <p>Conectar o WhatsApp não liga o atendimento automático.</p>
          {setup && !setup.runtimeReady && (
            <p>O atendimento está aguardando a preparação técnica pela Pulso.</p>
          )}
          <label>
            <input
              type="checkbox"
              checked={confirmation}
              onChange={(event) => setConfirmation(event.target.checked)}
            />
            Revisei a configuração, fiz o teste e quero ativar a IA.
          </label>
          <button
            type="button"
            disabled={
              busy ||
              !confirmation ||
              !connected ||
              !synchronized ||
              !setup?.status?.assistantReady ||
              !setup.runtimeReady
            }
            onClick={() => void activate()}
          >
            Ativar atendimento da IA
          </button>
        </li>
      </ol>
      <button
        className="secondary"
        type="button"
        disabled={busy}
        onClick={() => {
          setFeedback('');
          void refresh().catch(() => setFeedback('Não foi possível atualizar as verificações.'));
        }}
      >
        Atualizar verificações
      </button>
      {feedback && <p role="status">{feedback}</p>}
    </section>
  );
}
