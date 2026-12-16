import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { apiFetch, type CompanyProfile, type WhatsAppConnectionState } from './api.js';
import { connectionView } from './company-profile-tabs.js';
import { panelHref, panelPathname } from './panel-base.js';
import { subscriptionUpdatedEvent } from './subscription-panel.js';
import { Badge, Button, Skeleton } from './ui/index.js';
import './first-steps.css';

export const firstStepsReopenEvent = 'pulso:first-steps-reopen';
const testedQuestionsRequired = 3;

/**
 * Etapa 1 concluída só sem perguntas obrigatórias em aberto: a mesma lista
 * que trava o botão Publicar. O servidor calcula o fato `assistantExplained`
 * com este mesmo critério, então a tela de etapas e a lista de Primeiros
 * passos concluem a etapa juntas.
 */
export function assistantConversationDone(missing: readonly string[] | undefined | null): boolean {
  return missing != null && missing.length === 0;
}

/** Espera no máximo `ms`; vencido o prazo, devolve `null` sem cancelar o resto. */
export async function promiseWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export const resumeProgressTimeoutMs = 3000;

/**
 * O passo do WhatsApp lê o fato do backend. O estado do canal vem do Perfil da
 * empresa uma vez por carga, só para explicar o "Reconectar" quando caiu.
 */
let connectionStatePromise: Promise<WhatsAppConnectionState | null> | null = null;
function loadConnectionState(): Promise<WhatsAppConnectionState | null> {
  connectionStatePromise ??= apiFetch('/api/company-profile')
    .then(async (response) => {
      if (!response.ok) return null;
      const profile = (await response.json()) as { whatsapp?: CompanyProfile['whatsapp'] };
      return profile.whatsapp ? connectionView(profile.whatsapp).state : null;
    })
    .catch(() => null);
  return connectionStatePromise;
}

type SetupStep =
  | 'explain'
  | 'test'
  | 'publish'
  | 'subscribe_connect'
  | 'enable_ai'
  | 'first_conversation'
  | 'done';

type Facts = {
  assistantExplained: boolean;
  assistantPublished: boolean;
  questionsTested: number;
  simulatorTested: boolean;
  subscriptionActive: boolean;
  subscriptionAllowsAi: boolean;
  whatsappConnected: boolean;
  aiEnabled: boolean;
  firstConversation: boolean;
};

type Progress = {
  selfService: boolean;
  step: SetupStep;
  facts: Facts;
  billingEnabled: boolean;
};

type Celebration = { kind: 'publish' | 'conversation'; message: string };

type StoreState = {
  status: 'loading' | 'ready' | 'hidden' | 'error';
  progress: Progress | null;
  error: string;
  celebration: Celebration | null;
  reopened: boolean;
};

type Listener = () => void;

const listeners = new Set<Listener>();
let state: StoreState = {
  status: 'loading',
  progress: null,
  error: '',
  celebration: null,
  reopened: false,
};
let previousProgress: Progress | null = null;
let inFlight = false;
let rerun = false;
let timer: number | null = null;
let celebrationTimer: number | null = null;

