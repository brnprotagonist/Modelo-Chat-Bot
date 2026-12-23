import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration, loadSetupProgress, type SetupProgress } from './api.js';
import { Button, EmptyState, Icon, useConfirm } from './ui/index.js';

export type SubscriptionStatus = 'active' | 'pending' | 'paused' | 'canceled';

export type SubscriptionSummary = {
  id: string;
  status: SubscriptionStatus;
  /** Null até a primeira fatura paga: o meio só aparece depois do pagamento. */
  method: 'pix' | 'card' | null;
  amountCents: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: string | null;
  daysOfGraceLeft: number;
  banner: boolean;
  externalCustomerId: string | null;
};

export type BillingCustomer = {
  name: string;
  email: string;
};

/** Checkout abandonado: pendente sem pagamento — sem meio e sem período pago. */
export function canRetryCheckout(subscription: SubscriptionSummary | null): boolean {
  return (
    subscription?.status === 'pending' &&
    subscription.method === null &&
    subscription.currentPeriodEnd === null
  );
}

/** Retorno do Checkout hospedado da Stripe (`#perfil/assinatura?checkout=…`). */
export function checkoutReturnState(hash: string): 'success' | 'cancelled' | null {
  const query = hash.split('?')[1] ?? '';
  const value = new URLSearchParams(query).get('checkout');
  return value === 'success' ? 'success' : value === 'cancelled' ? 'cancelled' : null;
}

export const checkoutSuccessMessage =
  'Pagamento recebido pela Stripe. A assinatura ativa quando o pagamento confirmar — no Pix Automático, pode levar dias.';

const subscriptionEndpoint = '/api/billing/subscription';
export const subscriptionUpdatedEvent = 'pulso:subscription-updated';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

const emptyCustomer: BillingCustomer = { name: '', email: '' };

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString('pt-BR') : null;
}

/** Preço de inauguração do 1º mês, só para quem ainda não assinou. */
export type IntroOffer = { introCents: number; planCents: number };

/** Teste grátis do cadastro público, contado da primeira vez que a empresa liga a IA. */
export type TrialSummary = {
  startedAt: string | null;
  endsAt: string | null;
  active: boolean;
  expired: boolean;
  /** Isenção de cobrança da plataforma: a empresa está isenta de cobrança. */
  exempt: boolean;
};

/**
 * Portão real da IA, do mesmo backend que silencia o worker: cobrança
 * (`subscriptionAllowsAi`, calculado com o teste grátis), `ai_enabled` e as
 * perguntas obrigatórias do Meu Assistente.
 */
export type AiPauseReason =
  'trial_expired' | 'subscription_paused' | 'ai_disabled' | 'assistant_incomplete';

export type AiGate = { paused: false } | { paused: true; reason: AiPauseReason };

export const aiGateActive: AiGate = { paused: false };

/** Rótulo único do estado da IA quando a cobrança, `ai_enabled` ou o Meu Assistente a silencia. */
export function aiGateText(gate: AiGate | null | undefined): string | null {
  if (gate?.paused !== true) return null;
  if (gate.reason === 'ai_disabled') return 'IA desligada';
  if (gate.reason === 'assistant_incomplete') return 'IA pausada: complete o Meu Assistente';
  return gate.reason === 'trial_expired'
    ? 'IA pausada · teste grátis vencido'
    : 'IA pausada · assinatura pausada';
}

/** Frase curta que explica como a IA volta a responder. */
export function aiGateHint(gate: AiGate | null | undefined): string | null {
  if (gate?.paused !== true) return null;
  if (gate.reason === 'ai_disabled') {
    return 'Ligue a IA em Meu Assistente para ela voltar a responder o WhatsApp.';
  }
  if (gate.reason === 'assistant_incomplete') {
    return 'Responda as perguntas em Meu Assistente para a IA voltar a responder o WhatsApp.';
  }
  return 'A IA volta a responder quando a assinatura estiver em dia. O WhatsApp continua conectado.';
}

type AiGateProgress = {
  facts?: {
    aiEnabled?: boolean;
    subscriptionAllowsAi?: boolean;
    trial?: { expired?: boolean };
  };
  /** Perguntas obrigatórias em aberto: o worker pausa a IA por elas. */
  missingAssistantQuestions?: string[];
};

