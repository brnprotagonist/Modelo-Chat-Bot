import {
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  advanceSessionGeneration,
  apiFetch,
  getSessionGeneration,
  sessionExpiredEvent,
  setSupportTenantId,
} from './api.js';
import { usePanelResource } from './panel-resource.js';
import { AlertBanners } from './alert-banners.js';
import { SubscriptionBanner } from './subscription-panel.js';
import { InvitePage } from './invite.js';
import {
  EmailCodeStep,
  SignupPage,
  signupResume,
  startSignupCode,
  type SignupSession,
} from './signup.js';
import { SetupAssistant } from './setup-assistant.js';
import { ErrorBoundary } from './error-boundary.js';
import { PlatformPage } from './platform.js';
import { signOutOfPanel } from './profile-menu.js';
import { AppShell } from './shell/shell.js';
import type { PanelPage } from './shell/navigation.js';
import {
  ConversationsPage,
  contactLabel,
  type Conversation,
  type ConversationDetail,
} from './conversations.js';
const SettingsPage = lazy(() =>
  import('./settings.js').then((module) => ({ default: module.SettingsPage })),
);
const AssistantSettingsCard = lazy(() =>
  import('./assistant.js').then((module) => ({ default: module.AssistantSettingsCard })),
);
const CrmPage = lazy(() => import('./crm.js').then((module) => ({ default: module.CrmPage })));
// Catálogo do design system (issue #382): só no dev, em #ui. Em produção o
// `import.meta.env.DEV` é falso, então este chunk não entra no build.
const UiCatalog = import.meta.env.DEV
  ? lazy(() => import('./ui/catalog.js').then((module) => ({ default: module.UiCatalog })))
  : null;

type UserView = { id: string; name: string | null; email: string };
type TenantSessionView = {
  crmEnabled?: boolean;
  user: UserView;
  scope: 'TENANT' | 'PLATFORM_SUPPORT';
  platformAdminAccess?: boolean;
  tenant: {
    id: string;
    slug: string;
    name: string;
    role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN';
    operationalStatus: 'ACTIVE' | 'SUSPENDED';
  };
};
type PlatformSessionView = { user: UserView; scope: 'PLATFORM'; tenant: null };
type SessionView = TenantSessionView | PlatformSessionView;

type Page = PanelPage;

type QuoteRequest = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'SENT' | 'REVALIDATION_REQUIRED' | 'CANCELLED';
  conversationId: string;
  opportunityId: string;
  contact: { name: string | null; whatsappUserId: string };
  scope: {
    facts: Array<{ key: string; value: string }>;
    updates: Array<{ key: string; value: string }>;
  };
  createdAt: string;
};

type PaymentVerification = {
  id: string;
  status: 'PENDING_VERIFICATION' | 'CONFIRMED' | 'AMOUNT_MISMATCH' | 'NOT_FOUND' | 'CANCELLED';
  conversationId: string;
  opportunityId: string;
  quoteRequestId: string;
  quoteVersion: number;
  contact: { name: string | null; whatsappUserId: string };
  quoteAmountCents: number;
  quoteConditions: string | null;
  expectedAmountCents: number | null;
  confirmedAmountCents: number | null;
  paymentPurpose: string;
  sourceExternalMessageId: string;
  receiptReceivedAt: string;
  verifiedByAuthSubject: string | null;
  verifiedAt: string | null;
  decisionNote: string | null;
};

type ActionCenter = {
  quotesAwaitingValue: { count: number; items: QuoteRequest[] };
  paymentsAwaitingVerification: { count: number; items: PaymentVerification[] };
  humanAttention: {
    count: number;
    items: Array<{
      id: string;
      kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
      conversationId: string | null;
      targetId: string;
      reasonCode: string | null;
      openedAt: string;
    }>;
  };
  confirmedValueCents: number;
  hotLeadsWithoutNextStep: {
    count: number;
    items: Array<{
      opportunityId: string;
      conversationId: string;
      contact: { name: string | null; whatsappUserId: string };
      temperature: 'QUENTE';
      classificationReason: string;
      nextBestAction: string;
      updatedAt: string;
    }>;
  };
};

type SettingsSummary = {
  whatsapp: { connected: boolean; integrationCount: number };
};

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

async function getJson<T>(path: string, message: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) throw Object.assign(new Error(message), { status: response.status });
  return response.json() as Promise<T>;
}

async function loadSession(supportTenantId?: string | null): Promise<SessionView | null> {
  const response = await apiFetch('/api/me', {}, { supportTenantId });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Não foi possível carregar sua conta.');
  return response.json() as Promise<SessionView>;
}

function sessionContextKey(session: SessionView | null) {
  if (!session) return 'ANONYMOUS';
  if (session.scope === 'PLATFORM') return 'PLATFORM';
  return `${session.scope}:${session.tenant.id}`;
}

const loadConversations = (signal?: AbortSignal) =>
  getJson<Conversation[]>('/api/conversations', 'Não foi possível carregar as conversas.', {
    signal,
  });
