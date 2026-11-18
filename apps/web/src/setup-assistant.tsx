import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  apiFetch,
  getSessionGeneration,
  loadSetupProgress,
  readApiError,
  startWhatsAppConnection,
  type SetupProgress,
  type SetupStep,
} from './api.js';
import { ConnectReturnPage, connectReturnPath, reserveEmptyMessage } from './connect-return.js';
import { SubscriptionPanel, subscriptionUpdatedEvent } from './subscription-panel.js';
import './setup-assistant.css';

const AssistantSettingsCard = lazy(() =>
  import('./assistant.js').then((module) => ({ default: module.AssistantSettingsCard })),
);

type Trial = {
  startedAt: string | null;
  endsAt: string | null;
  active: boolean;
  expired: boolean;
};

/** O contrato da rota já traz o teste grátis e a flag de cobrança. */
type SetupProgressView = SetupProgress & {
  billingEnabled: boolean;
  facts: SetupProgress['facts'] & { trial: Trial };
};

const billingStages: Array<{ steps: SetupStep[]; label: string }> = [
  { steps: ['explain'], label: '1 Explicar o negócio' },
  { steps: ['test'], label: '2 Testar' },
  { steps: ['subscribe_connect'], label: '3 Assinar e conectar' },
  { steps: ['enable_ai'], label: 'Ligar a IA' },
];

const trialStages: Array<{ steps: SetupStep[]; label: string }> = [
  { steps: ['explain'], label: '1 Explicar o negócio' },
  { steps: ['test'], label: '2 Testar no simulador' },
  { steps: ['subscribe_connect'], label: '3 Conectar o WhatsApp' },
  { steps: ['enable_ai'], label: '4 Ligar a IA' },
];

const trialEndedNotice =
  'Seu teste grátis acabou. A IA e a conexão ficam pausadas até a assinatura.';

const enableAiErrors: Record<string, string> = {
  assistant_not_published: 'Publique o assistente antes de ligar a IA.',
  assistant_not_tested: 'Teste o assistente no simulador antes de ligar a IA.',
  whatsapp_not_connected: 'Conecte o WhatsApp antes de ligar a IA.',
};

function onReturnPath() {
  return window.location.pathname === connectReturnPath;
}