function publish(next: Partial<StoreState>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

let progressInFlight: Promise<Progress> | null = null;
let successfulProgressLoads = 0;
// A retomada ao entrar no painel usa a mesma carga inicial do tutorial: quem
// assina primeiro publica o estado (inclusive o erro) e a montagem seguinte
// não gasta uma segunda leitura nem esconde a falha atrás de um sucesso.
let resumeLoadedProgress = false;

export function loadProgress(): Promise<Progress> {
  if (!progressInFlight) {
    progressInFlight = apiFetch('/api/setup-assistant')
      .then(async (response) => {
        if (response.status === 403)
          throw Object.assign(new Error('forbidden'), { forbidden: true });
        if (!response.ok) throw new Error('setup_progress_unavailable');
        return (await response.json()) as Progress;
      })
      .finally(() => {
        progressInFlight = null;
      });
  }
  return progressInFlight;
}

/**
 * Carga inicial compartilhada com a retomada do passo atual: devolve o
 * progresso só quando esta leitura teve sucesso. A falha fica publicada no
 * estado do tutorial, sem uma segunda leitura que a apague.
 */
export async function loadProgressForResume(): Promise<Progress | null> {
  const before = successfulProgressLoads;
  resumeLoadedProgress = true;
  if (state.status === 'hidden') {
    previousProgress = null;
    publish({ status: 'loading', progress: null, error: '' });
  }
  await refreshFirstSteps();
  return successfulProgressLoads > before ? state.progress : null;
}

/**
 * Retomada ao entrar no painel com prazo curto: o login nunca fica preso
 * esperando esta leitura. Vencido o prazo, quem chamou segue sem o progresso
 * (a montagem seguinte lê o estado que a leitura em andamento publicar).
 */
export async function loadProgressForResumeWithinTimeout(
  ms: number = resumeProgressTimeoutMs,
): Promise<Progress | null> {
  return promiseWithTimeout(loadProgressForResume(), ms);
}

function scheduleCelebrationClear() {
  if (celebrationTimer !== null) window.clearTimeout(celebrationTimer);
  celebrationTimer = window.setTimeout(() => {
    celebrationTimer = null;
    publish({ celebration: null });
  }, 6000);
}

export async function refreshFirstSteps(): Promise<void> {
  if (state.status === 'hidden') return;
  // Um pedido durante outra leitura agenda uma nova leitura logo depois dela
  // (ex.: logo após publicar), para não perder o fato novo nem duplicar sonda.
  if (inFlight) {
    rerun = true;
    return;
  }
  inFlight = true;
  try {
    const progress = await loadProgress();
    if (!progress.selfService) {
      publish({ status: 'hidden', error: '', progress: null });
      stopPolling();
      return;
    }
    let celebration = state.celebration;
    const previousFacts = previousProgress?.facts;
    const advance = previousProgress ? nextStepAfter(previousProgress, progress) : null;
    const publishNext = previousProgress ? nextStepAfterPublish(previousProgress, progress) : null;
    if (previousFacts) {
      if (!previousFacts.assistantPublished && progress.facts.assistantPublished) {
        celebration = {
          kind: 'publish',
          message: publishNext
            ? `Publicado! Próximo passo: ${publishNext.label}.`
            : 'Publicado! A IA já pode trabalhar.',
        };
        scheduleCelebrationClear();
      } else if (!previousFacts.firstConversation && progress.facts.firstConversation) {
        celebration = {
          kind: 'conversation',
          message: 'Primeira conversa real! A IA está atendendo.',
        };
        scheduleCelebrationClear();
      } else if (advance) {
        celebration = { kind: 'publish', message: `Feito! Próximo passo: ${advance.label}.` };
        scheduleCelebrationClear();
      }
    }
    previousProgress = progress;
    successfulProgressLoads += 1;
    publish({ status: 'ready', progress, error: '', celebration });
    if (advance) goTo(advance.href);
  } catch (error) {
    if ((error as { forbidden?: boolean }).forbidden) {
      publish({ status: 'hidden', error: '', progress: null });
      stopPolling();
      return;
    }
    // Um erro nunca pula o tutorial: o progresso anterior continua na tela.
    publish({
      status: state.progress ? 'ready' : 'error',
      error: 'Não foi possível carregar os seus Primeiros passos.',
    });
  } finally {
    inFlight = false;
    if (rerun) {
      rerun = false;
      void refreshFirstSteps();
    }
  }
}

function onExternalChange() {
  void refreshFirstSteps();
}

let polling = false;

function documentVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

function startPollTimer() {
  if (timer !== null || !documentVisible()) return;
  timer = window.setInterval(() => {
    if (documentVisible()) void refreshFirstSteps();
  }, 5000);
}

function stopPollTimer() {
  if (timer === null) return;
  window.clearInterval(timer);
  timer = null;
}

function onVisibilityChange() {
  if (documentVisible()) {
    void refreshFirstSteps();
    startPollTimer();
  } else {
    // Aba oculta: nada de intervalo acordando à toa (inclusive depois da
    // retomada do login, cuja leitura volta com o estado já publicado).
    stopPollTimer();
  }
}

function startPolling() {
  if (polling) return;
  polling = true;
  if (resumeLoadedProgress) {
    // A retomada já fez a leitura inicial desta sessão: o estado publicado
    // (pronto, erro ou oculto) é o que o tutorial mostra até a próxima sonda.
    resumeLoadedProgress = false;
  } else {
    void refreshFirstSteps();
  }
  startPollTimer();
  window.addEventListener('hashchange', onExternalChange);
  window.addEventListener('popstate', onExternalChange);
  window.addEventListener('focus', onExternalChange);
  window.addEventListener(subscriptionUpdatedEvent, onExternalChange);
  window.addEventListener(firstStepsReopenEvent, reopenFirstSteps);
  (typeof document === 'undefined' ? window : document).addEventListener(
    'visibilitychange',
    onVisibilityChange,
  );
}

function stopPolling() {
  if (!polling) return;
  polling = false;
  stopPollTimer();
  window.removeEventListener('hashchange', onExternalChange);
  window.removeEventListener('popstate', onExternalChange);
  window.removeEventListener('focus', onExternalChange);
  window.removeEventListener(subscriptionUpdatedEvent, onExternalChange);
  window.removeEventListener(firstStepsReopenEvent, reopenFirstSteps);
  (typeof document === 'undefined' ? window : document).removeEventListener(
    'visibilitychange',
    onVisibilityChange,
  );
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  consumePersistedFirstStepsReopen();
  startPolling();
  listener();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stopPolling();
  };
}

