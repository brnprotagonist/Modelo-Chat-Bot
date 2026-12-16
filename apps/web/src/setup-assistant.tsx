import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { apiFetch, readApiError } from './api.js';
import { ConnectReturnPage } from './connect-return.js';
import { panelHref } from './panel-base.js';
import { MissingAssistantQuestions } from './assistant-configurator.js';
import { Button, ConfirmDialog, ErrorState, Page } from './ui/index.js';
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
    trial?: { startedAt?: string | null; active?: boolean; expired?: boolean; exempt?: boolean };
  };
  billingEnabled: boolean;
  missingAssistantQuestions?: string[];
};

const enableAiErrors: Record<string, string> = {
  assistant_not_published: 'Publique o assistente antes de ligar a IA.',
  assistant_not_tested: 'Teste a IA com 3 perguntas antes de ligar.',
  whatsapp_not_connected: 'Conecte o WhatsApp antes de ligar a IA.',
  assistant_incomplete: 'Responda as perguntas obrigatórias do Meu Assistente antes de ligar a IA.',
};

/**
 * Frase do teste grátis no passo Ligar a IA. O teste começa na primeira vez que
 * a IA é ligada, com a cobrança ligada ou desligada; a empresa isenta vê o teste
 * sem prazo e a que está fora do cadastro público não tem teste.
 */
export function aiStartTrialNote(progress: {
  selfService: boolean;
  facts: { trial?: { startedAt?: string | null; exempt?: boolean } };
}): string | null {
  const trial = progress.facts.trial;
  if (trial?.exempt) return 'Teste grátis sem prazo';
  if (!progress.selfService || trial?.startedAt) return null;
  return 'Ao ligar a IA, começa seu teste grátis de 7 dias.';
}

/** A mensagem do erro da ativação: o servidor manda o código, a tela traduz. */
export function enableAiErrorMessage(code: string | null | undefined): string {
  if (code === 'subscription_required') return 'Ative a assinatura antes de ligar a IA.';
  return enableAiErrors[code ?? ''] ?? 'Não foi possível ligar a IA. Tente de novo.';
}

function CheckMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12.5 4.5 4.5L19 6.5" />
    </svg>
  );
}

const confettiColors = [
  'var(--ui-brand)',
  'var(--ui-success)',
  'var(--ui-info)',
  'var(--ui-warning)',
  'var(--ui-danger)',
];

/** Pedacinhos estáveis (sem sorteio): a comemoração é CSS, não biblioteca. */
const confetti = Array.from({ length: 18 }, (_, index) => ({
  key: index,
  style: {
    '--x': `${(index * 37) % 100}%`,
    '--delay': `${(index % 6) * 60}ms`,
    '--dx': `${((index % 5) - 2) * 26}px`,
    '--rot': `${180 + (index % 4) * 90}deg`,
    '--c': confettiColors[index % confettiColors.length],
  } as CSSProperties,
}));

function StepMark({ done }: { done: boolean }) {
  return (
    <span className="ai-step-mark" data-done={done ? 'true' : 'false'} aria-hidden="true">
      {done ? <CheckMark /> : '5'}
    </span>
  );
}

/**
 * O passo "Ligar a IA" dos Primeiros passos, dentro do shell do painel (#401).
 * A confirmação é a caixa do design system; a comemoração acontece no próprio
 * passo, com confete em CSS e um check que pulsa (estático com movimento
 * reduzido). As regras da ativação continuam todas no backend.
 */