/**
 * Lê o progresso do assistente (rota só do proprietário). Sem essa leitura o
 * painel não afirma nada novo: devolve `null` e as telas seguem o estado da
 * conversa, como antes.
 */
export function readAiGate(progress: AiGateProgress | null | undefined): AiGate | null {
  const facts = progress?.facts;
  if (!facts || typeof facts.subscriptionAllowsAi !== 'boolean') return null;
  if (facts.aiEnabled === false) return { paused: true, reason: 'ai_disabled' };
  if ((progress?.missingAssistantQuestions?.length ?? 0) > 0) {
    return { paused: true, reason: 'assistant_incomplete' };
  }
  if (facts.subscriptionAllowsAi) return aiGateActive;
  return {
    paused: true,
    reason: facts.trial?.expired === true ? 'trial_expired' : 'subscription_paused',
  };
}

async function fetchAiGate(): Promise<AiGate | null> {
  try {
    const response = await apiFetch('/api/setup-assistant');
    if (!response.ok) return null;
    return readAiGate((await response.json()) as AiGateProgress);
  } catch {
    return null;
  }
}

let aiGateCache: { generation: number; value: Promise<AiGate | null> } | null = null;
let aiGateInFlight: Promise<AiGate | null> | null = null;

/** Leitura guardada por sessão: Conversas e CRM compartilham a mesma resposta. */
export function loadAiGate(): Promise<AiGate | null> {
  const generation = getSessionGeneration();
  if (aiGateCache?.generation === generation) return aiGateCache.value;
  const value = fetchAiGate();
  aiGateCache = { generation, value };
  return value;
}

/** Busca de novo, mesmo com a leitura anterior guardada (foco e ação de cobrança). */
export function refreshAiGate(): Promise<AiGate | null> {
  if (aiGateInFlight) return aiGateInFlight;
  const value = fetchAiGate();
  aiGateInFlight = value;
  aiGateCache = { generation: getSessionGeneration(), value };
  void value.then(
    () => {
      if (aiGateInFlight === value) aiGateInFlight = null;
    },
    () => {
      if (aiGateInFlight === value) aiGateInFlight = null;
    },
  );
  return value;
}

/**
 * Estado da IA para as telas do painel. Revalida no foco da aba e depois de
 * qualquer ação de cobrança, sem laço de polling (achado 6).
 */