const loadActionCenter = (signal?: AbortSignal) =>
  getJson<ActionCenter>('/api/action-center', 'Não foi possível carregar as pendências.', {
    signal,
  });
const loadSettingsSummary = () =>
  getJson<SettingsSummary>('/api/settings', 'Não foi possível carregar o status do WhatsApp.');
const loadConversation = (id: string, signal?: AbortSignal) =>
  getJson<ConversationDetail>(`/api/conversations/${id}`, 'Não foi possível abrir a conversa.', {
    signal,
  });

function pageFromLocation(): Page {
  if (window.location.hash === '#configuracoes') {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}#perfil`,
    );
  }
  const value = window.location.hash.slice(1).split('/')[0];
  const pages: Page[] = ['hoje', 'conversas', 'perfil', 'assistente', 'crm'];
  if (pages.includes(value as Page)) return value as Page;
  // Os alertas do painel apontam para /perfil e /conectar; os dois abrem o
  // Perfil da empresa e /conectar cai direto na aba WhatsApp.
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/perfil' || path === '/conectar') return 'perfil';
  return 'conversas';
}

function PendingCard({
  label,
  count,
  tone,
  onClick,
}: {
  label: string;
  count: number;
  tone: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`pending-card ${tone}`}
      data-testid="pending-card"
      type="button"
      onClick={onClick}
    >
      <span>{label}</span>
      <strong>{count}</strong>
      <small>{count === 1 ? 'pendência' : 'pendências'}</small>
    </button>
  );
}

