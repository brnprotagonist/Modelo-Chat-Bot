import {
  useConversationHistory,
  type ConversationMedia,
  type ConversationMessage,
} from './conversation-history.js';
import {
  type FormEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  advanceSessionGeneration,
  apiFetch,
  fetchProtectedMedia,
  getSessionGeneration,
  sessionExpiredEvent,
  setSupportTenantId,
} from './api.js';
import { usePanelResource } from './panel-resource.js';
import { AlertBanners } from './alert-banners.js';
import { SubscriptionBanner } from './subscription-panel.js';
import { InvitePage } from './invite.js';
import {
  EmailCodeForm,
  RESEND_COOLDOWN_SECONDS,
  SignupPage,
  sendVerificationCode,
  signupResume,
  type SignupSession,
} from './signup.js';
import { SetupAssistant } from './setup-assistant.js';
import { PlatformPage } from './platform.js';
import { ProfileMenu, signOutOfPanel } from './profile-menu.js';
const SettingsPage = lazy(() =>
  import('./settings.js').then((module) => ({ default: module.SettingsPage })),
);
const AssistantSettingsCard = lazy(() =>
  import('./assistant.js').then((module) => ({ default: module.AssistantSettingsCard })),
);
const CrmPage = lazy(() => import('./crm.js').then((module) => ({ default: module.CrmPage })));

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

type ControlState = 'AI_ACTIVE' | 'HUMAN_ACTIVE';
type Page = 'hoje' | 'conversas' | 'perfil' | 'assistente' | 'crm';
type Temperature = 'FRIO' | 'MORNO' | 'QUENTE';

type OpportunitySummary = {
  id: string;
  temperature: Temperature;
  signals: string[];
  classificationReason: string;
  nextBestAction: string;
  summary: {
    facts: Array<{ key: string; value: string }>;
    updates: Array<{ key: string; value: string }>;
    objection: string | null;
  };
};

type Conversation = {
  id: string;
  controlState: ControlState;
  humanOwnerAuthSubject: string | null;
  contact: {
    name: string | null;
    whatsappUserId: string;
    relationship: 'LEAD' | 'CUSTOMER';
    stage?: string;
  };
  lastMessage: { id: string; type: string; body: string | null; sentAt: string } | null;
  opportunity: OpportunitySummary | null;
};

type ConversationDetail = {
  id: string;
  controlState: ControlState;
  humanOwnerAuthSubject: string | null;
  contact: { name: string | null; whatsappUserId: string };
  messages: ConversationMessage[];
  messagePage?: { nextCursor: string | null };
};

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
const shortTime = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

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

function deliveryStatusLabel(
  status: 'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
  errorCodes: number[],
) {
  if (status === 'FAILED') {
    return errorCodes.includes(131047) ? 'Falhou: janela de 24h encerrada' : 'Falhou no WhatsApp';
  }
  if (status === 'READ') return 'Lida';
  if (status === 'DELIVERED') return 'Entregue';
  if (status === 'SENT') return 'Enviada';
  return 'Aceita pelo WhatsApp';
}

function ProtectedMediaPreview({
  conversationId,
  media,
}: {
  conversationId: string;
  media: ConversationMedia;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (media.storageStatus !== 'STORED') return;
    const controller = new AbortController();
    let active = true;
    let currentUrl: string | null = null;

    void fetchProtectedMedia(
      `/api/conversations/${conversationId}/media/${media.id}`,
      controller.signal,
    )
      .then((blob) => {
        if (!active) return;
        currentUrl = URL.createObjectURL(blob);
        setObjectUrl(currentUrl);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted && active) setFailed(true);
      });

    return () => {
      active = false;
      controller.abort();
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [conversationId, media.id, media.storageStatus]);

  if (media.storageStatus !== 'STORED') return <span>Arquivo não disponível</span>;
  if (failed) return <span>Não foi possível carregar o arquivo</span>;
  if (!objectUrl) return <span>Carregando arquivo…</span>;

  if (media.kind === 'IMAGE') {
    return (
      <img loading="lazy" src={objectUrl} alt={media.filename ?? 'Foto enviada pelo cliente'} />
    );
  }
  if (media.kind === 'AUDIO') {
    return <audio controls preload="metadata" src={objectUrl} />;
  }
  return (
    <a href={objectUrl} target="_blank" rel="noreferrer">
      Abrir {media.filename ?? 'documento'}
    </a>
  );
}