export function SetupAssistant({
  tenantName,
  owner,
  onDone,
}: {
  tenantName: string;
  owner: { name: string | null; email: string };
  onDone: () => void;
}) {
  const [progress, setProgress] = useState<SetupProgressView | null>(null);
  const [returning, setReturning] = useState(onReturnPath);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');

  const leaveReturnPath = useCallback(() => {
    if (onReturnPath()) window.history.replaceState(null, '', '/');
    setReturning(false);
  }, []);

  const reload = useCallback(async () => {
    // Falha de rede não pode virar "setup concluído": o cliente continua no tutorial.
    let next: SetupProgressView | null = null;
    try {
      next = (await loadSetupProgress()) as SetupProgressView | null;
    } catch {
      next = null;
    }
    if (!next) {
      setLoadError('Não foi possível carregar o seu progresso. Verifique sua conexão.');
      return null;
    }
    setLoadError('');
    if (!next.selfService || next.step === 'done') {
      leaveReturnPath();
      onDone();
      return null;
    }
    setProgress(next);
    return next;
  }, [leaveReturnPath, onDone]);

  useEffect(() => {
    void reload();
    const refresh = () => void reload();
    window.addEventListener(subscriptionUpdatedEvent, refresh);
    return () => window.removeEventListener(subscriptionUpdatedEvent, refresh);
  }, [reload]);

  if (!progress)
    return loadError ? (
      <main className="center-card" role="alert">
        <p>{loadError}</p>
        <button className="setup-primary" type="button" onClick={() => void reload()}>
          Tentar de novo
        </button>
      </main>
    ) : (
      <main className="center-card" role="status">
        Carregando painel…
      </main>
    );

  const step = progress.step;
  const billingEnabled = progress.billingEnabled;
  const stages = billingEnabled ? billingStages : trialStages;
  const currentStage = stages.findIndex((stage) => stage.steps.includes(step));

  async function advance(pendingHint: string) {
    setBusy(true);
    setNotice('');
    const next = await reload();
    setBusy(false);
    if (!next) setNotice('Não foi possível atualizar o progresso. Tente de novo.');
    else if (next.step === step) setNotice(pendingHint);
  }

  async function connect() {
    setBusy(true);
    setNotice('');
    const result = await startWhatsAppConnection().catch(() => ({ status: 'failed' as const }));
    if (result.status === 'redirect') return window.location.assign(result.url);
    setBusy(false);
    if (result.status === 'subscription_required') {
      await reload();
      setNotice(billingEnabled ? 'Ative a assinatura para conectar o WhatsApp.' : trialEndedNotice);
      return;
    }
    setNotice(
      result.status === 'reserve_empty'
        ? reserveEmptyMessage
        : 'Não foi possível abrir a conexão. Tente de novo.',
    );
  }

  async function enableAi() {
    setBusy(true);
    setNotice('');
    try {
      const response = await apiFetch('/api/setup-assistant/enable-ai', { method: 'POST' });
      if (response.ok) return onDone();
      const code = await readApiError(response);
      setNotice(
        code === 'subscription_required'
          ? billingEnabled
            ? 'Ative a assinatura antes de ligar a IA.'
            : trialEndedNotice
          : (enableAiErrors[code ?? ''] ?? 'Não foi possível ligar a IA. Tente de novo.'),
      );
      await reload();
    } catch {
      setNotice('Não foi possível ligar a IA. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="setup-page">
      <header className="setup-header">
        <span className="brand-wordmark" role="img" aria-label="Pulso" />
        <span className="setup-company">{tenantName}</span>
      </header>
      <ol className="setup-progress" aria-label="Progresso da configuração">
        {stages.map((stage, index) => (
          <li
            key={stage.label}
            className={
              index < currentStage ? 'is-complete' : index === currentStage ? 'is-current' : ''
            }
            aria-current={index === currentStage ? 'step' : undefined}
          >
            {stage.label}
          </li>
        ))}
      </ol>

      {returning ? (
        <ConnectReturnPage
          onContinue={() => {
            leaveReturnPath();
            void reload();
          }}
        />
      ) : step === 'explain' || step === 'test' ? (
        <section className="setup-step" aria-labelledby="setup-step-title">
          <h1 id="setup-step-title">
            {step === 'explain' ? 'Explique o seu negócio' : 'Teste o seu assistente'}
          </h1>
          <p>
            {step === 'explain'
              ? 'Conte o que você vende e como atende. Quando estiver bom, publique o assistente.'
              : 'Converse com o assistente no simulador, como se fosse um cliente. Aqui é o teste: nada é enviado pelo WhatsApp.'}
          </p>
          <Suspense fallback={<p role="status">Carregando o Meu Assistente…</p>}>
            <AssistantSettingsCard key={getSessionGeneration()} />
          </Suspense>
          {notice ? <p role="status">{notice}</p> : null}
          <button
            className="setup-primary"
            type="button"
            disabled={busy}
            onClick={() =>
              advance(
                step === 'explain'
                  ? 'Publique o assistente para continuar.'
                  : 'Faça um teste no simulador para continuar.',
              )
            }
          >
            Continuar
          </button>
        </section>
      ) : step === 'subscribe_connect' ? (
        <section className="setup-step" aria-labelledby="setup-step-title">
          <h1 id="setup-step-title">
            {progress.billingEnabled ? 'Assine e conecte o WhatsApp' : 'Conecte o WhatsApp'}
          </h1>
          <p>A conexão abre nesta mesma aba e leva poucos minutos. O passo a passo:</p>
          <ol className="setup-walkthrough">
            <li>Entre com o Facebook da empresa.</li>
            <li>Informe o número do WhatsApp Business.</li>
            <li>Leia o QR code no app do WhatsApp Business.</li>
            <li>Escolha “Não compartilhar conversas”.</li>
            <li>Toque em Concluir para voltar ao painel.</li>
          </ol>
          {progress.billingEnabled ? (
            progress.facts.subscriptionActive ? (
              <>
                {notice ? <p role="status">{notice}</p> : null}
                <button className="setup-primary" type="button" disabled={busy} onClick={connect}>
                  {busy ? 'Abrindo…' : 'Conectar WhatsApp'}
                </button>
              </>
            ) : (
              <>
                <p>Antes de conectar, ative a assinatura.</p>
                <SubscriptionPanel
                  defaultCustomer={{ name: owner.name ?? '', email: owner.email }}
                />
                {notice ? <p role="status">{notice}</p> : null}
                <button
                  className="setup-secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => advance('A assinatura ainda não está ativa.')}
                >
                  Já paguei, continuar
                </button>
              </>
            )
          ) : (
            <>
              {notice ? <p role="status">{notice}</p> : null}
              <button className="setup-primary" type="button" disabled={busy} onClick={connect}>
                {busy ? 'Abrindo…' : 'Conectar WhatsApp'}
              </button>
            </>
          )}
        </section>
      ) : (
        <section className="setup-step" aria-labelledby="setup-step-title">
          <h1 id="setup-step-title">Ligar a IA</h1>
          <p>
            Está tudo pronto. Depois de ligada, a IA responde só as mensagens que chegarem a partir
            de agora.
          </p>
          {!progress.billingEnabled ? (
            <p>Ao ligar a IA, começa seu teste grátis de 7 dias.</p>
          ) : null}
          {notice ? <p role="status">{notice}</p> : null}
          <button className="setup-primary" type="button" disabled={busy} onClick={enableAi}>
            {busy ? 'Ligando…' : 'Ligar a IA'}
          </button>
        </section>
      )}
    </main>
  );
}