function TodayPage({
  actionCenter,
  loading,
  error,
  onOpenPendingConversation,
  onRefresh,
}: {
  actionCenter: ActionCenter | null;
  loading: boolean;
  error: string;
  onOpenPendingConversation: (id: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const quote = actionCenter?.quotesAwaitingValue.items[0] ?? null;
  const payment = actionCenter?.paymentsAwaitingVerification.items[0] ?? null;
  const openFirst = (conversationId: string | null | undefined) => {
    if (!conversationId) return;
    onOpenPendingConversation(conversationId);
  };
  const [operationFeedback, setOperationFeedback] = useState('');

  async function approveQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote) return;
    const form = new FormData(event.currentTarget);
    const amountCents = Math.round(Number(form.get('amountBrl')) * 100);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setOperationFeedback('Informe um valor válido para o orçamento.');
      return;
    }
    setOperationFeedback('');
    const conditions = String(form.get('conditions') ?? '').trim();
    try {
      const response = await apiFetch(`/api/quote-requests/${quote.id}/approve`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          valueType: form.get('valueType'),
          amountCents,
          conditions: conditions || null,
        }),
      });
      if (!response.ok) {
        setOperationFeedback(
          response.status === 409
            ? 'O orçamento precisa ser revalidado antes de enviar.'
            : 'Não foi possível aprovar e enviar o orçamento.',
        );
        return;
      }
      setOperationFeedback('Orçamento aprovado e enviado ao cliente.');
      await onRefresh().catch(() => {
        setOperationFeedback('Orçamento enviado, mas o painel não conseguiu atualizar tudo.');
      });
    } catch {
      setOperationFeedback('Não foi possível conectar para aprovar o orçamento. Tente novamente.');
    }
  }

  async function decidePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!payment) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const result = submitter?.value as 'CONFIRMED' | 'AMOUNT_MISMATCH' | 'NOT_FOUND' | undefined;
    if (!result) return;
    const form = new FormData(event.currentTarget);
    const amountCents = Math.round(Number(form.get('amountBrl')) * 100);
    if (result === 'CONFIRMED' && (!Number.isFinite(amountCents) || amountCents <= 0)) {
      setOperationFeedback('Informe o valor recebido antes de confirmar o pagamento.');
      return;
    }
    const note = String(form.get('note') ?? '').trim();
    setOperationFeedback('');
    try {
      const response = await apiFetch(`/api/payment-verifications/${payment.id}/decision`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          result,
          amountCents:
            result === 'NOT_FOUND' || !Number.isFinite(amountCents) || amountCents <= 0
              ? null
              : amountCents,
          note: note || null,
        }),
      });
      if (!response.ok) {
        setOperationFeedback(
          response.status === 409
            ? 'O pagamento mudou de estado. Atualize antes de decidir novamente.'
            : 'Não foi possível registrar a decisão do pagamento.',
        );
        return;
      }
      setOperationFeedback(
        result === 'CONFIRMED'
          ? 'Pagamento confirmado e venda atualizada.'
          : result === 'AMOUNT_MISMATCH'
            ? 'Divergência registrada para o pagamento.'
            : 'Pagamento marcado como não localizado.',
      );
      await onRefresh().catch(() => {
        setOperationFeedback('Decisão registrada, mas o painel não conseguiu atualizar tudo.');
      });
    } catch {
      setOperationFeedback('Não foi possível conectar para registrar a decisão do pagamento.');
    }
  }

  return (
    <section className="today-page" aria-label="Pendências" aria-busy={loading}>
      {error ? (
        <p className="page-feedback error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pending-grid" aria-label="Pendências de hoje">
        <PendingCard
          label="Orçamentos aguardando valor"
          count={actionCenter?.quotesAwaitingValue.count ?? 0}
          tone="quote"
          onClick={() => openFirst(quote?.conversationId)}
        />
        <PendingCard
          label="Pagamentos para confirmar"
          count={actionCenter?.paymentsAwaitingVerification.count ?? 0}
          tone="payment"
          onClick={() => openFirst(payment?.conversationId)}
        />
        <PendingCard
          label="Atendimento humano"
          count={actionCenter?.humanAttention.count ?? 0}
          tone="human"
          onClick={() => openFirst(actionCenter?.humanAttention.items[0]?.conversationId)}
        />
        <PendingCard
          label="Leads quentes sem próximo passo"
          count={actionCenter?.hotLeadsWithoutNextStep.count ?? 0}
          tone="hot"
          onClick={() => openFirst(actionCenter?.hotLeadsWithoutNextStep.items[0]?.conversationId)}
        />
      </div>

      {loading ? (
        <p className="workspace-loading" role="status">
          Carregando pendências…
        </p>
      ) : null}
      {operationFeedback ? (
        <p className="page-feedback operation-feedback" role="status">
          {operationFeedback}
        </p>
      ) : null}
      <div className="today-bottom-grid">
        <article className="operation-card quote-card">
          <div className="operation-card-header">
            <div>
              <span className="eyebrow">Solicitação de orçamento</span>
              <h2>Orçamento</h2>
            </div>
            <span className="status-chip warning">{quote ? 'Aguardando valor' : 'Em dia'}</span>
          </div>
          {quote ? (
            <>
              <strong>{contactLabel(quote.contact)}</strong>
              <dl className="compact-data">
                {(quote.scope.facts ?? []).length ? (
                  (quote.scope.facts ?? []).slice(0, 4).map((fact) => (
                    <div key={`${fact.key}-${fact.value}`}>
                      <dt>{fact.key}</dt>
                      <dd>{fact.value}</dd>
                    </div>
                  ))
                ) : (
                  <div>
                    <dt>Contexto</dt>
                    <dd>Pronto para decisão humana.</dd>
                  </div>
                )}
              </dl>
              <form
                key={quote.id}
                className="operation-form"
                onSubmit={(event) => void approveQuote(event)}
              >
                <label>
                  Tipo de valor
                  <select name="valueType" defaultValue="ESTIMATE">
                    <option value="ESTIMATE">Estimativa</option>
                    <option value="FINAL">Valor final</option>
                  </select>
                </label>
                <label>
                  Valor do orçamento
                  <input
                    aria-label="Valor do orçamento"
                    name="amountBrl"
                    type="number"
                    min="0.01"
                    step="0.01"
                    placeholder="0,00"
                    required
                  />
                </label>
                <label className="operation-form-wide">
                  Condições
                  <textarea
                    name="conditions"
                    rows={2}
                    maxLength={2000}
                    placeholder="Condições aprovadas, quando houver"
                  />
                </label>
                <button className="operation-form-wide" type="submit">
                  Aprovar e enviar orçamento
                </button>
              </form>
              <div className="operation-actions">
                <button
                  className="secondary"
                  type="button"
                  onClick={() => openFirst(quote.conversationId)}
                >
                  Abrir conversa
                </button>
              </div>
            </>
          ) : (
            <p className="empty-state compact-empty">Nenhum orçamento aguardando valor.</p>
          )}
        </article>

        <article className="operation-card payment-card">
          <div className="operation-card-header">
            <div>
              <span className="eyebrow">Ação financeira humana</span>
              <h2>Pagamento aguardando confirmação</h2>
            </div>
            <span className="status-chip info">{payment ? 'Comprovante recebido' : 'Em dia'}</span>
          </div>
          {payment ? (
            <>
              <strong>{contactLabel(payment.contact)}</strong>
              <dl className="compact-data">
                <div>
                  <dt>Pedido</dt>
                  <dd>Orçamento #{payment.quoteRequestId.slice(0, 8)}</dd>
                </div>
                <div>
                  <dt>Valor previsto</dt>
                  <dd>
                    {money.format((payment.expectedAmountCents ?? payment.quoteAmountCents) / 100)}
                  </dd>
                </div>
              </dl>
              <form
                key={payment.id}
                className="operation-form"
                onSubmit={(event) => void decidePayment(event)}
              >
                <label>
                  Valor recebido
                  <input
                    aria-label="Valor recebido"
                    name="amountBrl"
                    type="number"
                    min="0.01"
                    step="0.01"
                    defaultValue={(
                      (payment.expectedAmountCents ?? payment.quoteAmountCents) / 100
                    ).toFixed(2)}
                  />
                </label>
                <label>
                  Observação
                  <input name="note" type="text" maxLength={2000} placeholder="Opcional" />
                </label>
                <div className="operation-decision-actions operation-form-wide">
                  <button name="result" value="CONFIRMED" type="submit">
                    Confirmar pagamento
                  </button>
                  <button className="secondary" name="result" value="AMOUNT_MISMATCH" type="submit">
                    Registrar divergência
                  </button>
                  <button className="secondary" name="result" value="NOT_FOUND" type="submit">
                    Marcar não localizado
                  </button>
                </div>
              </form>
              <div className="operation-actions">
                <button
                  className="secondary"
                  type="button"
                  onClick={() => openFirst(payment.conversationId)}
                >
                  Abrir conversa
                </button>
              </div>
            </>
          ) : (
            <p className="empty-state compact-empty">Nenhum pagamento aguardando confirmação.</p>
          )}
        </article>
      </div>
    </section>
  );
}

function consumeInviteTokenFromLocation() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get('invite');
  if (token) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
  return token;
}