/** Assinatura do estado compartilhado, para quem só precisa ler o progresso já carregado. */
export function subscribeFirstSteps(listener: Listener): () => void {
  return subscribe(listener);
}

/** O progresso que o painel já carregou nesta sessão, sem uma nova leitura. */
export function getLoadedFirstStepsProgress(): Progress | null {
  return state.progress;
}

/** A lista ainda tem passo pendente? Lê só o progresso já carregado. */
export function firstStepsIncomplete(progress: Progress | null = state.progress): boolean {
  return Boolean(progress?.selfService && stepsFromProgress(progress).some((step) => !step.done));
}

export const firstStepsReopenStorageKey = 'pulso:first-steps-reopen';

/**
 * O clique no menu do perfil dispara o evento e navega para Hoje; quando a
 * navegação recarrega a página, o evento se perde. Quem vai recarregar grava
 * este marco na sessão, e a primeira montagem seguinte consome e reabre.
 */
export function persistFirstStepsReopen(): void {
  try {
    globalThis.sessionStorage?.setItem(firstStepsReopenStorageKey, '1');
  } catch {
    // Sem armazenamento disponível, o evento da mesma página ainda vale.
  }
}

export function consumePersistedFirstStepsReopen(): boolean {
  let persisted: boolean;
  try {
    persisted = globalThis.sessionStorage?.getItem(firstStepsReopenStorageKey) === '1';
    if (persisted) globalThis.sessionStorage?.removeItem(firstStepsReopenStorageKey);
  } catch {
    return false;
  }
  if (persisted && !state.reopened) publish({ reopened: true, celebration: null });
  return persisted;
}

export function reopenFirstSteps() {
  if (celebrationTimer !== null) {
    window.clearTimeout(celebrationTimer);
    celebrationTimer = null;
  }
  publish({ reopened: true, celebration: null });
}

function dismissFirstSteps() {
  publish({ reopened: false });
}

type StepView = {
  key: string;
  label: string;
  hint?: string;
  done: boolean;
  href: string;
};

export function stepsFromProgress(
  progress: Progress,
  connectionState: WhatsAppConnectionState | null = null,
): StepView[] {
  const facts = progress.facts;
  const questions = Math.min(facts.questionsTested, testedQuestionsRequired);
  // O passo do WhatsApp vem do mesmo fato do rodapé "Conectado". A assinatura
  // só entra no nome e no destino do passo quando ela é exigida de fato: com o
  // teste grátis em curso (ou antes de começar) conectar não custa nada.
  const subscriptionRequired = progress.billingEnabled && !facts.subscriptionAllowsAi;
  const connectDone = facts.whatsappConnected && !subscriptionRequired;
  return [
    {
      key: 'explain',
      label: 'Explicar o negócio',
      done: facts.assistantExplained,
      href: '#assistente',
    },
    {
      key: 'test',
      label: 'Testar a IA com 3 perguntas',
      hint: questions < testedQuestionsRequired ? `${questions} de 3 perguntas` : undefined,
      done: questions >= testedQuestionsRequired,
      href: '#assistente/testar',
    },
    {
      key: 'publish',
      label: 'Publicar o assistente',
      done: facts.assistantPublished,
      href: '#assistente/publicar',
    },
    {
      key: 'connect',
      label: subscriptionRequired ? 'Assinar e conectar' : 'Conectar o WhatsApp',
      hint: !connectDone && connectionState === 'disconnected' ? 'Reconectar' : undefined,
      done: connectDone,
      href: subscriptionRequired ? '#perfil/assinatura' : '#perfil/whatsapp',
    },
    {
      key: 'enable',
      label: 'Ligar a IA',
      done: facts.aiEnabled,
      href: '/ligar-ia',
    },
    {
      key: 'conversation',
      label: 'Primeira conversa real',
      done: facts.firstConversation,
      href: '#conversas',
    },
  ];
}

