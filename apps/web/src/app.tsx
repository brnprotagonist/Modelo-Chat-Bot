import {
  type FormEvent,
  type ReactNode,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  advanceSessionGeneration,
  apiFetch,
  checkWhatsappHealth,
  getSessionGeneration,
  loadCompanyProfile,
  sessionExpiredEvent,
  setSupportTenantId,
  type CompanyProfile,
  type WhatsAppConnectionView,
} from './api.js';
import { panelHref, panelPathname } from './panel-base.js';
import { usePanelResource } from './panel-resource.js';
import { onConversationChanged } from './conversation-events.js';
import {
  connectionView,
  whatsappFooterStatus,
  type WhatsAppSummary,
} from './company-profile-tabs.js';
import { useNow } from './relative-time.js';
import { AlertBanners } from './alert-banners.js';
import { HumanAttentionNotice } from './human-attention-notice.js';
import { SubscriptionBanner } from './subscription-panel.js';
import { InvitePage } from './invite.js';
import { SignupPage, signupResume, startSignupCode, type SignupSession } from './signup.js';
import {
  AccessCodeField,
  AccessCodeStep,
  AccessError,
  AccessIdentity,
  AccessLegalFooter,
  AccessLink,
  AccessNotice,
  AccessPasswordField,
  AccessShell,
  AccessSubmit,
  AccessTextField,
  ForgotPasswordForm,
  TurnstileWidget,
  authErrorMessage,
  normalizeEmail,
  passwordProblem,
  readAuthError,
  turnstileSiteKey,
} from './access-form.js';
import { AiActivationPage, ConnectReturnRoute } from './setup-assistant.js';
import {
  goToNextFirstStep,
  loadProgressForResumeWithinTimeout,
  stepsFromProgress,
} from './first-steps.js';
import { SuspendedCompanyPage } from './suspended-company.js';
import { ErrorBoundary } from './error-boundary.js';
import { PlatformPage } from './platform.js';
import { myAccountHash, signOutOfPanel } from './profile-menu.js';
import { MyAccountPage, MyAccountStandalone } from './my-account.js';
import { DemoApp } from './demo/demo-app.js';
import { NotificationsPage } from './notifications.js';
import { notificationsHash } from './notifications-client.js';
import { AppShell } from './shell/shell.js';
import type { PanelPage } from './shell/navigation.js';
import { ConversationsPage, type Conversation, type ConversationDetail } from './conversations.js';
import { TodayPage } from './today.js';
import { PendenciesView, pendencyCount, waitingOnlyCount } from './pendencies.js';
import {
  getWaitingServerSnapshot,
  getWaitingSnapshot,
  resetWaitingCustomers,
  subscribeWaitingCustomers,
  WAITING_REFRESH_MS,
} from './waiting-customers-store.js';
import { Tour, tourScreenFromHash } from './tour.js';
const SettingsPage = lazy(() =>
  import('./settings.js').then((module) => ({ default: module.SettingsPage })),
);
const AssistantSettingsCard = lazy(() =>
  import('./assistant.js').then((module) => ({ default: module.AssistantSettingsCard })),
);
const CrmPage = lazy(() => import('./crm.js').then((module) => ({ default: module.CrmPage })));
const CrmContactByPhone = lazy(() =>
  import('./crm-contact.js').then((module) => ({ default: module.CrmContactByPhone })),
);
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
  whatsapp: WhatsAppSummary;
  whatsappConnection?: WhatsAppConnectionView;
};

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

/**
 * Retomada dos Primeiros passos na chegada ao painel: sem hash nem rota
 * explícita (um link direto vence), uma empresa self-service ainda em
 * preparação abre no primeiro passo pendente em vez da página padrão
 * Conversas. Tutorial completo, não self-service ou qualquer falha mantém
 * o comportamento de hoje — inclusive quando o passo que falta é a
 * Primeira conversa real, que já é a página padrão.
 */