function consumeResetTokenFromLocation() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  if (!token || params.get('reset') !== '1') return null;
  params.delete('token');
  params.delete('reset');
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
  );
  return token;
}

function formatFreshnessTime(value: number | null) {
  if (value === null) return 'ainda não sincronizado';
  return new Date(value).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function App() {
  const [session, setSession] = useState<SessionView | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(consumeInviteTokenFromLocation);
  const [resetToken, setResetToken] = useState<string | null>(consumeResetTokenFromLocation);
  const [authMode, setAuthMode] = useState<'login' | 'forgot' | 'reset'>(() =>
    resetToken ? 'reset' : 'login',
  );
  const [authNotice, setAuthNotice] = useState('');
  // A senha só fica em memória até o código certo; nunca vai para storage.
  const [loginVerification, setLoginVerification] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [page, setPageState] = useState<Page>(pageFromLocation);
  const setPage = useCallback((next: Page) => {
    setPageState(next);
    if (window.location.hash !== '#' + next) window.history.pushState(null, '', '#' + next);
  }, []);
  useEffect(() => {
    const sync = () => setPageState(pageFromLocation());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [actionCenter, setActionCenter] = useState<ActionCenter | null>(null);
  const [settingsSummary, setSettingsSummary] = useState<SettingsSummary | null>(null);
  const [panelLoading, setPanelLoading] = useState(true);
  const [panelError, setPanelError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [conversationError, setConversationError] = useState('');
  const sessionContextRef = useRef(sessionContextKey(null));
  const selectedIdRef = useRef<string | null>(null);
  const supportTransitionRef = useRef(false);
  const [supportTransitioning, setSupportTransitioning] = useState(false);
  const [supportError, setSupportError] = useState('');
  const [conversationEntryView, setConversationEntryView] = useState<'list' | 'chat'>('list');

  const [signup, setSignup] = useState<SignupSession | null>(() =>
    window.location.pathname === '/cadastro' ? { step: 'account', email: '' } : null,
  );
  const [setupDoneFor, setSetupDoneFor] = useState<string | null>(null);
  const finishSetup = useCallback(() => setSetupDoneFor(sessionContextRef.current), []);

  const commitSession = useCallback((nextSession: SessionView | null) => {
    advanceSessionGeneration();
    sessionContextRef.current = sessionContextKey(nextSession);
    setSession(nextSession);
  }, []);

  const selectConversation = useCallback((id: string | null) => {
    selectedIdRef.current = id;
    setSelectedId(id);
  }, []);

  const clearPanelData = useCallback(() => {
    selectedIdRef.current = null;
    setConversations([]);
    setActionCenter(null);
    setSettingsSummary(null);
    setPanelLoading(true);
    setPanelError('');
    setSupportError('');
    setSelectedId(null);
    setDetail(null);
    setConversationError('');
  }, []);

  useEffect(() => {
    const consumeInvite = () => {
      const token = consumeInviteTokenFromLocation();
      if (token) setInviteToken(token);
    };
    window.addEventListener('hashchange', consumeInvite);
    return () => window.removeEventListener('hashchange', consumeInvite);
  }, []);

  const pendingConversationIds = useMemo(() => {
    const ids = new Set<string>();
    actionCenter?.quotesAwaitingValue.items.forEach((item) => ids.add(item.conversationId));
    actionCenter?.paymentsAwaitingVerification.items.forEach((item) =>
      ids.add(item.conversationId),
    );
    actionCenter?.humanAttention.items.forEach(
      (item) => item.conversationId && ids.add(item.conversationId),
    );
    return ids;
  }, [actionCenter]);

  useEffect(() => {
    const expireSession = (event: Event) => {
      const expiredGeneration = (event as CustomEvent<{ generation?: number }>).detail?.generation;
      if (expiredGeneration !== getSessionGeneration()) return;
      if (sessionContextRef.current === 'ANONYMOUS') return;
      setSupportTenantId(null);
      clearPanelData();
      commitSession(null);
      setChecking(false);
      setSubmitting(false);
      setError('Sua sessão expirou. Entre novamente.');
    };
    window.addEventListener(sessionExpiredEvent, expireSession);
    return () => window.removeEventListener(sessionExpiredEvent, expireSession);
  }, [clearPanelData, commitSession]);

  useEffect(() => {
    loadSession()
      .then(async (nextSession) => {
        commitSession(nextSession);
        if (!nextSession) {
          const resume = await signupResume();
          if (resume) setSignup(resume);
        }
      })
      .catch(() => setError('Não foi possível conectar ao painel.'))
      .finally(() => setChecking(false));
  }, [commitSession]);

  useEffect(() => {
    if (!session) return;
    let disposed = false;
    let running = false;
    const generation = getSessionGeneration();
    const revalidate = async () => {
      if (disposed || running || document.visibilityState !== 'visible') return;
      running = true;
      try {
        const next = await loadSession();
        if (disposed || generation !== getSessionGeneration()) return;
        if (JSON.stringify(next) !== JSON.stringify(session)) {
          clearPanelData();
          commitSession(next);
          setPage('hoje');
        }
      } catch {
        // A temporary network failure is not proof that the session expired.
      } finally {
        running = false;
      }
    };
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [session, clearPanelData, commitSession]);

  usePanelResource<SettingsSummary>({
    key: () =>
      session && session.scope !== 'PLATFORM' && session.tenant.operationalStatus !== 'SUSPENDED'
        ? sessionContextRef.current
        : null,
    load: () => loadSettingsSummary(),
    onData: setSettingsSummary,
    classifyError: () => null,
  });

  useEffect(() => {
    if (
      !session ||
      session.scope === 'PLATFORM' ||
      session.tenant.operationalStatus === 'SUSPENDED'
    )
      return;
    setPanelError('');
  }, [session, page]);

  const collectionsResource = usePanelResource<void>({
    key: () => {
      if (
        !session ||
        session.scope === 'PLATFORM' ||
        session.tenant.operationalStatus === 'SUSPENDED'
      )
        return null;
      if (page !== 'hoje' && page !== 'conversas') return null;
      return `${sessionContextRef.current}:${page}`;
    },
    load: async (signal) => {
      const contextKey = sessionContextRef.current;
      const isCurrent = () => !signal.aborted && sessionContextRef.current === contextKey;
      const tasks: Promise<void>[] = [];
      tasks.push(
        loadConversations(signal).then((items) => {
          if (!isCurrent()) return;
          setConversations(items);
          setSelectedId((current) => {
            const next = current ?? items[0]?.id ?? null;
            selectedIdRef.current = next;
            return next;
          });
        }),
        loadActionCenter(signal).then((value) => {
          if (isCurrent()) setActionCenter(value);
        }),
      );
      const results = await Promise.allSettled(tasks);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    },
    classifyError: () => ({
      message: 'Não foi possível atualizar os dados. Tente novamente.',
    }),
    onError: (message) => setPanelError(message ?? ''),
    onLoading: setPanelLoading,
  });

  const lastConversationRefreshAt = useRef<number | null>(null);
  usePanelResource<ConversationDetail>({
    key: () => {
      if (
        !session ||
        session.scope === 'PLATFORM' ||
        (session.scope === 'TENANT' && session.tenant.operationalStatus === 'SUSPENDED') ||
        !selectedIdRef.current
      )
        return null;
      if (page !== 'hoje' && page !== 'conversas') return null;
      return `${sessionContextRef.current}:${selectedIdRef.current}`;
    },
    load: (signal) => loadConversation(selectedIdRef.current ?? '', signal),
    classifyError: (cause) => {
      const status = cause && typeof cause === 'object' && 'status' in cause ? cause.status : null;
      if (typeof status === 'number' && [401, 403, 404, 423].includes(status)) {
        return { message: 'Acesso à conversa indisponível. Atualize o painel.', clear: true };
      }
      return {
        message: `Conversa desatualizada. Última atualização: ${formatFreshnessTime(lastConversationRefreshAt.current)}.`,
      };
    },
    onData: (conversation) => {
      lastConversationRefreshAt.current = Date.now();
      setDetail(conversation);
    },
    onError: (message) => setConversationError(message ?? ''),
    onClear: () => setDetail(null),
  });

  useEffect(() => {
    if (page === 'conversas' && conversationEntryView === 'chat') {
      setConversationEntryView('list');
    }
  }, [page, conversationEntryView]);

  async function requestPasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setAuthNotice('');
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    try {
      const response = await apiFetch('/api/auth/request-password-reset', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email,
          redirectTo: `${window.location.origin}/?reset=1`,
        }),
      });
      if (!response.ok) {
        setError('Não foi possível enviar o link para definir sua senha.');
        return;
      }
      setAuthNotice(
        'Se esse e-mail existir, você receberá um link para definir ou redefinir sua senha.',
      );
    } catch {
      setError('Não foi possível conectar para enviar o link. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetToken) {
      setError('Este link de definição de senha não é mais válido.');
      return;
    }
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get('password') ?? '');
    const confirmation = String(form.get('confirmation') ?? '');
    if (newPassword !== confirmation) {
      setError('As senhas precisam ser iguais.');
      return;
    }
    setSubmitting(true);
    setError('');
    setAuthNotice('');
    try {
      const response = await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ newPassword, token: resetToken }),
      });
      if (!response.ok) {
        setError('Este link expirou ou não é mais válido. Solicite um novo link.');
        return;
      }
      setResetToken(null);
      setAuthMode('login');
      setAuthNotice('Senha definida. Agora você já pode entrar no painel.');
    } catch {
      setError('Não foi possível conectar para salvar a nova senha. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '')
      .trim()
      .toLowerCase();
    const password = String(form.get('password') ?? '');
    try {
      const response = await apiFetch('/api/auth/sign-in/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        if (response.status === 403 && body?.code === 'EMAIL_NOT_VERIFIED') {
          if (!(await startSignupCode(email))) {
            setError('Não foi possível enviar o código. Tente novamente.');
            return;
          }
          setLoginVerification({ email, password });
          return;
        }
        setError('E-mail ou senha inválidos.');
        return;
      }
      const nextSession = await loadSession();
      if (!nextSession) {
        const resume = await signupResume();
        if (resume) {
          if (resume.step === 'verify') await startSignupCode(resume.email);
          setSignup(resume);
          return;
        }
        setError(
          'Login realizado, mas a sessão não foi mantida. Atualize a página e tente novamente.',
        );
        return;
      }
      commitSession(nextSession);
    } catch {
      setError('Não foi possível conectar ao painel. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  /** Depois do código certo, entra sozinho com a senha que ficou em memória. */
  async function finishLoginVerification() {
    if (!loginVerification) return;
    const { email, password } = loginVerification;
    const response = await apiFetch('/api/auth/sign-in/email', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) {
      throw new Error('E-mail confirmado, mas não foi possível entrar. Tente novamente.');
    }
    const nextSession = await loadSession();
    if (!nextSession) {
      const resume = await signupResume();
      if (resume) {
        setLoginVerification(null);
        setSignup(resume);
        return;
      }
      throw new Error('E-mail confirmado, mas a sessão não foi mantida. Atualize a página.');
    }
    setLoginVerification(null);
    setError('');
    commitSession(nextSession);
  }

  async function leaveLoginVerification() {
    await signOutOfPanel();
    setLoginVerification(null);
    setError('');
  }

  async function enterSupport(tenantId: string) {
    if (supportTransitionRef.current) throw new Error('support_transition_in_progress');
    const transitionGeneration = getSessionGeneration();
    supportTransitionRef.current = true;
    setSupportTransitioning(true);
    try {
      const response = await apiFetch(`/api/platform/support/${tenantId}/enter`, {
        method: 'POST',
      });
      if (getSessionGeneration() !== transitionGeneration) {
        throw new Error('support_transition_stale');
      }
      if (!response.ok) throw new Error('support_enter_failed');
      const nextSession = await loadSession(tenantId);
      if (getSessionGeneration() !== transitionGeneration) {
        throw new Error('support_transition_stale');
      }
      if (
        !nextSession ||
        (nextSession.scope !== 'PLATFORM_SUPPORT' &&
          !(
            nextSession.scope === 'TENANT' &&
            nextSession.platformAdminAccess &&
            nextSession.tenant.role === 'OWNER'
          )) ||
        nextSession.tenant.id !== tenantId
      ) {
        throw new Error('support_session_failed');
      }
      setSupportTenantId(tenantId);
      clearPanelData();
      setPage('hoje');
      commitSession(nextSession);
    } finally {
      supportTransitionRef.current = false;
      setSupportTransitioning(false);
    }
  }

  async function signOut() {
    await signOutOfPanel();
    setSupportTenantId(null);
    clearPanelData();
    setError('');
    setAuthNotice('');
    setAuthMode('login');
    setPage('hoje');
    commitSession(null);
  }

  async function exitSupport() {
    if (
      !session ||
      session.scope === 'PLATFORM' ||
      (session.scope !== 'PLATFORM_SUPPORT' && !session.platformAdminAccess) ||
      supportTransitionRef.current
    )
      return;
    const tenantId = session.tenant.id;
    const contextKey = sessionContextKey(session);
    const transitionGeneration = getSessionGeneration();
    supportTransitionRef.current = true;
    setSupportTransitioning(true);
    setSupportError('');
    try {
      const response = await apiFetch(`/api/platform/support/${tenantId}/exit`, {
        method: 'POST',
      });
      if (getSessionGeneration() !== transitionGeneration) {
        throw new Error('support_transition_stale');
      }
      if (!response.ok) throw new Error('support_exit_failed');
      const nextSession = await loadSession(null);
      if (getSessionGeneration() !== transitionGeneration) {
        throw new Error('support_transition_stale');
      }
      if (!nextSession || nextSession.scope !== 'PLATFORM') {
        throw new Error('platform_session_failed');
      }
      setSupportTenantId(null);
      clearPanelData();
      commitSession(nextSession);
    } catch {
      if (sessionContextRef.current === contextKey) {
        setSupportError('Não foi possível sair do modo suporte. Tente novamente.');
      }
    } finally {
      supportTransitionRef.current = false;
      setSupportTransitioning(false);
    }
  }

  function openConversation(id: string) {
    if (selectedIdRef.current !== id) setDetail(null);
    selectConversation(id);
    setConversationError('');
  }

  function openPendingConversation(id: string) {
    setConversationEntryView('chat');
    openConversation(id);
    setPage('conversas');
  }

  async function refreshCollections() {
    if (!(await collectionsResource.reload())) throw new Error('panel_refresh_failed');
  }

  if (inviteToken) {
    return (
      <InvitePage
        token={inviteToken}
        onAccepted={async () => {
          setSupportTenantId(null);
          const nextSession = await loadSession();
          if (!nextSession) throw new Error('accepted_session_missing');
          commitSession(nextSession);
          setInviteToken(null);
          setChecking(false);
        }}
      />
    );
  }

  if (UiCatalog && window.location.hash === '#ui')
    return (
      <Suspense fallback={null}>
        <UiCatalog />
      </Suspense>
    );

  if (checking)
    return (
      <main className="center-card" role="status">
        Carregando painel…
      </main>
    );

  if (!session && signup) {
    const leaveSignup = () => {
      if (window.location.pathname === '/cadastro') window.history.replaceState(null, '', '/');
      setError('');
      setSignup(null);
    };
    return (
      <SignupPage
        initialStep={signup.step}
        initialEmail={signup.email}
        onBackToLogin={leaveSignup}
        onCompanyCreated={async () => {
          const nextSession = await loadSession();
          if (!nextSession) throw new Error('company_session_missing');
          commitSession(nextSession);
          leaveSignup();
        }}
      />
    );
  }

  if (!session && loginVerification) {
    return (
      <main className="login-page">
        <section className="login-card" aria-labelledby="email-code-title">
          <span className="brand-wordmark" role="img" aria-label="Pulso" />
          <EmailCodeStep
            email={loginVerification.email}
            initialResendSeconds={60}
            onVerified={finishLoginVerification}
            onSwitchEmail={leaveLoginVerification}
          />
        </section>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="login-page">
        <section className="login-card" aria-labelledby="login-title">
          <span className="brand-wordmark" role="img" aria-label="Pulso" />
          {authMode === 'reset' ? (
            <>
              <h1 id="login-title">Definir nova senha</h1>
              <p>Escolha uma senha para o seu acesso administrativo.</p>
              <form onSubmit={resetPassword}>
                <label>
                  Nova senha
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
                <label>
                  Confirmar nova senha
                  <input
                    name="confirmation"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
                {error ? (
                  <p className="error" role="alert">
                    {error}
                  </p>
                ) : null}
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Salvando…' : 'Salvar senha'}
                </button>
              </form>
            </>
          ) : authMode === 'forgot' ? (
            <>
              <h1 id="login-title">Definir ou recuperar senha</h1>
              <p>Informe seu e-mail e enviaremos um link seguro para criar uma nova senha.</p>
              <form onSubmit={requestPasswordReset}>
                <label>
                  E-mail
                  <input name="email" type="email" autoComplete="email" required />
                </label>
                {error ? (
                  <p className="error" role="alert">
                    {error}
                  </p>
                ) : null}
                {authNotice ? <p role="status">{authNotice}</p> : null}
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Enviando…' : 'Enviar link para definir senha'}
                </button>
                <button
                  className="auth-link"
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setError('');
                    setAuthNotice('');
                  }}
                >
                  Voltar para login
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 id="login-title">Entrar no painel</h1>
              <p>Use o acesso administrativo da sua empresa.</p>
              <form onSubmit={signIn}>
                <label>
                  E-mail
                  <input name="email" type="email" autoComplete="email" required />
                </label>
                <label>
                  Senha
                  <input name="password" type="password" autoComplete="current-password" required />
                </label>
                {error ? (
                  <p className="error" role="alert">
                    {error}
                  </p>
                ) : null}
                {authNotice ? <p role="status">{authNotice}</p> : null}
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Entrando…' : 'Entrar'}
                </button>
                <button
                  className="auth-link"
                  type="button"
                  onClick={() => {
                    setAuthMode('forgot');
                    setError('');
                    setAuthNotice('');
                  }}
                >
                  Esqueci ou quero definir minha senha
                </button>
                <button
                  className="auth-link"
                  type="button"
                  onClick={() => {
                    setError('');
                    setAuthNotice('');
                    setSignup({ step: 'account', email: '' });
                  }}
                >
                  Criar conta
                </button>
              </form>
            </>
          )}
        </section>
      </main>
    );
  }

  if (session.scope === 'PLATFORM') {
    return <PlatformPage user={session.user} onEnterSupport={enterSupport} onSignOut={signOut} />;
  }

  if (session.scope === 'TENANT' && session.tenant.operationalStatus === 'SUSPENDED') {
    return (
      <main className="suspended-page">
        <section className="suspended-card" aria-labelledby="suspended-title">
          <span className="brand-wordmark" role="img" aria-label="Pulso" />
          <span className="status-chip danger">Empresa suspensa</span>
          <h1 id="suspended-title">Acesso operacional temporariamente suspenso</h1>
          <p>
            O painel de {session.tenant.name} está em modo suspenso. Mensagens recebidas continuam
            registradas, mas o bot e as ações comerciais ficam parados até a reativação pela Pulso.
          </p>
        </section>
      </main>
    );
  }

  if (
    session.scope === 'TENANT' &&
    session.tenant.role === 'OWNER' &&
    setupDoneFor !== sessionContextKey(session)
  ) {
    return (
      <ErrorBoundary resetKey={sessionContextKey(session)}>
        <SetupAssistant
          tenantName={session.tenant.name}
          owner={session.user}
          onDone={finishSetup}
        />
      </ErrorBoundary>
    );
  }

  return (
    <AppShell
      page={page}
      onNavigate={setPage}
      companyName={session.tenant.name}
      crmEnabled={Boolean(session.crmEnabled)}
      whatsappWarning={
        settingsSummary?.whatsapp.integrationCount
          ? 'WhatsApp aguardando verificação'
          : 'WhatsApp não configurado'
      }
      user={session.user}
      onSignOut={signOut}
      headerActions={
        session.platformAdminAccess ? (
          <button
            className="secondary"
            type="button"
            disabled={supportTransitioning}
            onClick={() => void exitSupport()}
            aria-label="Voltar à administração"
          >
            Administração
          </button>
        ) : null
      }
      banners={
        <>
          {session.scope === 'TENANT' ? <SubscriptionBanner key={session.tenant.id} /> : null}
          {session.scope === 'TENANT' && session.tenant.role === 'OWNER' ? (
            <AlertBanners key={session.tenant.id} />
          ) : null}
          {session.scope === 'PLATFORM_SUPPORT' && !session.platformAdminAccess ? (
            <div className="support-banner" role="status">
              <div>
                <strong>
                  {session.platformAdminAccess ? 'Minha empresa · Proprietário' : 'Admin Pulso'}
                </strong>
                <span>{session.tenant.name}</span>
              </div>
              <button
                className="secondary"
                type="button"
                disabled={supportTransitioning}
                onClick={() => void exitSupport()}
              >
                {supportTransitioning
                  ? 'Saindo…'
                  : session.platformAdminAccess
                    ? 'Voltar à administração'
                    : 'Sair do modo suporte'}
              </button>
            </div>
          ) : null}
          {(session.scope === 'PLATFORM_SUPPORT' || session.platformAdminAccess) && supportError ? (
            <p className="page-feedback error" role="alert">
              {supportError}
            </p>
          ) : null}
        </>
      }
    >
      {panelError && page !== 'hoje' ? (
        <p className="page-feedback error" role="alert">
          {panelError}
        </p>
      ) : null}
      {page === 'hoje' || page === 'conversas' ? (
        <div className="attendance-tabs" aria-label="Áreas de atendimento">
          <button
            className={page === 'conversas' ? 'active' : ''}
            type="button"
            aria-pressed={page === 'conversas'}
            onClick={() => setPage('conversas')}
          >
            Conversas
          </button>
          <button
            className={page === 'hoje' ? 'active' : ''}
            type="button"
            aria-pressed={page === 'hoje'}
            onClick={() => setPage('hoje')}
          >
            Pendências
          </button>
        </div>
      ) : null}
      <Suspense
        fallback={
          <p className="workspace-loading" role="status">
            Carregando…
          </p>
        }
      >
        <ErrorBoundary resetKey={page}>
          {page === 'hoje' ? (
            <TodayPage
              actionCenter={actionCenter}
              loading={panelLoading}
              error={panelError}
              onOpenPendingConversation={openPendingConversation}
              onRefresh={refreshCollections}
            />
          ) : page === 'conversas' ? (
            <section className="standard-page">
              <ConversationsPage
                conversations={conversations}
                selectedId={selectedId}
                detail={detail}
                tenantId={session.tenant.id}
                initialMobileView={conversationEntryView}
                pendingConversationIds={pendingConversationIds}
                loading={panelLoading}
                error={conversationError}
                panelError={panelError}
                onOpen={openConversation}
                onRetry={refreshCollections}
              />
            </section>
          ) : page === 'crm' && session.crmEnabled ? (
            <section className="standard-page">
              <CrmPage
                key={getSessionGeneration()}
                onOpenConversation={(conversationId) => {
                  void openConversation(conversationId);
                  setPage('conversas');
                }}
              />
            </section>
          ) : page === 'assistente' ? (
            <section className="standard-page">
              <AssistantSettingsCard key={getSessionGeneration()} />
            </section>
          ) : (
            <section className="standard-page">
              <div className="page-title-row">
                <div>
                  <h2>Perfil da empresa</h2>
                </div>
              </div>
              <SettingsPage
                key={getSessionGeneration()}
                tenantId={session.tenant.id}
                isOwner={session.tenant.role === 'OWNER'}
                ownerName={session.user.name}
                ownerEmail={session.user.email}
              />
            </section>
          )}
        </ErrorBoundary>
      </Suspense>
    </AppShell>
  );
}