export function useAiGate(): AiGate | null {
  const [gate, setGate] = useState<AiGate | null>(null);

  useEffect(() => {
    const generation = getSessionGeneration();
    let active = true;
    const apply = (next: AiGate | null) => {
      if (!active || generation !== getSessionGeneration()) return;
      setGate(next);
    };
    const revalidate = () => {
      void refreshAiGate().then(apply);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') revalidate();
    };
    void loadAiGate().then(apply);
    window.addEventListener('focus', revalidate);
    window.addEventListener(subscriptionUpdatedEvent, revalidate);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.removeEventListener('focus', revalidate);
      window.removeEventListener(subscriptionUpdatedEvent, revalidate);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return gate;
}

const emptyTrial: TrialSummary = {
  startedAt: null,
  endsAt: null,
  active: false,
  expired: false,
  exempt: false,
};

type SubscriptionSnapshot = {
  subscription: SubscriptionSummary | null;
  checkoutAvailable: boolean;
  billingEnabled: boolean;
  trial: TrialSummary;
  introOffer: IntroOffer | null;
};

/**
 * A rota de assinatura pode não estar montada num ambiente sem cobrança; o
 * progresso do assistente traz os mesmos fatos do teste grátis.
 */
type SetupTrial = SetupProgress & {
  billingEnabled: boolean;
  facts: SetupProgress['facts'] & { trial: TrialSummary };
};

async function fetchSubscription(signal?: AbortSignal): Promise<SubscriptionSnapshot> {
  const response = await apiFetch(subscriptionEndpoint, signal ? { signal } : {});
  // Sem o cliente de cobrança no ambiente, a rota de assinatura não existe.
  if (response.status === 404) {
    return {
      subscription: null,
      checkoutAvailable: false,
      billingEnabled: false,
      trial: emptyTrial,
      introOffer: null,
    };
  }
  if (!response.ok) throw new Error('subscription_failed');
  const body = (await response.json()) as {
    subscription: SubscriptionSummary | null;
    checkoutAvailable?: boolean;
    cardCheckoutAvailable?: boolean;
    billingEnabled?: boolean;
    trial?: Partial<TrialSummary>;
    introOffer?: IntroOffer | null;
  };
  return {
    subscription: body.subscription,
    checkoutAvailable: body.checkoutAvailable === true || body.cardCheckoutAvailable === true,
    billingEnabled: body.billingEnabled === true,
    introOffer: body.introOffer ?? null,
    trial: {
      startedAt: body.trial?.startedAt ?? null,
      endsAt: body.trial?.endsAt ?? null,
      active: body.trial?.active === true,
      expired: body.trial?.expired === true,
      exempt: body.trial?.exempt === true,
    },
  };
}

let billingCapability: { generation: number; value: Promise<boolean | null> } | null = null;

/**
 * A cobrança vem do ambiente, não da empresa. O painel lê a mesma resposta de
 * configurações que todos os integrantes podem ver, para não abrir a rota de
 * assinatura quando ela não existe. `null` significa "não deu para saber".
 */
export function loadBillingCapability(): Promise<boolean | null> {
  const generation = getSessionGeneration();
  if (billingCapability?.generation === generation) return billingCapability.value;
  const value = apiFetch('/api/settings')
    .then(async (response) => {
      if (!response.ok) return null;
      const body = (await response.json()) as { billingEnabled?: unknown };
      return body.billingEnabled === true;
    })
    .catch(() => null);
  billingCapability = { generation, value };
  return value;
}

/** Texto do teste grátis na aba Assinatura; a isenção nunca mostra contagem. */
export function trialMessage(trial: TrialSummary, subscription: SubscriptionSummary | null) {
  if (trial.exempt) return { text: 'Isenta de cobrança', ended: false };
  const paid = subscription?.status === 'active' || subscription?.status === 'pending';
  if (paid) return null;
  if (trial.active) {
    const endsAt = formatDate(trial.endsAt);
    return endsAt
      ? { text: `Teste grátis até ${endsAt}.`, ended: false }
      : { text: 'Seu teste grátis está ativo.', ended: false };
  }
  if (trial.expired) {
    return { text: 'Seu teste grátis acabou. A IA está pausada.', ended: true };
  }
  return { text: 'Seu teste grátis de 7 dias começa quando você ligar a IA.', ended: false };
}

/** O botão do teste vencido nunca parece a ação principal: a cobrança está desligada. */
export function trialCtaCopy(billingEnabled: boolean) {
  return billingEnabled
    ? { label: 'Assinar', hint: 'Pagamento em breve.' }
    : { label: 'Assinar', hint: 'Pagamento em breve · cobrança indisponível.' };
}

/** O que a aba Assinatura mostra: teste grátis, assinatura, checkout e avisos. */
export type SubscriptionPanelView = {
  /** Texto do teste grátis, quando a empresa tem um. */
  trial: { text: string; ended: boolean } | null;
  /** O teste grátis ocupa o lugar principal da aba. */
  trialMain: boolean;
  /** Ação secundária "Assinar agora" enquanto o teste está em curso. */
  offerSubscribe: boolean;
  showCheckout: boolean;
  showUnavailable: boolean;
  showNoSubscription: boolean;
  showStatus: boolean;
};

/**
 * O teste grátis é o conteúdo principal da aba antes de começar e durante os 7
 * dias, com a cobrança ligada ou desligada — só a empresa do cadastro público
 * (ou a isenta) tem teste. Assinar continua possível, mas como ação secundária;
 * vencido o teste, o checkout volta a ser o caminho principal.
 */
export function subscriptionPanelView(input: {
  billingEnabled: boolean;
  selfService: boolean;
  trial: TrialSummary;
  subscription: SubscriptionSummary | null;
  /** O dono abriu o checkout pelo botão secundário. */
  checkoutOpen?: boolean;
}): SubscriptionPanelView {
  const { billingEnabled, selfService, trial, subscription, checkoutOpen = false } = input;
  const trialNotice = trial.exempt || selfService ? trialMessage(trial, subscription) : null;
  const trialMain = trialNotice !== null && !trialNotice.ended;
  // Assinar só aparece quando resolve alguma coisa: cobrança ligada, empresa não
  // isenta e nenhum plano em andamento — exceto o checkout abandonado, que
  // nunca foi pago e pode ser tentado de novo.
  const canSubscribe =
    billingEnabled &&
    !trial.exempt &&
    (subscription === null || subscription.status === 'canceled' || canRetryCheckout(subscription));
  return {
    trial: trialNotice,
    trialMain,
    offerSubscribe: canSubscribe && trialMain,
    showCheckout: canSubscribe && (!trialMain || checkoutOpen),
    showUnavailable: !billingEnabled && !trial.exempt && !selfService,
    showNoSubscription:
      billingEnabled && !trial.exempt && subscription === null && trialNotice === null,
    showStatus: subscription !== null && !trialMain,
  };
}

function customerError(customer: BillingCustomer) {
  if (customer.name.trim().length < 2) return 'Informe o nome de quem contrata o plano.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customer.email.trim())) {
    return 'Informe um e-mail válido para a cobrança.';
  }
  return null;
}

function billingError(status: number) {
  if (status === 400) return 'Confira os dados da cobrança e tente novamente.';
  if (status === 403) return 'Somente o proprietário pode gerenciar a assinatura.';
  if (status === 409) return 'Esta empresa já tem uma assinatura.';
  if (status === 502)
    return 'Não foi possível falar com a operadora do pagamento. Tente novamente.';
  if (status === 503) return 'Não foi possível registrar a ação agora. Tente novamente mais tarde.';
  return 'Não foi possível concluir a operação. Tente novamente.';
}

export function SubscriptionPanel(props: {
  billingEnabled: boolean;
  defaultCustomer?: Partial<Pick<BillingCustomer, 'name' | 'email'>>;
}) {
  const customerDefaults = props.defaultCustomer;
  const billingEnabled = props.billingEnabled;
  const [subscription, setSubscription] = useState<SubscriptionSummary | null>(null);
  const [checkoutAvailable, setCheckoutAvailable] = useState(false);
  const [introOffer, setIntroOffer] = useState<IntroOffer | null>(null);
  const [trialInfo, setTrialInfo] = useState<TrialSummary>(emptyTrial);
  const [selfService, setSelfService] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<'checkout' | 'portal' | 'cancel' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [customer, setCustomer] = useState<BillingCustomer>({
    ...emptyCustomer,
    name: customerDefaults?.name ?? '',
    email: customerDefaults?.email ?? '',
  });
  const generation = useRef(getSessionGeneration());
  const checkoutReturn = useRef(checkoutReturnState(window.location.hash));
  const confirm = useConfirm();

  useEffect(() => {
    const controller = new AbortController();
    const requestGeneration = generation.current;
    setLoading(true);
    setLoadFailed(false);
    const returned = checkoutReturn.current;
    if (returned === 'success') setNotice(checkoutSuccessMessage);
    if (returned) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search + '#perfil/assinatura',
      );
      checkoutReturn.current = null;
    }
    const subscriptionRequest = billingEnabled
      ? fetchSubscription(controller.signal)
      : Promise.resolve(null);
    Promise.all([subscriptionRequest, loadSetupProgress().catch(() => null)])
      .then(([value, progress]) => {
        if (controller.signal.aborted || requestGeneration !== getSessionGeneration()) return;
        const setup = progress as SetupTrial | null;
        setSubscription(value?.subscription ?? null);
        setCheckoutAvailable(value?.checkoutAvailable ?? false);
        setIntroOffer(value?.introOffer ?? null);
        const trial = value?.trial;
        if (trial && (trial.startedAt || trial.exempt)) setTrialInfo(trial);
        else setTrialInfo(setup?.facts.trial ?? emptyTrial);
        // Só a empresa do cadastro público tem teste grátis.
        setSelfService(setup?.selfService === true);
        setLoadFailed(!billingEnabled && !setup);
        setError('');
        if (returned === 'success') announceUpdate();
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLoadFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt, billingEnabled]);

  function updateCustomer(field: keyof BillingCustomer, value: string) {
    setCustomer((current) => ({ ...current, [field]: value }));
  }

  function announceUpdate() {
    window.dispatchEvent(new Event(subscriptionUpdatedEvent));
  }

  async function startCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checkoutAvailable) return;
    const invalid = customerError(customer);
    if (invalid) {
      setNotice('');
      setError(invalid);
      return;
    }
    setBusy('checkout');
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: customer.name.trim(),
          email: customer.email.trim(),
        }),
      });
      if (!response.ok) {
        setError(billingError(response.status));
        return;
      }
      const body = (await response.json()) as { checkoutUrl: string };
      window.location.assign(body.checkoutUrl);
    } catch {
      setError('Não foi possível abrir o pagamento. Verifique sua conexão.');
    } finally {
      setBusy(null);
    }
  }

  async function openPortal() {
    setBusy('portal');
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/billing/portal', { method: 'POST' });
      if (!response.ok) {
        setError(billingError(response.status));
        return;
      }
      const body = (await response.json()) as { portalUrl: string };
      window.location.assign(body.portalUrl);
    } catch {
      setError('Não foi possível abrir o gerenciamento do pagamento. Verifique sua conexão.');
    } finally {
      setBusy(null);
    }
  }

  async function cancelSubscription() {
    const periodEnd = formatDate(subscription?.currentPeriodEnd ?? null);
    const confirmed = await confirm({
      title: 'Cancelar a assinatura?',
      text: periodEnd
        ? `O plano continua ativo até ${periodEnd}.`
        : 'O plano continua ativo até o fim do mês pago.',
      confirmLabel: 'Cancelar assinatura',
      tone: 'danger',
    });
    if (!confirmed) return;
    setBusy('cancel');
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/billing/cancel', { method: 'POST' });
      if (!response.ok) {
        setError(billingError(response.status));
        return;
      }
      const body = (await response.json()) as { subscription: SubscriptionSummary };
      setSubscription(body.subscription);
      setNotice('');
      announceUpdate();
    } catch {
      setError('Não foi possível cancelar a assinatura. Verifique sua conexão.');
    } finally {
      setBusy(null);
    }
  }

  const periodEnd = formatDate(subscription?.currentPeriodEnd ?? null);
  const canSubmit = busy === null;
  const view = subscriptionPanelView({
    billingEnabled,
    selfService,
    trial: trialInfo,
    subscription,
    checkoutOpen,
  });
  const trialCta = trialCtaCopy(billingEnabled);
  const methodLabel =
    subscription?.method === 'pix'
      ? 'Pix Automático'
      : subscription?.method === 'card'
        ? 'cartão'
        : 'cartão ou Pix Automático';

  /** Estado principal da assinatura, no desenho `status-big` do Perfil. */
  const statusView = !subscription
    ? null
    : subscription.cancelAtPeriodEnd
      ? {
          tone: 'success' as const,
          icon: 'check' as const,
          title: periodEnd ? `Assinatura ativa até ${periodEnd}.` : 'Cancelamento solicitado.',
          hint: periodEnd
            ? 'Depois disso, a IA para de atender.'
            : 'O plano segue ativo até o fim do período pago.',
        }
      : subscription.status === 'active'
        ? {
            tone: 'success' as const,
            icon: 'check' as const,
            title: 'Assinatura ativa',
            hint: periodEnd
              ? `Próxima cobrança em ${periodEnd}, por ${methodLabel}.`
              : `Paga por ${methodLabel}.`,
          }
        : subscription.status === 'pending'
          ? {
              tone: 'warning' as const,
              icon: 'alert' as const,
              title: 'Pagamento pendente',
              hint: canRetryCheckout(subscription)
                ? 'O pagamento não foi concluído. Tente de novo abaixo.'
                : 'O pagamento do ciclo está em aberto.',
            }
          : subscription.status === 'paused'
            ? {
                tone: 'danger' as const,
                icon: 'alert' as const,
                title: 'Assinatura pausada',
                hint: 'A IA volta a responder quando o pagamento estiver em dia.',
              }
            : {
                tone: 'off' as const,
                icon: 'close' as const,
                title: 'Assinatura cancelada',
                hint: periodEnd
                  ? `Acesso até ${periodEnd}. Depois, a IA para de atender.`
                  : 'A IA para de atender.',
              };

  return (
    <section className="subscription-panel" aria-labelledby="subscription-title">
      <header className="subscription-head">
        <div>
          <h2 id="subscription-title">Assinatura</h2>
        </div>
      </header>

      {error ? (
        <p className="subscription-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="subscription-note" role="status">
          {notice}
        </p>
      ) : null}

      {loading ? (
        <p className="subscription-loading">Carregando assinatura…</p>
      ) : loadFailed ? (
        <>
          <div className="subscription-status" data-tone="danger">
            <span className="subscription-status-icon" data-tone="danger" aria-hidden="true">
              <Icon name="alert" />
            </span>
            <div>
              <strong>Não foi possível carregar a assinatura.</strong>
              <span>Confira sua conexão e tente de novo.</span>
            </div>
          </div>
          <div className="subscription-actions">
            <Button onClick={() => setAttempt((n) => n + 1)}>Tentar de novo</Button>
          </div>
        </>
      ) : (
        <>
          {view.showUnavailable ? (
            <EmptyState
              flat
              title="A assinatura ainda não está disponível nesta conta."
              description="Fale com a Pulso para liberar a cobrança assim que ela estiver disponível."
            />
          ) : null}
          {view.trial ? (
            <div className="subscription-trial" data-testid="trial-status">
              <div
                className="subscription-status"
                data-tone={view.trial.ended ? 'warning' : 'brand'}
              >
                <span
                  className="subscription-status-icon"
                  data-tone={view.trial.ended ? 'warning' : 'brand'}
                  aria-hidden="true"
                >
                  <Icon name={view.trial.ended ? 'alert' : 'sparkles'} />
                </span>
                <div>
                  <strong>
                    {trialInfo.exempt
                      ? 'Sem cobrança'
                      : view.trial.ended
                        ? 'Teste grátis encerrado'
                        : 'Teste grátis'}
                  </strong>
                  <span>{view.trial.text}</span>
                </div>
              </div>
              {view.trial.ended && !billingEnabled ? (
                <div className="subscription-actions">
                  <Button variant="soft" disabled>
                    {trialCta.label}
                  </Button>
                  <small>{trialCta.hint}</small>
                </div>
              ) : null}
            </div>
          ) : null}
          {view.offerSubscribe ? (
            <div className="subscription-actions">
              <Button variant="soft" onClick={() => setCheckoutOpen((open) => !open)}>
                {checkoutOpen ? 'Agora não' : 'Assinar agora'}
              </Button>
            </div>
          ) : null}

          {view.showStatus && statusView && subscription ? (
            <>
              <div className="subscription-status" data-tone={statusView.tone}>
                <span
                  className="subscription-status-icon"
                  data-tone={statusView.tone}
                  aria-hidden="true"
                >
                  <Icon name={statusView.icon} />
                </span>
                <div>
                  <strong>{statusView.title}</strong>
                  <span>{statusView.hint}</span>
                </div>
              </div>
              <div className="subscription-rows">
                <div className="subscription-row">
                  <div>
                    <strong>Plano Pulso</strong>
                  </div>
                  <span className="subscription-row-value">
                    {money.format(subscription.amountCents / 100)} por mês
                  </span>
                </div>
                {periodEnd ? (
                  <div className="subscription-row">
                    <div>
                      <strong>
                        {subscription.cancelAtPeriodEnd ? 'Ativa até' : 'Próxima cobrança'}
                      </strong>
                    </div>
                    <span className="subscription-row-value">{periodEnd}</span>
                  </div>
                ) : null}
                <div className="subscription-row">
                  <div>
                    <strong>Forma de pagamento</strong>
                  </div>
                  <span className="subscription-row-value">
                    {subscription.method === 'pix'
                      ? 'Pix Automático'
                      : subscription.method === 'card'
                        ? 'Cartão de crédito'
                        : 'Cartão ou Pix Automático'}
                  </span>
                </div>
              </div>
            </>
          ) : null}

          {view.showNoSubscription ? (
            <p className="subscription-note">Nenhuma assinatura ativa nesta empresa.</p>
          ) : null}

          {!view.trialMain && subscription && subscription.status !== 'canceled' ? (
            <div className="subscription-actions">
              <Button variant="soft" disabled={!canSubmit} onClick={() => void openPortal()}>
                {busy === 'portal' ? 'Abrindo…' : 'Gerenciar pagamento'}
              </Button>
              {!subscription.cancelAtPeriodEnd ? (
                <Button
                  variant="danger-ghost"
                  disabled={!canSubmit}
                  onClick={() => void cancelSubscription()}
                >
                  Cancelar assinatura
                </Button>
              ) : null}
            </div>
          ) : null}

          {view.showCheckout ? (
            <form className="subscription-checkout" onSubmit={startCheckout}>
              <h3>Assinar o plano</h3>
              {introOffer ? (
                <p className="subscription-note" data-testid="intro-offer">
                  Preço de inauguração: 1º mês por{' '}
                  <strong>{money.format(introOffer.introCents / 100)}</strong>. Depois,{' '}
                  {money.format(introOffer.planCents / 100)} por mês.
                </p>
              ) : null}
              <label>
                Nome
                <input
                  name="name"
                  autoComplete="name"
                  maxLength={160}
                  required
                  value={customer.name}
                  onChange={(event) => updateCustomer('name', event.target.value)}
                />
              </label>
              <label>
                E-mail
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={320}
                  required
                  value={customer.email}
                  onChange={(event) => updateCustomer('email', event.target.value)}
                />
              </label>
              <div className="subscription-checkout-actions">
                <Button type="submit" variant="primary" disabled={!canSubmit || !checkoutAvailable}>
                  {busy === 'checkout' ? 'Abrindo pagamento…' : 'Assinar'}
                </Button>
              </div>
              {!checkoutAvailable ? <small>Pagamento em breve.</small> : null}
              <small>Cartão ou Pix Automático, na página segura da Stripe.</small>
            </form>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * Thin notice that spans the panel while a payment is late. It never renders for
 * active subscriptions and stays silent when the session cannot read billing.
 */
export function SubscriptionBanner() {
  const [subscription, setSubscription] = useState<SubscriptionSummary | null>(null);
  const generation = useRef(getSessionGeneration());

  useEffect(() => {
    const controller = new AbortController();
    const requestGeneration = generation.current;
    let sequence = 0;
    const load = () => {
      const current = ++sequence;
      void loadBillingCapability().then((billingEnabled) => {
        if (controller.signal.aborted || current !== sequence) return;
        if (requestGeneration !== getSessionGeneration()) return;
        // Sem cobrança no ambiente não existe rota de assinatura para consultar.
        if (!billingEnabled) return;
        fetchSubscription(controller.signal)
          .then((value) => {
            if (controller.signal.aborted || current !== sequence) return;
            if (requestGeneration !== getSessionGeneration()) return;
            setSubscription(value.subscription);
          })
          .catch(() => {
            // A member or a support session cannot read billing; the banner stays hidden.
          });
      });
    };
    load();
    const reload = () => load();
    window.addEventListener(subscriptionUpdatedEvent, reload);
    return () => {
      controller.abort();
      window.removeEventListener(subscriptionUpdatedEvent, reload);
    };
  }, []);

  if (!subscription) return null;
  const late = subscription.status === 'pending' && subscription.banner;
  const paused = subscription.status === 'paused';
  if (!late && !paused) return null;

  const days = subscription.daysOfGraceLeft;
  return (
    <div
      className={`subscription-alert ${paused ? 'danger' : 'warning'}`}
      role="status"
      data-testid="subscription-banner"
    >
      <span>
        {paused
          ? 'Atendimento automático pausado por falta de pagamento'
          : days > 0
            ? `Pagamento pendente: a IA pausa em ${days} ${days === 1 ? 'dia' : 'dias'}`
            : 'Pagamento pendente: a IA pausa hoje'}
      </span>
      <a href="#perfil/assinatura">Ver assinatura</a>
    </div>
  );
}