export function AiActivationPage() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [loadError, setLoadError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [activated, setActivated] = useState(false);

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

  async function activate() {
    let response: Response;
    try {
      response = await apiFetch('/api/setup-assistant/enable-ai', { method: 'POST' });
    } catch {
      throw new Error(enableAiErrorMessage(null));
    }
    if (response.ok) {
      setActivated(true);
      return;
    }
    throw new Error(enableAiErrorMessage(await readApiError(response)));
  }

  if (!progress) {
    return (
      <Page title="Ligar a IA">
        {loadError ? (
          <ErrorState
            title="Não foi possível carregar o seu progresso"
            description={loadError}
            onRetry={() => void reload()}
          />
        ) : (
          <p className="ai-loading" role="status">
            Carregando os Primeiros passos…
          </p>
        )}
      </Page>
    );
  }

  const ready =
    progress.facts.assistantPublished &&
    progress.facts.questionsTested >= 3 &&
    progress.facts.whatsappConnected &&
    progress.facts.subscriptionAllowsAi &&
    !(progress.missingAssistantQuestions?.length ?? 0);
  const trialNote = aiStartTrialNote(progress);

  if (activated || progress.facts.aiEnabled) {
    return (
      <Page title="IA ligada" description="A IA já responde os novos clientes no WhatsApp.">
        <section className="ai-step" data-state="done">
          <StepMark done />
          <div className="ai-step-body">
            <div className="ai-celebration" data-testid="ai-celebration">
              <span className="ai-confetti" aria-hidden="true">
                {confetti.map((bit) => (
                  <i key={bit.key} style={bit.style} />
                ))}
              </span>
              <span className="ai-celebration-check" aria-hidden="true">
                <CheckMark />
              </span>
              <p className="ai-celebration-text">
                Seus clientes já podem ser atendidos no WhatsApp. A primeira conversa aparece em
                Atendimento.
              </p>
            </div>
            <div className="ai-step-actions">
              <a className="ui-button" data-variant="primary" href={panelHref('/#conversas')}>
                Ver conversas
              </a>
            </div>
          </div>
        </section>
      </Page>
    );
  }

  if (!ready) {
    return (
      <Page title="Ligar a IA">
        <section className="ai-step" data-state="blocked">
          <StepMark done={false} />
          <div className="ai-step-body">
            <p>Antes de ligar a IA, conclua os passos anteriores:</p>
            <ul className="ai-step-list">
              {!progress.facts.assistantPublished ? (
                <li>
                  <a href={panelHref('/#assistente/publicar')}>Publique o assistente.</a>
                </li>
              ) : null}
              {progress.facts.questionsTested < 3 ? (
                <li>
                  <a href={panelHref('/#assistente/testar')}>
                    Teste a IA com 3 perguntas no Meu Assistente.
                  </a>
                </li>
              ) : null}
              {!progress.facts.whatsappConnected ? (
                <li>
                  <a href={panelHref('/#perfil/whatsapp')}>Conecte o WhatsApp.</a>
                </li>
              ) : null}
              {!progress.facts.subscriptionAllowsAi ? (
                <li>
                  <a href={panelHref('/#perfil/assinatura')}>
                    {progress.billingEnabled ? 'Ative a assinatura.' : 'Regularize o teste grátis.'}
                  </a>
                </li>
              ) : null}
            </ul>
            <MissingAssistantQuestions keys={progress.missingAssistantQuestions ?? []} />
          </div>
        </section>
      </Page>
    );
  }

  return (
    <>
      <Page
        title="Ligar a IA"
        description="Falta um passo para a IA atender seus clientes no WhatsApp."
      >
        <section className="ai-step" data-state="current">
          <StepMark done={false} />
          <div className="ai-step-body">
            <p>
              A IA começa a responder seus clientes no WhatsApp. Você pode desligar quando quiser.
            </p>
            {trialNote ? <p>{trialNote}</p> : null}
            <div className="ai-step-actions">
              <Button variant="primary" onClick={() => setConfirming(true)}>
                Ligar a IA
              </Button>
            </div>
          </div>
        </section>
      </Page>
      <ConfirmDialog
        open={confirming}
        title="Ligar a IA agora?"
        text="Ela começa a responder seus clientes no WhatsApp."
        confirmLabel="Ligar a IA"
        cancelLabel="Cancelar"
        onConfirm={activate}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}

/** Volta do provedor de conexão; confirma o fato no backend antes de comemorar. */
export function ConnectReturnRoute({ onContinue }: { onContinue: () => void }) {
  return <ConnectReturnPage onContinue={onContinue} />;
}
