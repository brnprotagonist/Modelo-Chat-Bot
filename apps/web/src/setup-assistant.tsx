import { useCallback, useEffect, useState } from 'react';
import { apiFetch, readApiError } from './api.js';
import { ConnectReturnPage } from './connect-return.js';
import './setup-assistant.css';

type Progress = {
  selfService: boolean;
  step:
    | 'explain'
    | 'test'
    | 'publish'
    | 'subscribe_connect'
    | 'enable_ai'
    | 'first_conversation'
    | 'done';
  facts: {
    assistantPublished: boolean;
    questionsTested: number;
    subscriptionAllowsAi: boolean;
    whatsappConnected: boolean;
    aiEnabled: boolean;
    firstConversation: boolean;
  };
  billingEnabled: boolean;
};

const enableAiErrors: Record<string, string> = {
  assistant_not_published: 'Publique o assistente antes de ligar a IA.',
  assistant_not_tested: 'Teste a IA com 3 perguntas antes de ligar.',
  whatsapp_not_connected: 'Conecte o WhatsApp antes de ligar a IA.',
};

/**
 * Página real do passo "Ligar a IA" dos Primeiros passos. Não é mais o portão
 * do painel: a empresa nova entra direto no painel e só chega aqui pelo passo.
 */
export function AiActivationPage({ onDone }: { onDone: () => void }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setLoadError('');
    try {
      const response = await apiFetch('/api/setup-assistant');
      if (!response.ok) throw new Error('setup_progress_unavailable');
      setProgress((await response.json()) as Progress);
    } catch {
      setLoadError('Não foi possível carregar o seu progresso. Verifique sua conexão.');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function enableAi() {
    setBusy(true);
    setNotice('');
    try {
      const response = await apiFetch('/api/setup-assistant/enable-ai', { method: 'POST' });
      if (response.ok) {
        onDone();
        return;
      }
      const code = await readApiError(response);
      setNotice(
        code === 'subscription_required'
          ? 'Ative a assinatura antes de ligar a IA.'
          : (enableAiErrors[code ?? ''] ?? 'Não foi possível ligar a IA. Tente de novo.'),
      );
      await reload();
    } catch {
      setNotice('Não foi possível ligar a IA. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  if (!progress) {
    return (
      <main className="center-card" role={loadError ? 'alert' : 'status'}>
        <p>{loadError || 'Carregando os Primeiros passos…'}</p>
        {loadError ? (
          <button className="setup-primary" type="button" onClick={() => void reload()}>
            Tentar de novo
          </button>
        ) : null}
      </main>
    );
  }

  const ready =
    progress.facts.assistantPublished &&
    progress.facts.questionsTested >= 3 &&
    progress.facts.whatsappConnected &&
    progress.facts.subscriptionAllowsAi;

  return (
    <main className="setup-page">
      <header className="setup-header">
        <a className="setup-brand" href="/#hoje" aria-label="Voltar ao painel">
          <span className="brand-wordmark" role="img" aria-label="Pulso" />
        </a>
        <a className="setup-secondary setup-back" href="/#hoje">
          Voltar ao painel
        </a>
      </header>
      <section className="setup-step" aria-labelledby="enable-ai-title">
        <h1 id="enable-ai-title">{progress.facts.aiEnabled ? 'A IA está ligada' : 'Ligar a IA'}</h1>
        {progress.facts.aiEnabled ? (
          <>
            <p>A IA já responde os novos clientes no WhatsApp.</p>
            <button className="setup-primary" type="button" onClick={onDone}>
              Ir para o painel
            </button>
          </>
        ) : !ready ? (
          <>
            <p>Antes de ligar a IA, conclua os passos anteriores:</p>
            <ul className="setup-walkthrough">
              {!progress.facts.assistantPublished ? <li>Publique o assistente.</li> : null}
              {progress.facts.questionsTested < 3 ? (
                <li>Teste a IA com 3 perguntas no Meu Assistente.</li>
              ) : null}
              {!progress.facts.whatsappConnected ? <li>Conecte o WhatsApp.</li> : null}
              {!progress.facts.subscriptionAllowsAi ? (
                <li>
                  {progress.billingEnabled ? 'Ative a assinatura.' : 'Regularize o teste grátis.'}
                </li>
              ) : null}
            </ul>
            <a className="setup-primary setup-link" href="/#assistente">
              Voltar aos Primeiros passos
            </a>
          </>
        ) : (
          <>
            <p>
              Está tudo pronto. Depois de ligada, a IA responde só as mensagens que chegarem a
              partir de agora.
            </p>
            {!progress.billingEnabled ? (
              <p>Ao ligar a IA, começa seu teste grátis de 7 dias.</p>
            ) : null}
            {notice ? <p role="status">{notice}</p> : null}
            <button className="setup-primary" type="button" disabled={busy} onClick={enableAi}>
              {busy ? 'Ligando…' : 'Ligar a IA'}
            </button>
          </>
        )}
      </section>
    </main>
  );
}

/** Volta do provedor de conexão; confirma o fato no backend antes de comemorar. */
export function ConnectReturnRoute({ onContinue }: { onContinue: () => void }) {
  return (
    <main className="setup-page">
      <ConnectReturnPage onContinue={onContinue} />
    </main>
  );
}