/**
 * A pessoa está na tela onde se faz este passo. Explicar, testar e publicar são
 * etapas da mesma tela Meu Assistente: qualquer sub-rota dela conta para os
 * três, senão o tutorial contínuo navegaria entre etapas da mesma página.
 */
function onStepPage(step: StepView): boolean {
  const { hash } = window.location;
  if (!step.href.startsWith('#')) return panelPathname() === step.href;
  if (step.href === '#assistente' || step.href.startsWith('#assistente/')) {
    return hash === '#assistente' || hash.startsWith('#assistente/');
  }
  return hash.startsWith(step.href);
}

function goTo(href: string) {
  window.location.assign(href.startsWith('#') ? panelHref(`/${href}`) : panelHref(href));
}

/**
 * Tutorial contínuo: quando o passo atual termina (ou muda de tela, como a
 * assinatura que libera a conexão) e a pessoa ainda está na tela dele, o painel
 * leva ao próximo passo. Fora da tela do passo, ninguém é tirado do lugar.
 * "Ligar a IA" tem a própria comemoração e o próprio botão.
 */
export function nextStepAfter(before: Progress, after: Progress): StepView | null {
  if (!after.selfService) return null;
  const was = stepsFromProgress(before).find((step) => !step.done);
  const next = stepsFromProgress(after).find((step) => !step.done);
  if (!was || !next || was.key === 'enable') return null;
  if (was.key === next.key && was.href === next.href) return null;
  if (!onStepPage(was) || onStepPage(next)) return null;
  return next;
}

/**
 * Próximo passo pendente logo depois de publicar. Diferente de nextStepAfter,
 * vale também quando o passo está na mesma tela (publicar antes de testar):
 * quem chamou decide o que fazer na tela, sem navegar.
 */
export function nextStepAfterPublish(before: Progress, after: Progress): StepView | null {
  if (!after.selfService) return null;
  if (before.facts.assistantPublished || !after.facts.assistantPublished) return null;
  return stepsFromProgress(after).find((step) => !step.done) ?? null;
}

/**
 * Etapa da tela Meu Assistente após publicar: Testar só quando testar é o
 * próximo passo pendente no progresso lido depois da publicação confirmada.
 * Quem chama já confirmou a publicação no servidor; a decisão lê só o
 * progresso atual, nunca o baseline da última sonda — um poll que já viu
 * `assistantPublished=true` não apaga o avanço para a Etapa 2.
 */
export function assistantStepAfterPublish(progress: Progress): 'testar' | null {
  if (!progress.selfService) return null;
  return stepsFromProgress(progress).find((step) => !step.done)?.key === 'test' ? 'testar' : null;
}

/** "Continuar" depois de conectar: vai ao próximo passo pendente do tutorial. */
export async function goToNextFirstStep(fallback: string) {
  try {
    const progress = await loadProgress();
    const next = progress.selfService
      ? stepsFromProgress(progress).find((step) => !step.done)
      : undefined;
    goTo(next && next.key !== 'conversation' ? next.href : fallback);
  } catch {
    goTo(fallback);
  }
}