function contactLabel(contact: { name: string | null; whatsappUserId: string }) {
  return contact.name ?? contact.whatsappUserId;
}

function temperatureLabel(temperature: Temperature | undefined) {
  if (temperature === 'QUENTE') return 'Lead quente';
  if (temperature === 'MORNO') return 'Lead morno';
  if (temperature === 'FRIO') return 'Lead frio';
  return 'Contato';
}

function interestFromOpportunity(opportunity: OpportunitySummary | null) {
  if (!opportunity) return null;
  return (
    opportunity.summary.facts.find((fact) =>
      ['interest', 'interesse', 'item', 'serviço', 'servico'].includes(fact.key.toLowerCase()),
    )?.value ?? null
  );
}

type ReadableSummaryFact = { label: string; value: string; priority: number; order: number };

const summaryFactMeta: Record<string, { group: string; label: string; priority: number }> = {
  item: { group: 'piece', label: 'Peça / serviço', priority: 1 },
  peca: { group: 'piece', label: 'Peça / serviço', priority: 1 },
  peça: { group: 'piece', label: 'Peça / serviço', priority: 1 },
  peca_reforma: { group: 'piece', label: 'Peça / serviço', priority: 1 },
  peca_da_foto_atual: { group: 'piece', label: 'Peça / serviço', priority: 1 },
  servico: { group: 'piece', label: 'Peça / serviço', priority: 1 },
  serviço: { group: 'piece', label: 'Peça / serviço', priority: 1 },
  objetivo: { group: 'objective', label: 'Objetivo', priority: 2 },
  objetivo_cliente: { group: 'objective', label: 'Objetivo', priority: 2 },
  objetivo_do_cliente: { group: 'objective', label: 'Objetivo', priority: 2 },
  problema: { group: 'problem', label: 'Problema relatado', priority: 3 },
  problema_relatado: { group: 'problem', label: 'Problema relatado', priority: 3 },
  dor_principal: { group: 'problem', label: 'Problema relatado', priority: 3 },
  estado: { group: 'condition', label: 'Estado atual', priority: 4 },
  estado_atual: { group: 'condition', label: 'Estado atual', priority: 4 },
  estado_aparente_da_peca: { group: 'condition', label: 'Estado atual', priority: 4 },
  material: { group: 'material', label: 'Material', priority: 5 },
  tecido: { group: 'material', label: 'Material', priority: 5 },
  revestimento: { group: 'material', label: 'Material', priority: 5 },
  medida: { group: 'measure', label: 'Medidas', priority: 6 },
  medidas: { group: 'measure', label: 'Medidas', priority: 6 },
  localizacao: { group: 'location', label: 'Localização', priority: 7 },
  localização: { group: 'location', label: 'Localização', priority: 7 },
  visita_tecnica: { group: 'visit', label: 'Visita técnica', priority: 8 },
  interesse_visita: { group: 'visit', label: 'Visita técnica', priority: 8 },
  orcamento: { group: 'quote', label: 'Orçamento', priority: 9 },
  orçamento: { group: 'quote', label: 'Orçamento', priority: 9 },
  evidencia_enviada: { group: 'evidence', label: 'Evidências recebidas', priority: 10 },
  evidencia_recebida: { group: 'evidence', label: 'Evidências recebidas', priority: 10 },
  fotos_recebidas: { group: 'evidence', label: 'Evidências recebidas', priority: 10 },
  tempo_de_uso: { group: 'usage', label: 'Tempo de uso', priority: 11 },
};

function humanizeSummaryKey(key: string) {
  const words = key.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Detalhe';
}

function readableSummaryFacts(facts: Array<{ key: string; value: string }>) {
  const grouped = new Map<string, ReadableSummaryFact>();
  facts.forEach((fact, order) => {
    const key = fact.key.trim().toLowerCase();
    const value = fact.value.trim();
    if (!value || ['interest', 'interesse'].includes(key)) return;
    const meta = summaryFactMeta[key];
    const group = meta?.group ?? key;
    grouped.set(group, {
      label: meta?.label ?? humanizeSummaryKey(fact.key),
      value,
      priority: meta?.priority ?? 99,
      order,
    });
  });
  return [...grouped.values()].sort(
    (left, right) => left.priority - right.priority || left.order - right.order,
  );
}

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

function navTo(
  event: React.MouseEvent<HTMLAnchorElement>,
  page: Page,
  setPage: (page: Page) => void,
) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  setPage(page);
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