async function resumeOnCurrentFirstStep(session: SessionView) {
  if (session.scope !== 'TENANT' || session.tenant.operationalStatus === 'SUSPENDED') return;
  if (window.location.hash) return;
  const path = panelPathname();
  if (
    path === '/ligar-ia' ||
    path === '/conectar/retorno' ||
    path === '/perfil' ||
    path === '/conectar'
  )
    return;
  try {
    // A mesma leitura que alimenta o tutorial, com prazo curto: a falha (ou a
    // lentidão) aparece lá em vez de segurar o login; quem chama segue sem o
    // progresso e a página padrão fica como está.
    const progress = await loadProgressForResumeWithinTimeout();
    if (!progress?.selfService) return;
    const next = stepsFromProgress(progress).find((step) => !step.done);
    if (!next || next.key === 'conversation') return;
    window.location.assign(
      next.href.startsWith('#') ? panelHref(`/${next.href}`) : panelHref(next.href),
    );
  } catch {
    // Sem o progresso, a chegada fica na página padrão de hoje.
  }
}

function pageFromLocation(): Page {
  if (window.location.hash === '#configuracoes') {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}#perfil`,
    );
  }
  // Minha conta é uma rota própria, mas o menu mantém o Perfil da empresa ativo.
  if (window.location.hash === myAccountHash || window.location.hash === notificationsHash)
    return 'perfil';
  const value = window.location.hash.slice(1).split('/')[0];
  const pages: Page[] = ['hoje', 'conversas', 'pendencias', 'perfil', 'assistente', 'crm'];
  if (pages.includes(value as Page)) return value as Page;
  // Os alertas do painel apontam para /perfil e /conectar; os dois abrem o
  // Perfil da empresa e /conectar cai direto na aba WhatsApp.
  const path = panelPathname();
  if (path === '/perfil' || path === '/conectar') return 'perfil';
  return 'conversas';
}

function consumeInviteTokenFromLocation() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get('invite');
  if (token) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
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

async function startPasswordResetCode(email: string, turnstileToken = ''): Promise<boolean> {
  const response = await apiFetch('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      type: 'forget-password',
      ...(turnstileToken ? { turnstileToken } : {}),
    }),
  });
  return response.ok;
}

/**
 * Redefinição de senha por código de 6 dígitos (#372). O código e a nova senha
 * ficam na mesma tela; redefinir encerra as outras sessões no Neon Auth.
 */