function CheckIcon() {
  return (
    <svg width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="m2 6.2 2.6 2.6L10 3.4"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Confetti() {
  return (
    <span className="first-steps-confetti" aria-hidden="true">
      {Array.from({ length: 14 }, (_, index) => (
        <i
          key={index}
          style={
            {
              left: `${5 + ((index * 7) % 90)}%`,
              '--dx': `${(index % 5) * 16 - 32}px`,
              '--rot': `${(index * 53) % 360}deg`,
              animationDelay: `${(index % 7) * 55}ms`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}

function CelebrationBanner({ celebration }: { celebration: Celebration }) {
  return (
    <>
      <div className="first-steps-celebration" role="status" data-kind={celebration.kind}>
        {celebration.message}
      </div>
      <Confetti />
    </>
  );
}

function ErrorBanner({ error }: { error: string }) {
  return (
    <p className="first-steps-error" role="alert">
      {error}
      <Button size="sm" variant="soft" onClick={() => void refreshFirstSteps()}>
        Tentar de novo
      </Button>
    </p>
  );
}

export function FirstSteps({ variant }: { variant: 'sidebar' | 'card' }): ReactNode {
  const [view, setView] = useState(state);
  const [connectionState, setConnectionState] = useState<WhatsAppConnectionState | null>(null);

  useEffect(() => subscribe(() => setView(state)), []);
  useEffect(() => {
    let active = true;
    void loadConnectionState().then((next) => {
      if (active) setConnectionState(next);
    });
    return () => {
      active = false;
    };
  }, []);

  if (view.status === 'hidden') return null;
  if (!view.progress) {
    if (view.status === 'error') {
      return (
        <section
          className="first-steps"
          data-variant={variant}
          data-testid={`first-steps-${variant}`}
          aria-label="Primeiros passos"
        >
          <ErrorBanner error={view.error} />
        </section>
      );
    }
    return (
      <section
        className="first-steps"
        data-variant={variant}
        data-testid={`first-steps-${variant}`}
        aria-label="Primeiros passos"
        aria-busy="true"
      >
        <Skeleton width="62%" height="12px" label="Carregando Primeiros passos" />
        <Skeleton width="100%" height="5px" radius="99px" label="Carregando progresso" />
        <Skeleton width="86%" height="12px" label="Carregando Primeiros passos" />
      </section>
    );
  }

  const steps = stepsFromProgress(view.progress, connectionState);
  const done = steps.filter((step) => step.done).length;
  const complete = done === steps.length;
  if (complete && !view.reopened && !view.celebration) return null;

  const current = steps.find((step) => !step.done)?.key;

  return (
    <section
      className="first-steps"
      data-variant={variant}
      data-testid={`first-steps-${variant}`}
      data-complete={complete ? 'true' : undefined}
      aria-label="Primeiros passos"
      aria-busy={view.status === 'loading'}
    >
      <div className="first-steps-head">
        <span className="first-steps-title">
          <span className="first-steps-dot" aria-hidden="true" />
          Primeiros passos
        </span>
        {complete ? (
          <Badge tone="success">Tudo pronto</Badge>
        ) : (
          <span className="first-steps-count">
            {done} de {steps.length}
          </span>
        )}
      </div>
      <div
        className="first-steps-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={done}
        aria-label="Progresso dos Primeiros passos"
      >
        <span className="first-steps-fill" style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>
      <ol className="first-steps-list" aria-label="Lista dos Primeiros passos">
        {steps.map((step) => (
          <li
            key={step.key}
            className={
              step.done
                ? 'first-steps-item is-done'
                : step.key === current
                  ? 'first-steps-item is-current'
                  : 'first-steps-item'
            }
            data-step={step.key}
            data-done={step.done ? 'true' : 'false'}
            aria-current={step.key === current ? 'step' : undefined}
          >
            <a href={step.href.startsWith('#') ? step.href : panelHref(step.href)}>
              <span className="first-steps-check" aria-hidden="true">
                {step.done ? <CheckIcon /> : null}
              </span>
              <span className="first-steps-copy">
                <span className="first-steps-label">{step.label}</span>
                {step.hint ? <span className="first-steps-hint">{step.hint}</span> : null}
              </span>
            </a>
          </li>
        ))}
      </ol>
      {view.error ? <ErrorBanner error={view.error} /> : null}
      {view.celebration ? <CelebrationBanner celebration={view.celebration} /> : null}
      {complete ? (
        <Button size="sm" variant="ghost" onClick={dismissFirstSteps}>
          Ocultar
        </Button>
      ) : null}
    </section>
  );
}