function ConversationList({
  conversations,
  selectedId,
  pendingConversationIds,
  onOpen,
}: {
  conversations: Conversation[];
  selectedId: string | null;
  pendingConversationIds: Set<string>;
  onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'hot' | 'admin' | 'human' | 'ai'>('all');
  const [query, setQuery] = useState('');
  const visible = conversations.filter((conversation) => {
    const matchesFilter =
      filter === 'all' ||
      (filter === 'hot' && conversation.opportunity?.temperature === 'QUENTE') ||
      (filter === 'admin' && pendingConversationIds.has(conversation.id)) ||
      (filter === 'human' && conversation.controlState === 'HUMAN_ACTIVE') ||
      (filter === 'ai' && conversation.controlState === 'AI_ACTIVE');
    const haystack =
      `${contactLabel(conversation.contact)} ${conversation.lastMessage?.body ?? ''}`.toLowerCase();
    return matchesFilter && haystack.includes(query.toLowerCase());
  });

  return (
    <section className="conversation-list-panel" aria-label="Lista de conversas">
      <div className="panel-heading compact">
        <div>
          <h2>Conversas</h2>
        </div>
        <span className="count-pill">{conversations.length}</span>
      </div>
      <label className="search-field compact-search">
        <span className="sr-only">Buscar conversas</span>
        <input
          aria-label="Buscar conversas"
          type="search"
          placeholder="Buscar conversa"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="conversation-filters" aria-label="Filtros de conversas">
        {[
          ['all', 'Todos'],
          ['hot', 'Quentes'],
          ['admin', 'Pendentes'],
          ['human', 'Humano'],
          ['ai', 'IA'],
        ].map(([value, label]) => (
          <button
            className={filter === value ? 'active' : ''}
            key={value}
            type="button"
            onClick={() => setFilter(value as typeof filter)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="conversation-scroll">
        {visible.length === 0 ? (
          <p className="empty-state compact-empty">Nenhuma conversa neste filtro.</p>
        ) : (
          visible.map((conversation) => (
            <button
              className={`conversation-card ${selectedId === conversation.id ? 'selected' : ''}`}
              key={conversation.id}
              type="button"
              onClick={() => onOpen(conversation.id)}
            >
              <span className="avatar" aria-hidden="true">
                {contactLabel(conversation.contact).slice(0, 1).toUpperCase()}
              </span>
              <span className="conversation-copy">
                <span className="conversation-line">
                  <strong>{contactLabel(conversation.contact)}</strong>
                  <time>
                    {conversation.lastMessage
                      ? shortTime.format(new Date(conversation.lastMessage.sentAt))
                      : ''}
                  </time>
                </span>
                <span className="conversation-line muted">
                  <span
                    className={`temperature-dot ${conversation.opportunity?.temperature?.toLowerCase() ?? 'neutral'}`}
                  />
                  <span>{temperatureLabel(conversation.opportunity?.temperature)}</span>
                  <span>{conversation.controlState === 'HUMAN_ACTIVE' ? 'Humano' : 'IA'}</span>
                </span>
                <span className="message-preview">
                  {conversation.lastMessage?.body ??
                    (conversation.lastMessage
                      ? `Mensagem ${conversation.lastMessage.type}`
                      : 'Sem mensagens')}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
    </section>
  );
}

function ConversationChat({
  detail,
  tenantId,
  error,
  view,
  onShowContact,
}: {
  detail: ConversationDetail | null;
  tenantId: string;
  error: string;
  view: 'list' | 'chat' | 'context';
  onShowContact: () => void;
}) {
  const historyRef = useRef<HTMLDivElement>(null);
  const openedConversationIdRef = useRef<string | null>(null);
  const history = useConversationHistory(detail, tenantId, historyRef);
  const conversationId = detail?.id ?? null;

  useLayoutEffect(() => {
    if (!conversationId || openedConversationIdRef.current === conversationId) return;
    const history = historyRef.current;
    if (!history || history.clientHeight === 0) return;
    openedConversationIdRef.current = conversationId;
    history.scrollTop = history.scrollHeight;
    const frame = window.requestAnimationFrame(() => {
      history.scrollTop = history.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [conversationId, view]);

  return (
    <section className="conversation-detail" aria-label="Conversa aberta">
      {!detail ? (
        error ? (
          <p className="error inline-feedback" role="alert">
            {error}
          </p>
        ) : (
          <p className="empty-state">Selecione uma conversa.</p>
        )
      ) : history.denied ? (
        <p className="error inline-feedback" role="alert">
          {history.error}
        </p>
      ) : (
        <>
          <div className="conversation-detail-header">
            <div className="contact-heading">
              <span className="avatar large" aria-hidden="true">
                {contactLabel(detail.contact).slice(0, 1).toUpperCase()}
              </span>
              <div>
                <h2>{contactLabel(detail.contact)}</h2>
                <span>
                  {detail.controlState === 'HUMAN_ACTIVE'
                    ? 'Atendimento humano'
                    : 'Assistente ativo'}
                </span>
              </div>
            </div>
            <div className="conversation-badges">
              <button className="secondary contact-toggle" type="button" onClick={onShowContact}>
                Ver contato
              </button>
            </div>
          </div>
          <div ref={historyRef} className="message-history" aria-label="Histórico da conversa">
            {history.showNavigation ? (
              <nav
                className="conversation-history-navigation"
                aria-label="Navegação do histórico"
                aria-busy={history.pending}
              >
                <span>{history.historical ? 'Histórico' : 'Recentes'}</span>
                <button
                  className="secondary"
                  type="button"
                  aria-label="Mensagens anteriores"
                  disabled={history.pending || !history.hasOlder}
                  onClick={history.older}
                >
                  Anteriores
                </button>
                {history.hasNewer ? (
                  <button
                    className="secondary"
                    type="button"
                    aria-label="Mensagens mais recentes"
                    disabled={history.pending}
                    onClick={history.newer}
                  >
                    Mais recentes
                  </button>
                ) : null}
                {history.historical ? (
                  <button
                    className="secondary"
                    type="button"
                    aria-label="Voltar às recentes"
                    onClick={history.recent}
                  >
                    Recentes
                  </button>
                ) : null}
                {history.pending ? <small role="status">Carregando…</small> : null}
                {history.error ? (
                  <p className="error" role="alert">
                    {history.error}
                  </p>
                ) : null}
                {history.retry ? (
                  <button
                    className="secondary"
                    type="button"
                    disabled={history.pending}
                    onClick={history.retry}
                  >
                    Tentar novamente
                  </button>
                ) : null}
              </nav>
            ) : null}
            {history.messages.length === 0 ? (
              <p className="empty-state compact-empty">Nenhuma mensagem ainda.</p>
            ) : (
              history.messages.map((message) => (
                <article
                  className={`message ${message.direction === 'OUTBOUND' ? 'outbound' : 'inbound'}`}
                  key={message.id}
                  data-message-id={message.id}
                >
                  {message.media && !message.media.contentExpired ? (
                    <div className="media-preview">
                      <strong>
                        {message.media.kind === 'IMAGE'
                          ? 'Foto'
                          : message.media.kind === 'AUDIO'
                            ? 'Áudio'
                            : 'Documento'}
                      </strong>
                      <ProtectedMediaPreview conversationId={detail.id} media={message.media} />
                      {message.media.kind !== 'DOCUMENT' ? (
                        <span>{message.media.filename ?? 'Arquivo recebido'}</span>
                      ) : null}
                      {message.media.transcript ? <p>{message.media.transcript}</p> : null}
                    </div>
                  ) : null}
                  {message.body ? (
                    <p>{message.body}</p>
                  ) : !message.media || message.media.contentExpired ? (
                    <p className="message-content-unavailable">Mensagem sem conteúdo disponível.</p>
                  ) : null}
                  {message.direction === 'OUTBOUND' && message.deliveryStatus ? (
                    <span
                      className={`delivery-status ${
                        message.deliveryStatus === 'FAILED' ? 'failed' : ''
                      }`}
                    >
                      {deliveryStatusLabel(message.deliveryStatus, message.deliveryErrorCodes)}
                    </span>
                  ) : null}
                  <time>{shortTime.format(new Date(message.sentAt))}</time>
                </article>
              ))
            )}
          </div>
          {error ? (
            <p className="error inline-feedback" role="alert">
              {error}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

function CommercialContext({
  conversation,
  detail,
  onClose,
}: {
  conversation: Conversation | null;
  detail: ConversationDetail | null;
  onClose: () => void;
}) {
  const opportunity = conversation?.opportunity ?? null;
  const interest = interestFromOpportunity(opportunity);
  const summaryText = readableSummaryFacts(opportunity?.summary.facts ?? [])
    .slice(0, 3)
    .map((fact) => `${fact.label}: ${fact.value}`)
    .join(' · ');
  const controlState = detail?.controlState ?? conversation?.controlState;
  return (
    <aside className="commercial-context" aria-label="Contexto comercial">
      {!conversation ? (
        <p className="empty-state compact-empty">Selecione uma conversa para ver o contexto.</p>
      ) : (
        <>
          <div className="contact-sheet-heading">
            <strong>Contato</strong>
            <button
              className="secondary"
              type="button"
              aria-label="Recolher ficha do contato"
              onClick={onClose}
            >
              ×
            </button>
          </div>
          <div className="context-profile">
            <span className="avatar large" aria-hidden="true">
              {contactLabel(conversation.contact).slice(0, 1).toUpperCase()}
            </span>
            <div>
              <h2>{contactLabel(conversation.contact)}</h2>
              <span
                className={`temperature-badge ${opportunity?.temperature?.toLowerCase() ?? 'neutral'}`}
              >
                {temperatureLabel(opportunity?.temperature)}
              </span>
            </div>
          </div>
          <dl className="context-list">
            {interest ? (
              <div>
                <dt>Interesse</dt>
                <dd>{interest}</dd>
              </div>
            ) : null}
            {opportunity?.nextBestAction ? (
              <div className="context-next-action">
                <dt>Próxima ação</dt>
                <dd>{opportunity.nextBestAction}</dd>
              </div>
            ) : null}
          </dl>
          <details className="context-details">
            <summary>Detalhes comerciais</summary>
            <dl className="context-list">
              <div className="context-summary">
                <dt>Resumo</dt>
                <dd>
                  <p>{summaryText || 'Sem resumo comercial suficiente.'}</p>
                </dd>
              </div>
              <div className="context-reason">
                <dt>Motivo da classificação</dt>
                <dd>{opportunity?.classificationReason ?? 'Sem classificação ainda.'}</dd>
              </div>
              <div>
                <dt>Etapa</dt>
                <dd>{conversation?.contact.stage ?? 'Novo'}</dd>
              </div>
              <div>
                <dt>Estado da conversa</dt>
                <dd>{controlState === 'HUMAN_ACTIVE' ? 'Atendimento humano' : 'Com assistente'}</dd>
              </div>
            </dl>
          </details>
        </>
      )}
    </aside>
  );
}

function ConversationWorkspace({
  conversations,
  selectedId,
  detail,
  tenantId,
  pendingConversationIds,
  error,
  onOpen,
  initialMobileView = 'list',
}: {
  conversations: Conversation[];
  selectedId: string | null;
  detail: ConversationDetail | null;
  tenantId: string;
  pendingConversationIds: Set<string>;
  error: string;
  onOpen: (id: string) => void;
  initialMobileView?: 'list' | 'chat';
}) {
  const [mobileView, setMobileView] = useState<'list' | 'chat' | 'context'>(initialMobileView);
  const [contactOpen, setContactOpen] = useState(true);
  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  return (
    <div className={`conversation-workspace ${contactOpen ? 'contact-open' : 'contact-closed'}`}>
      <div className="mobile-workspace-toolbar" aria-label="Navegação da conversa">
        {mobileView !== 'list' ? (
          <button className="secondary" type="button" onClick={() => setMobileView('list')}>
            Voltar para lista
          </button>
        ) : (
          <span />
        )}
        {mobileView === 'chat' ? (
          <button
            className="secondary"
            type="button"
            onClick={() => {
              setContactOpen(true);
              setMobileView('context');
            }}
          >
            Ver contato
          </button>
        ) : mobileView === 'context' ? (
          <button className="secondary" type="button" onClick={() => setMobileView('chat')}>
            Voltar para conversa
          </button>
        ) : null}
      </div>
      <div
        className={`workspace-pane ${mobileView === 'list' ? 'mobile-active' : 'mobile-inactive'}`}
      >
        <ConversationList
          conversations={conversations}
          selectedId={selectedId}
          pendingConversationIds={pendingConversationIds}
          onOpen={(id) => {
            onOpen(id);
            setMobileView('chat');
          }}
        />
      </div>
      <div
        className={`workspace-pane ${mobileView === 'chat' ? 'mobile-active' : 'mobile-inactive'}`}
      >
        <ConversationChat
          key={getSessionGeneration() + ':' + selectedId}
          detail={detail?.id === selectedId ? detail : null}
          tenantId={tenantId}
          error={error}
          view={mobileView}
          onShowContact={() => {
            setContactOpen(true);
            setMobileView('context');
          }}
        />
      </div>
      <div
        className={`workspace-pane contact-pane ${mobileView === 'context' ? 'mobile-active' : 'mobile-inactive'}`}
        hidden={!contactOpen}
      >
        <CommercialContext
          conversation={selected}
          detail={detail}
          onClose={() => {
            setContactOpen(false);
            setMobileView('chat');
          }}
        />
      </div>
    </div>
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

const navigation: Array<{ page: Page; label: string }> = [
  { page: 'conversas', label: 'Atendimento' },
  { page: 'crm', label: 'CRM' },
  { page: 'assistente', label: 'Assistente' },
];

function consumeInviteTokenFromLocation() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get('invite');
  if (token) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
  return token;
}

async function sendPasswordResetCode(email: string): Promise<boolean> {
  const response = await apiFetch('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, type: 'forget-password' }),
  });
  return response.ok;
}

/** Código e nova senha na mesma tela; o reset por OTP do Neon Auth encerra as outras sessões. */
function PasswordResetForm({
  email,
  onDone,
  onSwitchEmail,
  onBackToLogin,
}: {
  email: string;
  onDone: () => void;
  onSwitchEmail: () => void;
  onBackToLogin: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(RESEND_COOLDOWN_SECONDS);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(() => setResendSeconds((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const code = String(form.get('code') ?? '').replace(/\D/g, '');
    const password = String(form.get('password') ?? '');
    if (code.length !== 6) {
      setError('Digite os 6 dígitos do código.');
      return;
    }
    if (password.length < 8) {
      setError('A senha precisa ter pelo menos 8 caracteres.');
      return;
    }
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/auth/email-otp/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, otp: code, password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        setError(
          body?.code === 'TOO_MANY_ATTEMPTS'
            ? 'Muitas tentativas. Peça um novo código.'
            : 'Código incorreto ou expirado. Peça um novo código.',
        );
        return;
      }
      onDone();
    } catch {
      setError('Não foi possível conectar para salvar a nova senha. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  async function resendCode() {
    if (resendSeconds > 0 || resending) return;
    setResending(true);
    setError('');
    try {
      if (await sendPasswordResetCode(email)) {
        setNotice(`Enviamos um novo código para ${email}.`);
        setResendSeconds(RESEND_COOLDOWN_SECONDS);
      } else {
        setError('Não foi possível enviar o código. Tente novamente.');
      }
    } catch {
      setError('Não foi possível enviar o código. Tente novamente.');
    } finally {
      setResending(false);
    }
  }

  return (
    <>
      <h1 id="login-title">Redefinir senha</h1>
      <p role="status">Se esse e-mail existir, enviamos um código para {email}.</p>
      <form onSubmit={submitReset}>
        <label>
          Código
          <input
            className="signup-code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
          />
        </label>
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
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <p>{notice}</p> : null}
        <button type="submit" disabled={submitting}>
          {submitting ? 'Salvando…' : 'Salvar nova senha'}
        </button>
        <button
          className="auth-link"
          type="button"
          disabled={resendSeconds > 0 || resending}
          onClick={() => void resendCode()}
        >
          {resending
            ? 'Enviando…'
            : resendSeconds > 0
              ? `Reenviar código em ${resendSeconds} s`
              : 'Reenviar código'}
        </button>
        <button className="auth-link" type="button" onClick={onBackToLogin}>
          Voltar para login
        </button>
      </form>
      <p>Não chegou? Veja o spam ou corrija o e-mail.</p>
      <p className="signup-identity">
        Redefinindo a senha de {email}
        {' · '}
        <button className="auth-link" type="button" onClick={onSwitchEmail}>
          Usar outro e-mail
        </button>
      </p>
    </>
  );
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
  const [authMode, setAuthMode] = useState<'login' | 'forgot' | 'reset'>('login');
  const [resetEmail, setResetEmail] = useState('');
  const [authNotice, setAuthNotice] = useState('');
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [conversationEntryView, setConversationEntryView] = useState<'list' | 'chat'>('list');

  const [signup, setSignup] = useState<SignupSession | null>(() =>
    window.location.pathname === '/cadastro' ? { step: 'account', email: '' } : null,
  );
  const [loginCodeEmail, setLoginCodeEmail] = useState('');
  // A senha do login não confirmado fica só aqui para entrar de novo depois do código.
  const pendingLoginRef = useRef<{ email: string; password: string } | null>(null);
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
    if (!mobileMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [mobileMenuOpen]);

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
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setAuthNotice('');
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '')
      .trim()
      .toLowerCase();
    try {
      // A resposta é ignorada de propósito: e-mail inexistente vê a mesma tela do existente.
      await apiFetch('/api/auth/email-otp/send-verification-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, type: 'forget-password' }),
      });
      setResetEmail(email);
      setAuthMode('reset');
    } catch {
      setError('Não foi possível conectar. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  function finishPasswordReset() {
    setAuthMode('login');
    setResetEmail('');
    setError('');
    setAuthNotice('Senha redefinida. Entre com a nova senha.');
  }

  async function startLoginVerification(email: string, password: string) {
    if (!(await sendVerificationCode(email))) {
      setError('Não foi possível enviar o código. Tente novamente.');
      return;
    }
    pendingLoginRef.current = { email, password };
    setError('');
    setAuthNotice('');
    setLoginCodeEmail(email);
  }

  async function completeVerifiedLogin() {
    const pending = pendingLoginRef.current;
    if (!pending) {
      setLoginCodeEmail('');
      setError('Digite a senha novamente para entrar.');
      return;
    }
    const response = await apiFetch('/api/auth/sign-in/email', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pending),
    });
    if (!response.ok) {
      pendingLoginRef.current = null;
      setLoginCodeEmail('');
      setError('Não foi possível entrar. Digite a senha novamente.');
      return;
    }
    const nextSession = await loadSession();
    if (!nextSession) {
      const resume = await signupResume();
      if (resume) {
        pendingLoginRef.current = null;
        setLoginCodeEmail('');
        setSignup(resume);
        return;
      }
      pendingLoginRef.current = null;
      setLoginCodeEmail('');
      setError('Login realizado, mas a sessão não foi mantida. Tente novamente.');
      return;
    }
    pendingLoginRef.current = null;
    setLoginCodeEmail('');
    commitSession(nextSession);
  }

  async function cancelLoginVerification() {
    pendingLoginRef.current = null;
    setLoginCodeEmail('');
    setError('');
    await signOutOfPanel();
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
      if (response.status === 403) {
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        if (body?.code === 'EMAIL_NOT_VERIFIED') {
          await startLoginVerification(email, password);
          return;
        }
      }
      if (!response.ok) {
        setError('E-mail ou senha inválidos.');
        return;
      }
      const nextSession = await loadSession();
      if (!nextSession) {
        const resume = await signupResume();
        if (resume) {
          if (resume.step === 'verify') await sendVerificationCode(resume.email);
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
    setMobileMenuOpen(false);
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

  if (checking)
    return (
      <main className="center-card" role="status">
        Carregando painel…
      </main>
    );

  if (!session && loginCodeEmail) {
    return (
      <main className="login-page">
        <section className="login-card" aria-labelledby="login-verify-title">
          <span className="brand-wordmark" role="img" aria-label="Pulso" />
          <h1 id="login-verify-title">Confirme seu e-mail</h1>
          <p role="status">Enviamos um código para {loginCodeEmail}.</p>
          <EmailCodeForm
            email={loginCodeEmail}
            initialResendSeconds={60}
            onVerified={completeVerifiedLogin}
            onSwitchEmail={cancelLoginVerification}
          />
        </section>
      </main>
    );
  }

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

  if (!session) {
    return (
      <main className="login-page">
        <section className="login-card" aria-labelledby="login-title">
          <span className="brand-wordmark" role="img" aria-label="Pulso" />
          {authMode === 'reset' ? (
            <PasswordResetForm
              email={resetEmail}
              onDone={finishPasswordReset}
              onSwitchEmail={() => {
                setAuthMode('forgot');
                setResetEmail('');
                setError('');
                setAuthNotice('');
              }}
              onBackToLogin={() => {
                setAuthMode('login');
                setError('');
                setAuthNotice('');
              }}
            />
          ) : authMode === 'forgot' ? (
            <>
              <h1 id="login-title">Recuperar senha</h1>
              <p>
                Informe seu e-mail e enviaremos um código de 6 dígitos para criar uma nova senha.
              </p>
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
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Enviando…' : 'Enviar código'}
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
      <SetupAssistant tenantName={session.tenant.name} owner={session.user} onDone={finishSetup} />
    );
  }

  return (
    <div className="shell">
      <aside className="desktop-sidebar">
        <div className="brand-lockup">
          <img
            className="brand-logo brand-logo-sidebar"
            src="/pulso-wordmark-light.svg"
            alt="Pulso"
          />
          <span>Painel ADM</span>
        </div>
        <nav aria-label="Navegação principal">
          {navigation
            .filter((item) => item.page !== 'crm' || session.crmEnabled)
            .map((item) => (
              <a
                key={item.page}
                className={
                  page === item.page || (item.page === 'conversas' && page === 'hoje')
                    ? 'active'
                    : undefined
                }
                href={`#${item.page}`}
                onClick={(event) => navTo(event, item.page, setPage)}
              >
                {item.label}
              </a>
            ))}
        </nav>
        <div className="whatsapp-status" aria-label="Status do WhatsApp">
          <span className="status-dot" />
          <div>
            <strong>
              {settingsSummary?.whatsapp.integrationCount
                ? 'WhatsApp aguardando verificação'
                : 'WhatsApp não configurado'}
            </strong>
          </div>
        </div>
      </aside>

      <main className="app-main" id={page}>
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
        <header className="app-header">
          <div className="company-heading">
            <h1>{session.tenant.name}</h1>
            <button
              className="icon-button secondary company-settings"
              type="button"
              aria-label="Perfil da empresa"
              title="Perfil da empresa"
              aria-pressed={page === 'perfil'}
              onClick={() => {
                setPage('perfil');
                setMobileMenuOpen(false);
              }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <path d="m9 3-.6 2.5-2 .9L4 5.7 2 9l1.8 1.8v2.4L2 15l2 3.3 2.4-.7 2 .9L9 21h4l.6-2.5 2-.9 2.4.7 2-3.3-1.8-1.8v-2.4L20 9l-2-3.3-2.4.7-2-.9L13 3Z" />
                <circle cx="11" cy="12" r="3" />
              </svg>
            </button>
          </div>
          <div className="user-menu">
            {session.platformAdminAccess ? (
              <button
                className="secondary"
                type="button"
                disabled={supportTransitioning}
                onClick={() => void exitSupport()}
                aria-label="Voltar à administração"
              >
                Administração
              </button>
            ) : null}
            <ProfileMenu user={session.user} onSignOut={signOut} />
          </div>
        </header>

        {panelError ? (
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
          {page === 'hoje' ? (
            <TodayPage
              actionCenter={actionCenter}
              loading={panelLoading}
              error=""
              onOpenPendingConversation={openPendingConversation}
              onRefresh={refreshCollections}
            />
          ) : page === 'conversas' ? (
            <section className="standard-page">
              <ConversationWorkspace
                conversations={conversations}
                selectedId={selectedId}
                detail={detail}
                tenantId={session.tenant.id}
                initialMobileView={conversationEntryView}
                pendingConversationIds={pendingConversationIds}
                error={conversationError}
                onOpen={openConversation}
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
        </Suspense>
      </main>
      <nav className="mobile-navigation" aria-label="Navegação mobile">
        <button
          className={page === 'conversas' || page === 'hoje' ? 'active' : ''}
          type="button"
          onClick={() => {
            setPage('conversas');
            setMobileMenuOpen(false);
          }}
        >
          Atendimento
        </button>
        {session.crmEnabled ? (
          <button
            className={page === 'crm' ? 'active' : ''}
            type="button"
            onClick={() => {
              setPage('crm');
              setMobileMenuOpen(false);
            }}
          >
            CRM
          </button>
        ) : null}
        <button
          className={mobileMenuOpen ? 'active' : ''}
          type="button"
          onClick={() => setMobileMenuOpen(true)}
        >
          Mais
        </button>
      </nav>
      {mobileMenuOpen ? (
        <div className="mobile-more-backdrop" onClick={() => setMobileMenuOpen(false)}>
          <section
            className="mobile-more"
            role="dialog"
            aria-label="Mais opções"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              autoFocus
              onClick={() => {
                setPage('assistente');
                setMobileMenuOpen(false);
              }}
            >
              Assistente
            </button>
            <button
              type="button"
              onClick={() => {
                setPage('perfil');
                setMobileMenuOpen(false);
              }}
            >
              Perfil da empresa
            </button>
            <button className="secondary" type="button" onClick={() => setMobileMenuOpen(false)}>
              Fechar
            </button>
          </section>
        </div>
      ) : null}
    </div>
  );
}