function PasswordResetStep({
  email,
  onDone,
  onSwitchEmail,
}: {
  email: string;
  onDone: () => void;
  onSwitchEmail: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(60);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [widgetRound, setWidgetRound] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const turnstileRequired = turnstileSiteKey !== '';

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const code = String(form.get('code') ?? '').replace(/\D/g, '');
    const password = String(form.get('password') ?? '');
    setError('');
    setNotice('');
    if (code.length !== 6) {
      setError('Digite os 6 dígitos do código.');
      return;
    }
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    try {
      const response = await apiFetch('/api/auth/email-otp/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, otp: code, password }),
      });
      if (!response.ok) {
        setError(
          await readAuthError(response, 'Código incorreto ou expirado. Confira e tente de novo.'),
        );
        return;
      }
      // O reset pode autenticar o navegador; a entrada continua explícita, com a senha nova.
      await signOutOfPanel().catch(() => undefined);
      onDone();
    } catch {
      setError('Não foi possível conectar para redefinir a senha. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  async function resendCode() {
    if (resendSeconds > 0 || resending) return;
    setResending(true);
    setError('');
    try {
      if (await startPasswordResetCode(email, turnstileToken)) {
        setNotice(`Enviamos um novo código para ${email}.`);
        setResendSeconds(60);
      } else {
        setError('Não foi possível enviar o código. Tente novamente.');
      }
    } catch {
      setError('Não foi possível enviar o código. Tente novamente.');
    } finally {
      // O token vale uma vez só; o próximo reenvio pede outro desafio.
      setTurnstileToken('');
      setWidgetRound((round) => round + 1);
      setResending(false);
    }
  }

  return (
    <>
      <h1 id="login-title">Redefinir senha</h1>
      <p role="status">Se esse e-mail existir, você receberá um código de 6 dígitos.</p>
      <form className="access-form" onSubmit={resetPassword}>
        <AccessCodeField />
        <AccessPasswordField
          name="password"
          label="Nova senha"
          autoComplete="new-password"
          showStrength
        />
        <TurnstileWidget
          key={widgetRound}
          action="password-reset"
          onToken={setTurnstileToken}
          onError={() => setError('Não foi possível carregar a verificação. Recarregue a página.')}
        />
        <AccessError message={error} />
        <AccessNotice message={notice} />
        <AccessSubmit busy={submitting} label="Redefinir senha" busyLabel="Salvando…" />
        <AccessLink
          disabled={resendSeconds > 0 || resending || (turnstileRequired && !turnstileToken)}
          onClick={() => void resendCode()}
        >
          {resending
            ? 'Enviando…'
            : resendSeconds > 0
              ? `Reenviar código em ${resendSeconds} s`
              : 'Reenviar código'}
        </AccessLink>
      </form>
      <p className="access-hint">Não chegou? Veja o spam ou corrija o e-mail.</p>
      <AccessIdentity email={email} onSwitch={onSwitchEmail} />
    </>
  );
}

function PanelApp() {
  const [session, setSession] = useState<SessionView | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(consumeInviteTokenFromLocation);
  const [authMode, setAuthMode] = useState<'login' | 'forgot'>('login');
  // E-mail que já recebeu o código; com ele a tela mostra código + nova senha.
  const [passwordResetEmail, setPasswordResetEmail] = useState<string | null>(null);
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
  const [myAccount, setMyAccount] = useState(() => window.location.hash === myAccountHash);
  const [notifications, setNotifications] = useState(
    () => window.location.hash === notificationsHash,
  );
  // O tour segue a sub-rota (Etapas do Meu Assistente, aba do Perfil), não só a página.
  const [tourHash, setTourHash] = useState(() => window.location.hash);
  const setPage = useCallback((next: Page) => {
    setPageState(next);
    setMyAccount(false);
    setNotifications(false);
    setTourHash('#' + next);
    if (window.location.hash !== '#' + next) {
      window.history.pushState(null, '', '#' + next);
      // pushState não dispara hashchange: sem o evento, o tour, a etapa do
      // Meu Assistente e as abas do Perfil continuam na tela anterior.
      window.dispatchEvent(new Event('hashchange'));
    }
  }, []);
  useEffect(() => {
    const sync = () => {
      setPageState(pageFromLocation());
      setMyAccount(window.location.hash === myAccountHash);
      setNotifications(window.location.hash === notificationsHash);
      setTourHash(window.location.hash);
    };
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
  const [companyWhatsapp, setCompanyWhatsapp] = useState<CompanyProfile['whatsapp'] | null>(null);
  const [whatsappHealth, setWhatsappHealth] = useState<WhatsAppConnectionView | null>(null);
  // Chave da sessão já sondada: troca de empresa na mesma aba sonda de novo.
  const healthCheckedRef = useRef<string | null>(null);
  const [panelLoading, setPanelLoading] = useState(true);
  const [panelError, setPanelError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [conversationError, setConversationError] = useState('');
  // Contato aberto a partir de "Abrir no CRM" na Conversa (#A12).
  const [crmContactPhone, setCrmContactPhone] = useState<string | null>(null);
  const sessionContextRef = useRef(sessionContextKey(null));
  const selectedIdRef = useRef<string | null>(null);
  const supportTransitionRef = useRef(false);
  const [supportTransitioning, setSupportTransitioning] = useState(false);
  const [supportError, setSupportError] = useState('');
  // Pedido de entrada na tela Conversas. `token` muda a cada ação explícita
  // ("Abrir conversa"), porque no celular a tela Conversas já é a primeira a
  // abrir: sem um pedido novo ela continua montada e não relê a visão inicial.
  const [conversationEntry, setConversationEntry] = useState<{
    view: 'list' | 'chat';
    token: number;
  }>({ view: 'list', token: 0 });

  const [signup, setSignup] = useState<SignupSession | null>(() =>
    panelPathname() === '/cadastro' ? { step: 'account', email: '' } : null,
  );
  const commitSession = useCallback((nextSession: SessionView | null) => {
    advanceSessionGeneration();
    sessionContextRef.current = sessionContextKey(nextSession);
    setSession(nextSession);
  }, []);

  const renameSessionUser = useCallback((name: string) => {
    setSession((current) => (current ? { ...current, user: { ...current.user, name } } : current));
  }, []);

  const selectConversation = useCallback((id: string | null) => {
    selectedIdRef.current = id;
    setSelectedId(id);
  }, []);

  const clearPanelData = useCallback(() => {
    resetWaitingCustomers();
    selectedIdRef.current = null;
    setConversations([]);
    setActionCenter(null);
    setSettingsSummary(null);
    setCompanyWhatsapp(null);
    setWhatsappHealth(null);
    healthCheckedRef.current = null;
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

  // A lista do pop-up chega pelo mesmo state externo que a aba Pendências lê:
  // pergunta sem resposta e comprovante sem orçamento entram no selo do menu
  // sem uma segunda consulta ao banco.
  const waitingPendencies = useSyncExternalStore(
    subscribeWaitingCustomers,
    getWaitingSnapshot,
    getWaitingServerSnapshot,
  ).items;

  const pendingConversationIds = useMemo(() => {
    const ids = new Set<string>();
    actionCenter?.quotesAwaitingValue.items.forEach((item) => ids.add(item.conversationId));
    actionCenter?.paymentsAwaitingVerification.items.forEach((item) =>
      ids.add(item.conversationId),
    );
    actionCenter?.humanAttention.items.forEach(
      (item) => item.conversationId && ids.add(item.conversationId),
    );
    waitingPendencies.forEach((item) => ids.add(item.conversationId));
    return ids;
  }, [actionCenter, waitingPendencies]);

  // O selo do menu e a aba contam a mesma lista unificada: o centro de ações
  // mais o que só o pop-up conhece, sem duplicar item nem reconsultar o banco.
  const openPendencyCount = useMemo(
    () => pendencyCount(actionCenter) + waitingOnlyCount(actionCenter, waitingPendencies),
    [actionCenter, waitingPendencies],
  );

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
        if (nextSession) await resumeOnCurrentFirstStep(nextSession);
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
  }, [session, clearPanelData, commitSession, setPage]);

  usePanelResource<SettingsSummary>({
    key: () =>
      session && session.scope !== 'PLATFORM' && session.tenant.operationalStatus !== 'SUSPENDED'
        ? sessionContextRef.current
        : null,
    load: () => loadSettingsSummary(),
    onData: setSettingsSummary,
    classifyError: () => null,
  });

  // O rodapé usa a mesma resposta de perfil da aba WhatsApp; a chave muda ao
  // entrar no Perfil para os dois lerem o mesmo estado depois de uma conexão.
  usePanelResource<CompanyProfile['whatsapp']>({
    key: () =>
      session && session.scope !== 'PLATFORM' && session.tenant.operationalStatus !== 'SUSPENDED'
        ? `${sessionContextRef.current}:${page === 'perfil' ? 'perfil' : 'base'}`
        : null,
    load: async () => (await loadCompanyProfile()).whatsapp,
    onData: setCompanyWhatsapp,
    onClear: () => setCompanyWhatsapp(null),
    classifyError: () => null,
    wakeOnFocus: true,
  });

  // Sonda o canal uma vez ao abrir o painel. Ela não bloqueia a tela e uma
  // falha não muda nada visível; o backend respeita o cache de 3 min.
  const healthSessionKey = sessionContextKey(session);
  useEffect(() => {
    if (
      !session ||
      session.scope === 'PLATFORM' ||
      session.tenant.operationalStatus === 'SUSPENDED'
    )
      return;
    if (healthCheckedRef.current === healthSessionKey) return;
    healthCheckedRef.current = healthSessionKey;
    let active = true;
    void checkWhatsappHealth().then((view) => {
      if (active && view) setWhatsappHealth(view);
    });
    return () => {
      active = false;
    };
    // Só a chave da sessão importa: uma atualização do mesmo objeto de sessão
    // não pode descartar a sonda em andamento.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- incluir `session` reexecutaria o efeito a cada objeto novo de sessão e o cleanup cancelaria a sonda em andamento sem disparar outra, pois o guarda pela chave já a marcou como feita
  }, [healthSessionKey]);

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
      if (page !== 'hoje' && page !== 'conversas' && page !== 'pendencias') return null;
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
    // A aba Pendências segue o ritmo do pop-up: 1 minuto e acorda no foco da
    // janela. A Hoje e as Conversas continuam com a atualização do painel.
    intervalMs: page === 'pendencias' ? WAITING_REFRESH_MS : undefined,
    wakeOnFocus: page === 'pendencias',
  });

  const reloadCollections = collectionsResource.reload;
  useEffect(() => {
    if (page !== 'pendencias') return;
    // Resolver uma pendência pelo pop-up também tira o cartão da aba na hora.
    return onConversationChanged(() => {
      void reloadCollections();
    });
  }, [page, reloadCollections]);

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
    // Ao sair de Conversas o próximo acesso abre na lista: o pedido explícito
    // não fica valendo para a visita seguinte.
    if (page === 'conversas') return;
    setConversationEntry((current) =>
      current.view === 'list' ? current : { ...current, view: 'list' },
    );
  }, [page]);
  const now = useNow(30_000, Boolean(session));

  async function requestPasswordReset({
    email,
    turnstileToken,
  }: {
    email: string;
    turnstileToken: string;
  }): Promise<boolean> {
    if (submitting) return false;
    setSubmitting(true);
    setError('');
    setAuthNotice('');
    try {
      const response = await apiFetch('/api/auth/email-otp/send-verification-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email,
          type: 'forget-password',
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        if (body?.code === 'TURNSTILE_FAILED') {
          setError(
            authErrorMessage(body.code) ?? 'Não foi possível confirmar que você não é um robô.',
          );
          return false;
        }
      }
      if (response.status >= 500) {
        setError('Não foi possível enviar o código. Tente novamente.');
        return false;
      }
      // Resposta neutra sempre: existência de conta não vaza pelo texto da tela.
      setAuthNotice('Se esse e-mail existir, você receberá um código de 6 dígitos.');
      setPasswordResetEmail(email);
      return true;
    } catch {
      setError('Não foi possível conectar para enviar o código. Tente novamente.');
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const email = normalizeEmail(form.get('email'));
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
      await resumeOnCurrentFirstStep(nextSession);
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
    await resumeOnCurrentFirstStep(nextSession);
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
    setPasswordResetEmail(null);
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

  /** "Abrir no CRM" leva ao card do mesmo contato (#A12), não só ao quadro. */
  function openCrmContact(phone: string) {
    setCrmContactPhone(phone);
    setPage('crm');
  }

  useEffect(() => {
    if (page !== 'crm') setCrmContactPhone(null);
  }, [page]);

  function openPendingConversation(id: string) {
    setConversationEntry((current) => ({ view: 'chat', token: current.token + 1 }));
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
      if (panelPathname() === '/cadastro') window.history.replaceState(null, '', panelHref('/'));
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
          await resumeOnCurrentFirstStep(nextSession);
          commitSession(nextSession);
          leaveSignup();
        }}
      />
    );
  }

  if (!session && loginVerification) {
    return (
      <AccessShell titleId="email-code-title">
        <AccessCodeStep
          email={loginVerification.email}
          initialResendSeconds={60}
          onVerified={finishLoginVerification}
          onSwitchEmail={leaveLoginVerification}
        />
      </AccessShell>
    );
  }

  if (!session) {
    const openSignup = () => {
      setError('');
      setAuthNotice('');
      setSignup({ step: 'account', email: '' });
    };
    return (
      <AccessShell
        titleId="login-title"
        title={authMode === 'forgot' ? undefined : 'Que bom te ver de novo'}
        subtitle={authMode === 'forgot' ? undefined : 'Entre para ver quem está esperando você.'}
        tabs={
          authMode === 'forgot'
            ? undefined
            : {
                active: 'entrar' as const,
                onSelect: (tab) => {
                  if (tab === 'criar') openSignup();
                },
              }
        }
      >
        {authMode === 'forgot' ? (
          passwordResetEmail ? (
            <PasswordResetStep
              email={passwordResetEmail}
              onDone={() => {
                setPasswordResetEmail(null);
                setAuthMode('login');
                setError('');
                setAuthNotice('Senha redefinida. Entre com a nova senha.');
              }}
              onSwitchEmail={() => {
                setPasswordResetEmail(null);
                setError('');
                setAuthNotice('');
              }}
            />
          ) : (
            <ForgotPasswordForm
              busy={submitting}
              error={error}
              notice={authNotice}
              onSubmit={requestPasswordReset}
              onBack={() => {
                setAuthMode('login');
                setError('');
                setAuthNotice('');
              }}
            />
          )
        ) : (
          <>
            <form className="access-form" onSubmit={signIn}>
              <AccessTextField
                name="email"
                label="E-mail"
                type="email"
                autoComplete="email"
                autoFocus
              />
              <AccessPasswordField name="password" label="Senha" autoComplete="current-password" />
              <AccessError message={error} />
              <AccessNotice message={authNotice} />
              <AccessSubmit busy={submitting} label="Entrar" busyLabel="Entrando…" />
              <AccessLink
                inline
                onClick={() => {
                  setAuthMode('forgot');
                  setPasswordResetEmail(null);
                  setError('');
                  setAuthNotice('');
                }}
              >
                Esqueci a senha
              </AccessLink>
              <p className="access-switch">
                Ainda não tem conta?{' '}
                <AccessLink inline onClick={openSignup}>
                  Criar conta
                </AccessLink>
              </p>
            </form>
            <AccessLegalFooter />
          </>
        )}
      </AccessShell>
    );
  }

  if (session.scope === 'PLATFORM') {
    if (myAccount) {
      return (
        <MyAccountStandalone
          user={session.user}
          onSignOut={signOut}
          onNameSaved={renameSessionUser}
          onBack={() => setPage('hoje')}
        />
      );
    }
    return <PlatformPage user={session.user} onEnterSupport={enterSupport} onSignOut={signOut} />;
  }

  if (session.scope === 'TENANT' && session.tenant.operationalStatus === 'SUSPENDED') {
    return <SuspendedCompanyPage companyName={session.tenant.name} />;
  }

  // O assistente de configuração não é mais um portão: os passos abrem as
  // páginas reais do painel. Estas duas rotas continuam de pé por serem
  // destinos de ação (ligar a IA e voltar da conexão do WhatsApp) e agora
  // renderizam dentro do mesmo shell do painel (#401).
  const setupPath = panelPathname();
  const whatsappConnection =
    whatsappHealth || companyWhatsapp || settingsSummary
      ? connectionView(
          whatsappHealth ?? companyWhatsapp ?? settingsSummary?.whatsappConnection ?? null,
          settingsSummary?.whatsapp ?? null,
        )
      : null;
  const whatsappFooter = whatsappConnection ? whatsappFooterStatus(whatsappConnection, now) : null;
  const setupShell = (page: PanelPage, children: ReactNode) => (
    <AppShell
      page={page}
      onNavigate={(next) => window.location.assign(panelHref(`/#${next}`))}
      companyName={session.tenant.name}
      crmEnabled={Boolean(session.crmEnabled)}
      whatsappStatus={whatsappFooter}
      user={session.user}
      userRole={session.tenant.role === 'OWNER' ? 'Proprietário' : 'Integrante'}
      onSignOut={signOut}
      pendencyCount={openPendencyCount}
    >
      {children}
    </AppShell>
  );
  if (session.scope === 'TENANT' && setupPath === '/ligar-ia') {
    return (
      <ErrorBoundary resetKey={sessionContextKey(session)}>
        {setupShell('assistente', <AiActivationPage />)}
      </ErrorBoundary>
    );
  }
  if (session.scope === 'TENANT' && setupPath === '/conectar/retorno') {
    return (
      <ErrorBoundary resetKey={sessionContextKey(session)}>
        {setupShell(
          'perfil',
          <ConnectReturnRoute
            onContinue={() => void goToNextFirstStep(panelHref('/#perfil/whatsapp'))}
          />,
        )}
      </ErrorBoundary>
    );
  }

  return (
    <AppShell
      page={myAccount ? 'perfil' : page}
      onNavigate={setPage}
      companyName={session.tenant.name}
      crmEnabled={Boolean(session.crmEnabled)}
      whatsappStatus={whatsappFooter}
      user={session.user}
      userRole={session.tenant.role === 'OWNER' ? 'Proprietário' : 'Integrante'}
      onSignOut={signOut}
      pendencyCount={openPendencyCount}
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
          {session.scope === 'TENANT' && session.tenant.operationalStatus !== 'SUSPENDED' ? (
            <HumanAttentionNotice
              key={`human-attention:${session.tenant.id}`}
              onOpenConversation={openPendingConversation}
            />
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
      {panelError && page !== 'hoje' && page !== 'pendencias' && page !== 'conversas' ? (
        <p className="page-feedback error" role="alert">
          {panelError}
        </p>
      ) : null}
      {!myAccount && (page === 'conversas' || page === 'pendencias') ? (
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
            className={page === 'pendencias' ? 'active' : ''}
            type="button"
            aria-pressed={page === 'pendencias'}
            onClick={() => setPage('pendencias')}
          >
            Pendências
            {openPendencyCount > 0 ? (
              <span
                className="attendance-tab-count"
                aria-hidden="true"
                data-testid="pendencies-tab-count"
              >
                {openPendencyCount}
              </span>
            ) : null}
          </button>
        </div>
      ) : null}
      {myAccount ? (
        <MyAccountPage
          user={session.user}
          onNameSaved={renameSessionUser}
          onBack={() => setPage('hoje')}
        />
      ) : notifications ? (
        <NotificationsPage onBack={() => setPage('hoje')} />
      ) : (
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
                conversations={conversations}
                loading={panelLoading}
                error={panelError}
                onOpenPendingConversation={openPendingConversation}
                onRefresh={refreshCollections}
                onOpenConversations={() => setPage('conversas')}
              />
            ) : page === 'pendencias' ? (
              <PendenciesView
                actionCenter={actionCenter}
                conversations={conversations}
                loading={panelLoading}
                error={panelError}
                onRetry={() => void refreshCollections().catch(() => undefined)}
                onOpenConversation={openPendingConversation}
                onOpenConversations={() => setPage('conversas')}
              />
            ) : page === 'conversas' ? (
              <section className="standard-page">
                <ConversationsPage
                  conversations={conversations}
                  selectedId={selectedId}
                  detail={detail}
                  tenantId={session.tenant.id}
                  initialMobileView={conversationEntry.view}
                  openChatRequest={conversationEntry.token}
                  pendingConversationIds={pendingConversationIds}
                  pendingCount={openPendencyCount}
                  loading={panelLoading}
                  error={conversationError}
                  panelError={panelError}
                  crmEnabled={Boolean(session.crmEnabled)}
                  onOpen={openConversation}
                  onOpenCrmContact={openCrmContact}
                  onRetry={refreshCollections}
                />
              </section>
            ) : page === 'crm' && session.crmEnabled ? (
              <>
                <section className="standard-page">
                  <CrmPage
                    key={getSessionGeneration()}
                    onOpenConversation={(conversationId) => {
                      void openConversation(conversationId);
                      setPage('conversas');
                    }}
                  />
                </section>
                {crmContactPhone ? (
                  <Suspense fallback={null}>
                    <CrmContactByPhone
                      phone={crmContactPhone}
                      onClose={() => setCrmContactPhone(null)}
                      onOpenConversation={(conversationId) => {
                        void openConversation(conversationId);
                        setPage('conversas');
                      }}
                    />
                  </Suspense>
                ) : null}
              </>
            ) : page === 'assistente' ? (
              <section className="standard-page">
                <AssistantSettingsCard
                  key={getSessionGeneration()}
                  companyName={session.tenant.name}
                />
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
      )}
      {/* Pendências ainda não tem tour próprio; não herda o da Hoje nem o de Conversas. */}
      {page === 'pendencias' ? null : (
        <Tour page={myAccount ? 'perfil' : (tourScreenFromHash(tourHash) ?? page)} />
      )}
    </AppShell>
  );
}

/**
 * #/demo é uma demonstração só do navegador: ela não monta o painel, então
 * nenhuma leitura da empresa real acontece enquanto as telas de exemplo estão
 * à vista. Sair devolve a pessoa ao painel de verdade.
 */
export function App() {
  const [demoOpen, setDemoOpen] = useState(() => isDemoHash(window.location.hash));
  useEffect(() => {
    const sync = () => setDemoOpen(isDemoHash(window.location.hash));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  return (
    <ErrorBoundary wholePanel resetKey={demoOpen}>
      {demoOpen ? (
        <DemoApp
          onExit={() => {
            window.history.replaceState(null, '', '#hoje');
            setDemoOpen(false);
          }}
        />
      ) : (
        <PanelApp />
      )}
    </ErrorBoundary>
  );
}

function isDemoHash(hash: string) {
  return hash === '#/demo' || hash === '#demo';
}
