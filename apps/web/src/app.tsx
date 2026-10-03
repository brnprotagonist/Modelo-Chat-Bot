import {
  type FormEvent,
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
import { InvitePage } from './invite.js';
import { PlatformPage } from './platform.js';
import { SettingsPage, type ThemePreference } from './settings.js';

type UserView = { id: string; name: string | null; email: string };
type TenantSessionView = {
  user: UserView;
  scope: 'TENANT' | 'PLATFORM_SUPPORT';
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
type Page = 'hoje' | 'conversas' | 'oportunidades' | 'clientes' | 'metricas' | 'configuracoes';
type Temperature = 'FRIO' | 'MORNO' | 'QUENTE';

type OpportunitySummary = {
  id: string;
  result: 'WON' | 'LOST' | null;
  commercialStage: string;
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
  contact: { name: string | null; whatsappUserId: string; relationship: 'LEAD' | 'CUSTOMER' };
  lastMessage: { id: string; type: string; body: string | null; sentAt: string } | null;
  opportunity: OpportunitySummary | null;
};

type ConversationMedia = {
  id: string;
  kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  mimeType: string | null;
  filename: string | null;
  storageStatus: 'PENDING' | 'STORED' | 'DELETED';
  status: 'PENDING' | 'PROCESSED';
  transcript: string | null;
  observation: {
    visibleFacts: string[];
    inferredFacts: string[];
    uncertainty: string[];
    needsMoreEvidence: boolean;
    suggestedQuestions: string[];
  } | null;
};

type ConversationDetail = {
  id: string;
  controlState: ControlState;
  humanOwnerAuthSubject: string | null;
  contact: { name: string | null; whatsappUserId: string };
  messages: Array<{
    id: string;
    direction: 'INBOUND' | 'OUTBOUND';
    type: string;
    body: string | null;
    deliveryStatus: 'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null;
    deliveryErrorCodes: number[];
    media: ConversationMedia | null;
    sentAt: string;
  }>;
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

type OpportunityBoardItem = {
  id: string;
  conversationId: string;
  contactId: string;
  contact: { name: string | null; whatsappUserId: string; relationship: 'LEAD' | 'CUSTOMER' };
  commercialStage: string;
  temperature: Temperature;
  result: 'WON' | 'LOST' | null;
  interest: string | null;
  lastApprovedValueCents: number | null;
  currentPending: { kind: string; reasonCode: string | null } | null;
  lostReason: string | null;
  lostNote: string | null;
  createdAt: string;
  closedAt: string | null;
  lastActivityAt: string;
};

type ClientHistoryItem = {
  id: string;
  name: string | null;
  whatsappUserId: string;
  relationship: 'CUSTOMER';
  opportunities: Array<{
    id: string;
    conversationId: string;
    commercialStage: string;
    temperature: Temperature;
    result: 'WON' | 'LOST' | null;
    interest: string | null;
    lastApprovedValueCents: number | null;
    lostReason: string | null;
    lostNote: string | null;
    createdAt: string;
    closedAt: string | null;
  }>;
};

type SettingsSummary = {
  whatsapp: { connected: boolean; integrationCount: number };
};

type MetricPeriod = 'this-month' | 'previous-month';

type PilotMetrics = {
  period: { from: string; to: string };
  customersServed: number;
  wonCount: number;
  confirmedValueCents: number;
  quotesAwaitingApproval: number;
  quoteToWonRate: { won: number; quotesPresented: number; rate: number | null };
  quoteReadyCount: number;
  medianTimeToQuoteReadySeconds: number | null;
  pendingPayments: { count: number; amountCents: number };
  humanHandoffs: number;
  hotLeadsWithoutNextStep: number;
  lostReasons: Array<{ reason: string; count: number }>;
};

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const shortTime = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });

const lostReasonLabels: Record<string, string> = {
  PRICE: 'Preço',
  TIMING_POSTPONED: 'Timing / adiamento',
  COMPETITOR: 'Concorrente',
  TRUST: 'Confiança',
  FINANCIAL_CONSTRAINT: 'Restrição financeira',
  NO_FIT: 'Sem fit',
  NO_RESPONSE: 'Sem resposta',
  OTHER: 'Outro',
};

async function getJson<T>(path: string, message: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) throw new Error(message);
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

const loadConversations = () =>
  getJson<Conversation[]>('/api/conversations', 'Não foi possível carregar as conversas.');
const loadActionCenter = () =>
  getJson<ActionCenter>('/api/action-center', 'Não foi possível carregar as pendências.');
const loadOpportunities = () =>
  getJson<{ items: OpportunityBoardItem[] }>(
    '/api/opportunities',
    'Não foi possível carregar as oportunidades.',
  );
const loadClients = () =>
  getJson<ClientHistoryItem[]>('/api/clients', 'Não foi possível carregar os clientes.');
const loadSettingsSummary = () =>
  getJson<SettingsSummary>('/api/settings', 'Não foi possível carregar o status do WhatsApp.');
const loadConversation = (id: string, signal?: AbortSignal) =>
  getJson<ConversationDetail>(`/api/conversations/${id}`, 'Não foi possível abrir a conversa.', {
    signal,
  });

function metricPeriodBounds(period: MetricPeriod) {
  const now = new Date();
  const offset = period === 'this-month' ? 0 : -1;
  return {
    from: new Date(now.getFullYear(), now.getMonth() + offset, 1),
    to: new Date(now.getFullYear(), now.getMonth() + offset + 1, 1),
  };
}

async function loadMetrics(period: MetricPeriod, signal?: AbortSignal): Promise<PilotMetrics> {
  const bounds = metricPeriodBounds(period);
  const query = new URLSearchParams({
    from: bounds.from.toISOString(),
    to: bounds.to.toISOString(),
  });
  return getJson<PilotMetrics>(`/api/metrics?${query}`, 'Não foi possível carregar as métricas.', {
    signal,
  });
}

function formatDuration(seconds: number | null) {
  if (seconds === null) return '—';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}min` : `${hours}h`;
}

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

function controlStateLabel(state: ControlState | undefined) {
  return state === 'HUMAN_ACTIVE' ? 'Atendimento humano' : 'IA ativa';
}

function opportunityResultLabel(result: OpportunitySummary['result']) {
  if (result === 'WON') return 'Ganha';
  if (result === 'LOST') return 'Perdida';
  return null;
}

function commercialStageLabel(stage: string, result: OpportunitySummary['result'] = null) {
  const resultLabel = opportunityResultLabel(result);
  if (resultLabel) return resultLabel;
  if (/QUOTE_READY/.test(stage)) return 'Pronto para orçamento';
  if (/QUOTE/.test(stage)) return 'Orçamento';
  if (/PAYMENT|DECISION/.test(stage)) return 'Aguardando decisão';
  return 'Em conversa';
}

function pendingKindLabel(kind: string) {
  if (kind === 'QUOTE_REQUEST') return 'Orçamento aguardando valor';
  if (kind === 'PAYMENT_VERIFICATION') return 'Pagamento aguardando confirmação';
  return 'Ação pendente';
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

function navTo(
  event: React.MouseEvent<HTMLAnchorElement>,
  page: Page,
  setPage: (page: Page) => void,
) {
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
  query,
  onQueryChange,
  onOpen,
}: {
  conversations: Conversation[];
  selectedId: string | null;
  pendingConversationIds: Set<string>;
  query: string;
  onQueryChange: (query: string) => void;
  onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'hot' | 'admin' | 'human' | 'ai'>('all');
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
          <span className="eyebrow">Caixa de entrada</span>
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
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </label>
      <div className="conversation-filters" aria-label="Filtros de conversas">
        {[
          ['all', 'Todos'],
          ['hot', 'Quentes'],
          ['admin', 'Aguardando equipe'],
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
  session,
  error,
  onSend,
  onTakeover,
  mobileViewActive,
}: {
  detail: ConversationDetail | null;
  session: TenantSessionView;
  error: string;
  onSend: (event: FormEvent<HTMLFormElement>) => void;
  onTakeover: () => void;
  mobileViewActive: boolean;
}) {
  const historyRef = useRef<HTMLDivElement>(null);
  const openedConversationIdRef = useRef<string | null>(null);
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
  }, [conversationId, mobileViewActive]);

  return (
    <section className="conversation-detail" aria-label="Conversa aberta">
      {!detail ? (
        <p className="empty-state">Selecione uma conversa.</p>
      ) : (
        <>
          <div className="conversation-detail-header">
            <div className="contact-heading">
              <span className="avatar large" aria-hidden="true">
                {contactLabel(detail.contact).slice(0, 1).toUpperCase()}
              </span>
              <div>
                <h2>{contactLabel(detail.contact)}</h2>
                <span>Última atividade pelo WhatsApp</span>
              </div>
            </div>
            <div className="conversation-badges">
              <span className="control-badge">
                {detail.controlState === 'HUMAN_ACTIVE' ? 'Atendimento humano' : 'IA ativa'}
              </span>
              <span className="whatsapp-badge">WhatsApp</span>
            </div>
          </div>
          <div ref={historyRef} className="message-history" aria-label="Histórico da conversa">
            {detail.messages.length === 0 ? (
              <p className="empty-state compact-empty">Nenhuma mensagem ainda.</p>
            ) : (
              detail.messages.map((message) => (
                <article
                  className={`message ${message.direction === 'OUTBOUND' ? 'outbound' : 'inbound'}`}
                  key={message.id}
                >
                  {message.media ? (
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
                  {message.body ? <p>{message.body}</p> : null}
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
          {detail.controlState === 'HUMAN_ACTIVE' &&
          detail.humanOwnerAuthSubject === session.user.id ? (
            <form key={detail.id} className="message-composer" onSubmit={onSend}>
              <label>
                <span className="sr-only">Responder como humano</span>
                <textarea
                  aria-label="Responder como humano"
                  name="body"
                  rows={1}
                  maxLength={4096}
                  placeholder="Digite uma mensagem"
                  required
                />
              </label>
              <button type="submit">Enviar mensagem</button>
            </form>
          ) : (
            <div className="composer-locked">
              {detail.controlState === 'AI_ACTIVE' ? (
                <>
                  <span>A IA está atendendo. Para responder como humano, assuma a conversa.</span>
                  <button type="button" onClick={onTakeover}>
                    Assumir conversa
                  </button>
                </>
              ) : (
                <span>Esta conversa está com outro atendente.</span>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CommercialContext({
  conversation,
  detail,
  session,
  onControl,
}: {
  conversation: Conversation | null;
  detail: ConversationDetail | null;
  session: TenantSessionView;
  onControl: (action: 'takeover' | 'return-to-ai') => void;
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
            <div>
              <dt>Interesse</dt>
              <dd>{interest ?? 'Ainda não identificado'}</dd>
            </div>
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
            <div className="context-next-action">
              <dt>Próxima ação</dt>
              <dd>{opportunity?.nextBestAction ?? 'Continuar atendimento.'}</dd>
            </div>
            <div>
              <dt>Oportunidade atual</dt>
              <dd>
                {opportunity
                  ? commercialStageLabel(opportunity.commercialStage, opportunity.result)
                  : 'Sem oportunidade ativa'}
              </dd>
            </div>
            <div>
              <dt>Estado da conversa</dt>
              <dd>{controlStateLabel(controlState)}</dd>
            </div>
          </dl>
          {controlState === 'HUMAN_ACTIVE' ? (
            <div className="context-actions">
              {detail?.humanOwnerAuthSubject === session.user.id ? (
                <button
                  className="secondary"
                  type="button"
                  onClick={() => onControl('return-to-ai')}
                >
                  Devolver para IA
                </button>
              ) : (
                <span className="muted-text">Em atendimento por outra pessoa.</span>
              )}
            </div>
          ) : null}
        </>
      )}
    </aside>
  );
}

function ConversationWorkspace({
  conversations,
  selectedId,
  detail,
  session,
  pendingConversationIds,
  query,
  onQueryChange,
  error,
  onOpen,
  onControl,
  onSend,
  initialMobileView = 'list',
}: {
  conversations: Conversation[];
  selectedId: string | null;
  detail: ConversationDetail | null;
  session: TenantSessionView;
  pendingConversationIds: Set<string>;
  query: string;
  onQueryChange: (query: string) => void;
  error: string;
  onOpen: (id: string) => void;
  onControl: (action: 'takeover' | 'return-to-ai') => void;
  onSend: (event: FormEvent<HTMLFormElement>) => void;
  initialMobileView?: 'list' | 'chat';
}) {
  const [mobileView, setMobileView] = useState<'list' | 'chat' | 'context'>(initialMobileView);
  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  return (
    <div className="conversation-workspace">
      <div className="mobile-workspace-toolbar" aria-label="Navegação da conversa">
        {mobileView !== 'list' ? (
          <button className="secondary" type="button" onClick={() => setMobileView('list')}>
            Voltar para lista
          </button>
        ) : (
          <span />
        )}
        {mobileView === 'chat' ? (
          <button className="secondary" type="button" onClick={() => setMobileView('context')}>
            Ver contexto comercial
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
          query={query}
          onQueryChange={onQueryChange}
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
          detail={detail}
          session={session}
          error={error}
          onSend={onSend}
          onTakeover={() => onControl('takeover')}
          mobileViewActive={mobileView === 'chat'}
        />
      </div>
      <div
        className={`workspace-pane ${mobileView === 'context' ? 'mobile-active' : 'mobile-inactive'}`}
      >
        <CommercialContext
          conversation={selected}
          detail={detail}
          session={session}
          onControl={onControl}
        />
      </div>
    </div>
  );
}

function TodayPage({
  session,
  conversations,
  actionCenter,
  opportunities,
  selectedId,
  detail,
  pendingConversationIds,
  conversationQuery,
  onConversationQueryChange,
  loading,
  error,
  conversationError,
  onOpen,
  onOpenPendingConversation,
  onControl,
  onSend,
  setPage,
  onRefresh,
}: {
  session: TenantSessionView;
  conversations: Conversation[];
  actionCenter: ActionCenter | null;
  opportunities: OpportunityBoardItem[];
  selectedId: string | null;
  detail: ConversationDetail | null;
  pendingConversationIds: Set<string>;
  conversationQuery: string;
  onConversationQueryChange: (query: string) => void;
  loading: boolean;
  error: string;
  conversationError: string;
  onOpen: (id: string) => void;
  onOpenPendingConversation: (id: string) => void;
  onControl: (action: 'takeover' | 'return-to-ai') => void;
  onSend: (event: FormEvent<HTMLFormElement>) => void;
  setPage: (page: Page) => void;
  onRefresh: () => Promise<void>;
}) {
  const quote = actionCenter?.quotesAwaitingValue.items[0] ?? null;
  const payment = actionCenter?.paymentsAwaitingVerification.items[0] ?? null;
  const quoteCount =
    opportunities.filter((opportunity) => opportunity.lastApprovedValueCents !== null).length +
    (actionCenter?.quotesAwaitingValue.count ?? 0);
  const funnel = {
    conversation: opportunities.filter(
      (opportunity) =>
        opportunity.result === null && !/QUOTE|PAYMENT|DECISION/.test(opportunity.commercialStage),
    ).length,
    quote: opportunities.filter(
      (opportunity) => opportunity.result === null && /QUOTE/.test(opportunity.commercialStage),
    ).length,
    decision: opportunities.filter(
      (opportunity) =>
        opportunity.result === null && /PAYMENT|DECISION/.test(opportunity.commercialStage),
    ).length,
    won: opportunities.filter((opportunity) => opportunity.result === 'WON').length,
  };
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
    <section className="today-page" aria-label="Hoje" aria-busy={loading}>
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

      <div className="quick-grid" aria-label="Números rápidos">
        {[
          ['Conversas', conversations.length],
          ['Oportunidades', opportunities.length],
          ['Orçamentos', quoteCount],
          ['Vendas', opportunities.filter((opportunity) => opportunity.result === 'WON').length],
        ].map(([label, value]) => (
          <article className="quick-stat" data-testid="quick-stat" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>

      {loading && conversations.length === 0 ? (
        <div className="workspace-loading" role="status">
          Carregando atendimento…
        </div>
      ) : (
        <ConversationWorkspace
          conversations={conversations}
          selectedId={selectedId}
          detail={detail}
          session={session}
          pendingConversationIds={pendingConversationIds}
          query={conversationQuery}
          onQueryChange={onConversationQueryChange}
          error={conversationError}
          onOpen={onOpen}
          onControl={onControl}
          onSend={onSend}
        />
      )}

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
                  Assumir conversa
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
                  Assumir conversa
                </button>
              </div>
            </>
          ) : (
            <p className="empty-state compact-empty">Nenhum pagamento aguardando confirmação.</p>
          )}
        </article>

        <article className="operation-card funnel-card">
          <div className="operation-card-header">
            <div>
              <span className="eyebrow">Pipeline</span>
              <h2>Funil de oportunidades</h2>
            </div>
            <button className="text-button" type="button" onClick={() => setPage('oportunidades')}>
              Ver completo
            </button>
          </div>
          <div className="funnel-mini">
            {[
              ['Em conversa', funnel.conversation],
              ['Orçamento', funnel.quote],
              ['Aguardando decisão', funnel.decision],
              ['Vendas ganhas', funnel.won],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}

function opportunityLane(opportunity: OpportunityBoardItem) {
  if (opportunity.result === 'WON') return 'WON';
  if (opportunity.result === 'LOST') return 'LOST';
  if (
    opportunity.currentPending?.kind === 'PAYMENT_VERIFICATION' ||
    /PAYMENT|DECISION/.test(opportunity.commercialStage)
  ) {
    return 'Aguardando decisão';
  }
  if (
    opportunity.currentPending?.kind === 'QUOTE_REQUEST' ||
    /QUOTE/.test(opportunity.commercialStage)
  ) {
    return 'Orçamento';
  }
  return 'Em conversa';
}

function opportunityLaneLabel(lane: ReturnType<typeof opportunityLane>) {
  if (lane === 'WON') return 'Ganhas';
  if (lane === 'LOST') return 'Perdidas';
  return lane;
}

function OpportunitiesPage({
  opportunities,
  isOwner,
  onOpenConversation,
  onRefresh,
}: {
  opportunities: OpportunityBoardItem[];
  isOwner: boolean;
  onOpenConversation: (conversationId: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<'ALL' | 'OPEN' | 'WON' | 'LOST'>('ALL');
  const [lostTarget, setLostTarget] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const visible = opportunities.filter(
    (opportunity) =>
      filter === 'ALL' ||
      (filter === 'OPEN' && opportunity.result === null) ||
      opportunity.result === filter,
  );
  const lanes = ['Em conversa', 'Orçamento', 'Aguardando decisão', 'WON', 'LOST'] as const;

  async function markLost(event: FormEvent<HTMLFormElement>, opportunityId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') ?? 'OTHER');
    const note = String(form.get('note') ?? '').trim();
    setFeedback('');
    try {
      const response = await apiFetch(`/api/opportunities/${opportunityId}/lost`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason, note: note || null }),
      });
      if (!response.ok) {
        setFeedback('Não foi possível marcar a oportunidade como perdida.');
        return;
      }
      setLostTarget(null);
      setFeedback('Oportunidade marcada como perdida.');
      await onRefresh().catch(() => {
        setFeedback('Oportunidade atualizada, mas o painel não conseguiu recarregar tudo.');
      });
    } catch {
      setFeedback('Não foi possível conectar para atualizar a oportunidade.');
    }
  }

  return (
    <section className="standard-page opportunities-page">
      <div className="page-title-row">
        <div>
          <span className="eyebrow">Pipeline</span>
          <h2>Oportunidades</h2>
          <p>
            Necessidades comerciais separadas por estágio, sem transformar o painel em CRM genérico.
          </p>
        </div>
        <div className="result-filters" aria-label="Filtros de oportunidades">
          {[
            ['ALL', 'Todas'],
            ['OPEN', 'Abertas'],
            ['WON', 'Ganhas'],
            ['LOST', 'Perdidas'],
          ].map(([value, label]) => (
            <button
              className={filter === value ? 'active' : 'secondary'}
              key={value}
              type="button"
              onClick={() => setFilter(value as typeof filter)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {feedback ? (
        <p className="page-feedback" role="status">
          {feedback}
        </p>
      ) : null}
      <div className="opportunity-board" role="region" aria-label="Board de oportunidades">
        {lanes.map((lane) => {
          const cards = visible.filter((opportunity) => opportunityLane(opportunity) === lane);
          const laneLabel = opportunityLaneLabel(lane);
          return (
            <section className="opportunity-lane" key={lane} aria-label={laneLabel}>
              <div className="lane-heading">
                <h3>{laneLabel}</h3>
                <span>{cards.length}</span>
              </div>
              <div className="lane-cards">
                {cards.length === 0 ? (
                  <p className="lane-empty">Nenhuma oportunidade</p>
                ) : (
                  cards.map((opportunity) => (
                    <article
                      className="opportunity-card"
                      data-testid="opportunity-card"
                      key={opportunity.id}
                    >
                      <div className="opportunity-card-heading">
                        <div>
                          <strong>{contactLabel(opportunity.contact)}</strong>
                          <span>{opportunity.interest ?? 'Interesse ainda não identificado'}</span>
                        </div>
                        <span
                          className={`temperature-badge ${opportunity.temperature.toLowerCase()}`}
                        >
                          {opportunity.temperature}
                        </span>
                      </div>
                      <dl className="opportunity-data">
                        <div>
                          <dt>Estágio</dt>
                          <dd>
                            {commercialStageLabel(opportunity.commercialStage, opportunity.result)}
                          </dd>
                        </div>
                        <div>
                          <dt>Último valor</dt>
                          <dd>
                            {opportunity.lastApprovedValueCents === null
                              ? 'Sem valor vigente'
                              : money.format(opportunity.lastApprovedValueCents / 100)}
                          </dd>
                        </div>
                        <div>
                          <dt>Última atividade</dt>
                          <dd>
                            {new Date(opportunity.lastActivityAt).toLocaleDateString('pt-BR')}
                          </dd>
                        </div>
                        {opportunity.currentPending ? (
                          <div>
                            <dt>Pendência</dt>
                            <dd>{pendingKindLabel(opportunity.currentPending.kind)}</dd>
                          </div>
                        ) : null}
                        {opportunity.lostReason ? (
                          <div>
                            <dt>Motivo de perda</dt>
                            <dd>
                              {lostReasonLabels[opportunity.lostReason] ?? opportunity.lostReason}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                      <div className="opportunity-actions">
                        <button
                          className="secondary"
                          type="button"
                          onClick={() => onOpenConversation(opportunity.conversationId)}
                        >
                          Abrir conversa
                        </button>
                        {isOwner && opportunity.result === null ? (
                          <button
                            className="secondary danger"
                            type="button"
                            onClick={() => setLostTarget(opportunity.id)}
                          >
                            Marcar como perdida
                          </button>
                        ) : null}
                      </div>
                      {lostTarget === opportunity.id ? (
                        <form
                          className="lost-form"
                          onSubmit={(event) => void markLost(event, opportunity.id)}
                        >
                          <label>
                            Motivo
                            <select name="reason" defaultValue="NO_RESPONSE">
                              <option value="PRICE">Preço</option>
                              <option value="TIMING_POSTPONED">Timing / adiamento</option>
                              <option value="COMPETITOR">Concorrente</option>
                              <option value="TRUST">Confiança</option>
                              <option value="FINANCIAL_CONSTRAINT">Restrição financeira</option>
                              <option value="NO_FIT">Sem fit</option>
                              <option value="NO_RESPONSE">Sem resposta</option>
                              <option value="OTHER">Outro</option>
                            </select>
                          </label>
                          <label>
                            Observação opcional
                            <textarea name="note" rows={2} maxLength={500} />
                          </label>
                          <div className="form-actions">
                            <button type="submit">Confirmar perda</button>
                            <button
                              className="secondary"
                              type="button"
                              onClick={() => setLostTarget(null)}
                            >
                              Cancelar
                            </button>
                          </div>
                        </form>
                      ) : null}
                    </article>
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}

function ClientsPage({
  clients,
  isOwner,
  onOpenConversation,
  onRefresh,
}: {
  clients: ClientHistoryItem[];
  isOwner: boolean;
  onOpenConversation: (conversationId: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [feedback, setFeedback] = useState('');
  const visible = clients.filter((client) =>
    `${client.name ?? ''} ${client.whatsappUserId}`.toLowerCase().includes(query.toLowerCase()),
  );
  const selected = clients.find((client) => client.id === selectedId) ?? null;

  async function createOpportunity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const selectedClientId = selected.id;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const interest = String(form.get('interest') ?? '').trim();
    if (!interest) return;
    setFeedback('');
    try {
      const response = await apiFetch(`/api/clients/${selectedClientId}/opportunities`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ interest }),
      });
      if (!response.ok) {
        setFeedback(
          response.status === 409
            ? 'Este cliente já possui uma oportunidade ativa.'
            : 'Não foi possível iniciar a nova oportunidade.',
        );
        return;
      }
      formElement.reset();
      setFeedback('Nova oportunidade criada sem reutilizar preço anterior.');
      await onRefresh().catch(() => {
        setFeedback('Oportunidade criada, mas o painel não conseguiu atualizar tudo.');
      });
    } catch {
      setFeedback('Não foi possível conectar para criar a nova oportunidade.');
    }
  }

  return (
    <section className="standard-page clients-page">
      <div className="page-title-row">
        <div>
          <span className="eyebrow">Histórico comercial</span>
          <h2>Clientes</h2>
          <p>Relação Cliente e oportunidades anteriores ficam separadas de uma nova necessidade.</p>
        </div>
        <label className="client-search">
          <span className="sr-only">Buscar clientes</span>
          <input
            aria-label="Buscar clientes"
            type="search"
            placeholder="Buscar cliente"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      {feedback ? (
        <p className="page-feedback" role="status">
          {feedback}
        </p>
      ) : null}
      <div className="clients-workspace">
        <section className="clients-list" aria-label="Lista de clientes">
          {visible.length === 0 ? (
            <p className="empty-state compact-empty">Nenhum cliente encontrado.</p>
          ) : (
            visible.map((client) => (
              <button
                className={`client-card ${selectedId === client.id ? 'selected' : ''}`}
                data-testid="client-card"
                key={client.id}
                type="button"
                onClick={() => setSelectedId(client.id)}
              >
                <span className="avatar">{contactLabel(client).slice(0, 1).toUpperCase()}</span>
                <span>
                  <strong>{contactLabel(client)}</strong>
                  <small>
                    {client.opportunities.length}{' '}
                    {client.opportunities.length === 1 ? 'oportunidade' : 'oportunidades'}
                  </small>
                </span>
              </button>
            ))
          )}
        </section>
        <section className="client-history" role="region" aria-label="Histórico do cliente">
          {!selected ? (
            <p className="empty-state compact-empty">Selecione um cliente para ver o histórico.</p>
          ) : (
            <>
              <div className="client-history-heading">
                <div className="contact-heading">
                  <span className="avatar large">
                    {contactLabel(selected).slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <h3>{contactLabel(selected)}</h3>
                    <span>{selected.whatsappUserId}</span>
                  </div>
                </div>
                <span className="status-chip info">Cliente</span>
              </div>
              <div className="history-list">
                {selected.opportunities.length === 0 ? (
                  <p className="empty-state compact-empty">Nenhuma oportunidade registrada.</p>
                ) : (
                  selected.opportunities.map((opportunity) => (
                    <article className="history-item" key={opportunity.id}>
                      <div>
                        <strong>{opportunity.interest ?? 'Necessidade comercial'}</strong>
                        <span
                          className={`temperature-badge ${opportunity.temperature.toLowerCase()}`}
                        >
                          {opportunityResultLabel(opportunity.result) ??
                            temperatureLabel(opportunity.temperature)}
                        </span>
                      </div>
                      <dl className="compact-data">
                        <div>
                          <dt>Estágio</dt>
                          <dd>
                            {commercialStageLabel(opportunity.commercialStage, opportunity.result)}
                          </dd>
                        </div>
                        <div>
                          <dt>Valor histórico</dt>
                          <dd>
                            {opportunity.lastApprovedValueCents === null
                              ? 'Sem preço aprovado'
                              : money.format(opportunity.lastApprovedValueCents / 100)}
                          </dd>
                        </div>
                        <div>
                          <dt>Resultado</dt>
                          <dd>{opportunityResultLabel(opportunity.result) ?? 'Em aberto'}</dd>
                        </div>
                      </dl>
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => onOpenConversation(opportunity.conversationId)}
                      >
                        Abrir conversa
                      </button>
                    </article>
                  ))
                )}
              </div>
              {isOwner ? (
                <form
                  key={selected.id}
                  className="new-opportunity-form"
                  onSubmit={(event) => void createOpportunity(event)}
                >
                  <div>
                    <span className="eyebrow">Nova oportunidade</span>
                    <h3>Registrar nova necessidade</h3>
                    <p>O valor de oportunidades antigas não é reaproveitado automaticamente.</p>
                  </div>
                  <label>
                    Nova necessidade comercial
                    <textarea
                      aria-label="Nova necessidade comercial"
                      name="interest"
                      rows={2}
                      maxLength={500}
                      placeholder="Ex.: reformar duas cadeiras"
                      required
                    />
                  </label>
                  <button type="submit">Criar oportunidade</button>
                </form>
              ) : null}
            </>
          )}
        </section>
      </div>
    </section>
  );
}

function MetricsPage({
  metricPeriod,
  setMetricPeriod,
  metrics,
  metricsError,
}: {
  metricPeriod: MetricPeriod;
  setMetricPeriod: (period: MetricPeriod) => void;
  metrics: PilotMetrics | null;
  metricsError: string;
}) {
  return (
    <section className="metrics-page" aria-label="Métricas do piloto">
      <div className="page-title-row">
        <div>
          <span className="eyebrow">Desempenho</span>
          <h2>Métricas</h2>
          <p>Resultado real do período, sem tendência inventada.</p>
        </div>
        <label className="period-field">
          Período
          <select
            aria-label="Período das métricas"
            value={metricPeriod}
            onChange={(event) => setMetricPeriod(event.target.value as MetricPeriod)}
          >
            <option value="this-month">Este mês</option>
            <option value="previous-month">Mês anterior</option>
          </select>
        </label>
      </div>
      {metricsError ? (
        <p className="error page-feedback" role="alert">
          {metricsError}
        </p>
      ) : null}
      {!metrics ? (
        <p className="empty-state">Carregando métricas…</p>
      ) : (
        <>
          <div className="metric-main-grid">
            <article className="metric-card">
              <span>Clientes atendidos no mês</span>
              <strong>{metrics.customersServed}</strong>
            </article>
            <article className="metric-card">
              <span>Fecharam com a gente</span>
              <strong>{metrics.wonCount}</strong>
            </article>
            <article className="metric-card">
              <span>Valor confirmado</span>
              <strong>{money.format(metrics.confirmedValueCents / 100)}</strong>
            </article>
            <article className="metric-card">
              <span>Orçamentos aguardando aprovação</span>
              <strong>{metrics.quotesAwaitingApproval}</strong>
            </article>
          </div>
          <p className="baseline-note">
            Sem comparação histórica: o primeiro período real do piloto forma o baseline.
          </p>
          <div className="metric-secondary-grid">
            <article className="metric-card">
              <span>Taxa orçamento → venda</span>
              <strong>
                {metrics.quoteToWonRate.rate === null
                  ? '—'
                  : percent.format(metrics.quoteToWonRate.rate)}
              </strong>
              <small>
                {metrics.quoteToWonRate.won} vendas / {metrics.quoteToWonRate.quotesPresented}{' '}
                orçamentos apresentados
              </small>
            </article>
            <article className="metric-card">
              <span>Prontos para orçamento no período</span>
              <strong>{metrics.quoteReadyCount}</strong>
              <small>necessidades prontas para orçamento</small>
            </article>
            <article className="metric-card">
              <span>Tempo mediano até ficar pronto para orçamento</span>
              <strong>{formatDuration(metrics.medianTimeToQuoteReadySeconds)}</strong>
            </article>
            <article className="metric-card">
              <span>Pagamentos pendentes</span>
              <strong>{metrics.pendingPayments.count}</strong>
              <small>
                {money.format(metrics.pendingPayments.amountCents / 100)} aguardando verificação
              </small>
            </article>
            <article className="metric-card">
              <span>Transferências para atendimento humano</span>
              <strong>{metrics.humanHandoffs}</strong>
            </article>
            {metrics.hotLeadsWithoutNextStep > 0 ? (
              <article className="metric-card">
                <span>Leads quentes sem próximo passo</span>
                <strong>{metrics.hotLeadsWithoutNextStep}</strong>
              </article>
            ) : null}
          </div>
          <section className="loss-card" aria-labelledby="loss-title">
            <div>
              <span className="eyebrow">Perdas reais</span>
              <h2 id="loss-title">Principais motivos de perda</h2>
            </div>
            {metrics.lostReasons.length === 0 ? (
              <p className="empty-state compact-empty">
                Nenhuma oportunidade perdida neste período.
              </p>
            ) : (
              <ul>
                {metrics.lostReasons.map((item) => (
                  <li key={item.reason}>
                    <span>{lostReasonLabels[item.reason] ?? item.reason}</span>
                    <strong>{item.count}</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}

const navigation: Array<{ page: Page; label: string }> = [
  { page: 'hoje', label: 'Hoje' },
  { page: 'conversas', label: 'Conversas' },
  { page: 'oportunidades', label: 'Oportunidades' },
  { page: 'clientes', label: 'Clientes' },
  { page: 'metricas', label: 'Métricas' },
  { page: 'configuracoes', label: 'Configurações' },
];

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
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState<Page>('hoje');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [actionCenter, setActionCenter] = useState<ActionCenter | null>(null);
  const [opportunities, setOpportunities] = useState<OpportunityBoardItem[]>([]);
  const [clients, setClients] = useState<ClientHistoryItem[]>([]);
  const [settingsSummary, setSettingsSummary] = useState<SettingsSummary | null>(null);
  const [panelLoading, setPanelLoading] = useState(true);
  const [panelError, setPanelError] = useState('');
  const [lastPanelRefreshAt, setLastPanelRefreshAt] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [conversationError, setConversationError] = useState('');
  const sessionContextRef = useRef(sessionContextKey(null));
  const selectedIdRef = useRef<string | null>(null);
  const supportTransitionRef = useRef(false);
  const [supportTransitioning, setSupportTransitioning] = useState(false);
  const [supportError, setSupportError] = useState('');
  const humanMessageAttemptRef = useRef<{
    conversationId: string;
    body: string;
    key: string;
  } | null>(null);
  const [metricPeriod, setMetricPeriod] = useState<MetricPeriod>('this-month');
  const metricPeriodRef = useRef<MetricPeriod>('this-month');
  const [metrics, setMetrics] = useState<PilotMetrics | null>(null);
  const [metricsError, setMetricsError] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [conversationEntryView, setConversationEntryView] = useState<'list' | 'chat'>('list');
  const [conversationQuery, setConversationQuery] = useState('');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [accountError, setAccountError] = useState('');
  const collectionsRequestRef = useRef(0);
  const detailRequestRef = useRef(0);
  const pageRef = useRef<Page>('hoje');
  const [theme, setTheme] = useState<ThemePreference>(() => {
    const saved = window.localStorage.getItem('pulso-theme');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });

  const commitSession = useCallback((nextSession: SessionView | null) => {
    advanceSessionGeneration();
    sessionContextRef.current = sessionContextKey(nextSession);
    setSession(nextSession);
  }, []);

  const selectConversation = useCallback((id: string | null) => {
    selectedIdRef.current = id;
    setSelectedId(id);
  }, []);

  const selectMetricPeriod = useCallback((period: MetricPeriod) => {
    metricPeriodRef.current = period;
    setMetricPeriod(period);
  }, []);

  const clearPanelData = useCallback(() => {
    collectionsRequestRef.current += 1;
    detailRequestRef.current += 1;
    selectedIdRef.current = null;
    humanMessageAttemptRef.current = null;
    setConversations([]);
    setActionCenter(null);
    setOpportunities([]);
    setClients([]);
    setSettingsSummary(null);
    setPanelLoading(true);
    setPanelError('');
    setLastPanelRefreshAt(null);
    setSupportError('');
    setSelectedId(null);
    setDetail(null);
    setConversationError('');
    setMetrics(null);
    setMetricsError('');
    setConversationQuery('');
    setAccountMenuOpen(false);
    setAccountError('');
  }, []);

  useEffect(() => {
    pageRef.current = page;
  }, [page]);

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
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    window.localStorage.setItem('pulso-theme', theme);
    apply();
    if (theme === 'system') media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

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
      .then(commitSession)
      .catch(() => setError('Não foi possível conectar ao painel.'))
      .finally(() => setChecking(false));
  }, [commitSession]);

  useEffect(() => {
    if (
      !session ||
      session.scope === 'PLATFORM' ||
      (session.scope === 'TENANT' && session.tenant.operationalStatus === 'SUSPENDED')
    )
      return;
    const contextKey = sessionContextKey(session);
    const isCurrentContext = () => sessionContextRef.current === contextKey;
    let timer: number | null = null;
    let running = false;
    let disposed = false;
    const schedule = () => {
      if (disposed || !isCurrentContext() || timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void refresh();
      }, 3_000);
    };
    const refresh = async (force = false) => {
      if (
        disposed ||
        !isCurrentContext() ||
        running ||
        (!force && document.visibilityState !== 'visible')
      )
        return;
      running = true;
      const requestVersion = ++collectionsRequestRef.current;
      const isLatestRequest = () =>
        isCurrentContext() && collectionsRequestRef.current === requestVersion;
      let failed = false;
      const markFailed = () => {
        failed = true;
      };
      const conversationsTask = loadConversations()
        .then((conversationItems) => {
          if (disposed || !isLatestRequest()) return;
          setConversations(conversationItems);
          setSelectedId((current) => {
            const next = current ?? conversationItems[0]?.id ?? null;
            selectedIdRef.current = next;
            return next;
          });
        })
        .catch(markFailed)
        .finally(() => {
          if (!disposed && isLatestRequest()) setPanelLoading(false);
        });
      const auxiliaryTasks = [
        loadActionCenter()
          .then((value) => {
            if (!disposed && isLatestRequest()) setActionCenter(value);
          })
          .catch(markFailed),
        loadOpportunities()
          .then((board) => {
            if (!disposed && isLatestRequest()) setOpportunities(board.items);
          })
          .catch(markFailed),
        loadClients()
          .then((value) => {
            if (!disposed && isLatestRequest()) setClients(value);
          })
          .catch(markFailed),
      ];
      if (pageRef.current !== 'configuracoes') {
        auxiliaryTasks.push(
          loadSettingsSummary()
            .then((value) => {
              if (!disposed && isLatestRequest()) setSettingsSummary(value);
            })
            .catch(markFailed),
        );
      }
      try {
        await Promise.all([conversationsTask, ...auxiliaryTasks]);
        if (disposed || !isLatestRequest()) return;
        if (failed) {
          setPanelError('Sem conexão com a API. Os dados exibidos podem estar desatualizados.');
        } else {
          setPanelError('');
          setLastPanelRefreshAt(Date.now());
        }
      } finally {
        running = false;
        schedule();
      }
    };
    const wake = () => {
      if (document.visibilityState !== 'visible' || !isCurrentContext()) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      void refresh();
    };
    void refresh(true);
    document.addEventListener('visibilitychange', wake);
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [session]);

  useEffect(() => {
    if (
      !session ||
      session.scope === 'PLATFORM' ||
      (session.scope === 'TENANT' && session.tenant.operationalStatus === 'SUSPENDED') ||
      !selectedId
    ) {
      setDetail(null);
      return;
    }
    const contextKey = sessionContextKey(session);
    const conversationId = selectedId;
    const isCurrentConversation = () =>
      sessionContextRef.current === contextKey && selectedIdRef.current === conversationId;
    const controller = new AbortController();
    let lastSuccessfulRefreshAt: number | null = null;
    let running = false;
    const refresh = async () => {
      if (
        document.visibilityState !== 'visible' ||
        controller.signal.aborted ||
        running ||
        !isCurrentConversation()
      )
        return;
      running = true;
      const requestVersion = ++detailRequestRef.current;
      const isLatestRequest = () =>
        isCurrentConversation() && detailRequestRef.current === requestVersion;
      try {
        const conversation = await loadConversation(conversationId, controller.signal);
        if (controller.signal.aborted || !isLatestRequest()) return;
        setDetail(conversation);
        setConversationError('');
        lastSuccessfulRefreshAt = Date.now();
      } catch {
        if (!controller.signal.aborted && isLatestRequest())
          setConversationError(
            `Conversa desatualizada. Última atualização: ${formatFreshnessTime(lastSuccessfulRefreshAt)}.`,
          );
      } finally {
        running = false;
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 3_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      detailRequestRef.current += 1;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [session, selectedId]);

  useEffect(() => {
    if (page === 'conversas' && conversationEntryView === 'chat') {
      setConversationEntryView('list');
    }
  }, [page, conversationEntryView]);

  useEffect(() => {
    if (
      !session ||
      session.scope === 'PLATFORM' ||
      (session.scope === 'TENANT' && session.tenant.operationalStatus === 'SUSPENDED') ||
      page !== 'metricas'
    )
      return;
    const contextKey = sessionContextKey(session);
    const period = metricPeriod;
    const isCurrentMetrics = () =>
      sessionContextRef.current === contextKey && period === metricPeriodRef.current;
    const controller = new AbortController();
    let running = false;
    const refresh = async () => {
      if (
        document.visibilityState !== 'visible' ||
        controller.signal.aborted ||
        running ||
        !isCurrentMetrics()
      )
        return;
      running = true;
      try {
        const result = await loadMetrics(period, controller.signal);
        if (controller.signal.aborted || !isCurrentMetrics()) return;
        setMetrics(result);
        setMetricsError('');
      } catch {
        if (!controller.signal.aborted && isCurrentMetrics())
          setMetricsError('Não foi possível carregar as métricas.');
      } finally {
        running = false;
      }
    };
    setMetrics(null);
    void refresh();
    const interval = window.setInterval(() => void refresh(), 3_000);
    const wake = () => void refresh();
    document.addEventListener('visibilitychange', wake);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [session, page, metricPeriod]);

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
    try {
      const response = await apiFetch('/api/auth/sign-in/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
      });
      if (!response.ok) {
        setError('E-mail ou senha inválidos.');
        return;
      }
      const nextSession = await loadSession();
      if (!nextSession) {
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
        nextSession.scope !== 'PLATFORM_SUPPORT' ||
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

  async function exitSupport() {
    if (!session || session.scope !== 'PLATFORM_SUPPORT' || supportTransitionRef.current) return;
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
    const contextKey = sessionContextRef.current;
    const requestVersion = ++collectionsRequestRef.current;
    const [conversationItems, center, board, customerItems] = await Promise.all([
      loadConversations(),
      loadActionCenter(),
      loadOpportunities(),
      loadClients(),
    ]);
    if (
      sessionContextRef.current !== contextKey ||
      collectionsRequestRef.current !== requestVersion
    )
      return;
    setConversations(conversationItems);
    setActionCenter(center);
    setOpportunities(board.items);
    setClients(customerItems);
  }

  async function controlConversation(action: 'takeover' | 'return-to-ai') {
    if (!detail) return;
    const conversationId = detail.id;
    const contextKey = sessionContextRef.current;
    const isCurrentConversation = () =>
      sessionContextRef.current === contextKey && selectedIdRef.current === conversationId;
    setConversationError('');
    try {
      const response = await apiFetch(`/api/conversations/${conversationId}/${action}`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!isCurrentConversation()) return;
      if (!response.ok) {
        setConversationError(
          response.status === 409
            ? 'A conversa mudou de estado. Atualize e tente de novo.'
            : 'Você não pode fazer essa ação agora.',
        );
        return;
      }
      try {
        const requestVersion = ++detailRequestRef.current;
        const conversation = await loadConversation(conversationId);
        if (isCurrentConversation() && detailRequestRef.current === requestVersion) {
          setDetail(conversation);
        }
      } catch {
        if (isCurrentConversation()) {
          setConversationError('A ação foi aplicada, mas não foi possível atualizar a conversa.');
        }
      }
      await refreshCollections().catch(() => {
        if (isCurrentConversation()) {
          setConversationError('A ação foi aplicada, mas o painel não conseguiu atualizar tudo.');
        }
      });
    } catch {
      if (isCurrentConversation()) {
        setConversationError(
          'Não foi possível concluir a ação. Verifique sua conexão e tente novamente.',
        );
      }
    }
  }

  async function sendHumanMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const conversationId = detail.id;
    const contextKey = sessionContextRef.current;
    const isCurrentConversation = () =>
      sessionContextRef.current === contextKey && selectedIdRef.current === conversationId;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const body = String(form.get('body') ?? '').trim();
    if (!body) return;
    setConversationError('');
    const previous = humanMessageAttemptRef.current;
    const attempt =
      previous && previous.conversationId === conversationId && previous.body === body
        ? previous
        : { conversationId, body, key: crypto.randomUUID() };
    humanMessageAttemptRef.current = attempt;
    try {
      const response = await apiFetch(`/api/conversations/${conversationId}/messages`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body, idempotencyKey: attempt.key }),
      });
      if (!response.ok) {
        const result = (await response.json().catch(() => null)) as { error?: string } | null;
        if (isCurrentConversation()) {
          setConversationError(
            result?.error === 'message_send_uncertain'
              ? 'O envio ficou incerto. A Pulso bloqueou uma nova tentativa para evitar mensagem duplicada. Confira a conversa antes de agir.'
              : 'A mensagem não foi enviada. Você pode tentar novamente.',
          );
        }
        return;
      }
      if (humanMessageAttemptRef.current === attempt) humanMessageAttemptRef.current = null;
      if (isCurrentConversation()) formElement.reset();
      try {
        const requestVersion = ++detailRequestRef.current;
        const conversation = await loadConversation(conversationId);
        if (isCurrentConversation() && detailRequestRef.current === requestVersion) {
          setDetail(conversation);
        }
      } catch {
        if (isCurrentConversation()) {
          setConversationError('Mensagem enviada, mas não foi possível atualizar a conversa.');
        }
      }
      await refreshCollections().catch(() => {
        if (isCurrentConversation()) {
          setConversationError('Mensagem enviada, mas o painel não conseguiu atualizar tudo.');
        }
      });
    } catch {
      if (isCurrentConversation()) {
        setConversationError(
          'O resultado do envio ficou incerto. Confira a conversa antes de tentar novamente.',
        );
      }
    }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setAccountError('');
    try {
      const response = await apiFetch('/api/auth/sign-out', { method: 'POST' });
      if (!response.ok) {
        setAccountError('Não foi possível sair da conta. Tente novamente.');
        return;
      }
      setSupportTenantId(null);
      clearPanelData();
      commitSession(null);
      setChecking(false);
      setError('');
      setAuthNotice('');
      setAuthMode('login');
    } catch {
      setAccountError('Não foi possível sair da conta. Verifique sua conexão.');
    } finally {
      setSigningOut(false);
    }
  }

  function submitGlobalSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setConversationEntryView('list');
    setPage('conversas');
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
              </form>
            </>
          )}
        </section>
      </main>
    );
  }

  if (session.scope === 'PLATFORM') {
    return <PlatformPage user={session.user} onEnterSupport={enterSupport} />;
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

  const pendingTotal =
    (actionCenter?.quotesAwaitingValue.count ?? 0) +
    (actionCenter?.paymentsAwaitingVerification.count ?? 0) +
    (actionCenter?.humanAttention.count ?? 0) +
    (actionCenter?.hotLeadsWithoutNextStep.count ?? 0);

  return (
    <div className="shell">
      <aside className="desktop-sidebar">
        <div className="brand-lockup">
          <img
            className="brand-logo brand-logo-sidebar"
            src="/pulso-wordmark-dark.svg"
            alt="Pulso"
          />
          <span>Painel ADM</span>
        </div>
        <nav aria-label="Navegação principal">
          {navigation.map((item) => (
            <a
              key={item.page}
              className={page === item.page ? 'active' : undefined}
              href={`#${item.page}`}
              onClick={(event) => navTo(event, item.page, setPage)}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="whatsapp-status" aria-label="Status do WhatsApp">
          <span
            className={`status-dot ${settingsSummary?.whatsapp.connected ? 'connected' : ''}`}
          />
          <div>
            <strong>
              {settingsSummary?.whatsapp.connected ? 'WhatsApp conectado' : 'WhatsApp desconectado'}
            </strong>
            <span>
              {settingsSummary?.whatsapp.integrationCount ?? 0} número comercial configurado
            </span>
          </div>
        </div>
      </aside>

      <main className="app-main" id={page}>
        {session.scope === 'PLATFORM_SUPPORT' ? (
          <div className="support-banner" role="status">
            <div>
              <strong>Admin Pulso</strong>
              <span>{session.tenant.name}</span>
            </div>
            <button
              className="secondary"
              type="button"
              disabled={supportTransitioning}
              onClick={() => void exitSupport()}
            >
              {supportTransitioning ? 'Saindo…' : 'Sair do modo suporte'}
            </button>
          </div>
        ) : null}
        {session.scope === 'PLATFORM_SUPPORT' && supportError ? (
          <p className="page-feedback error" role="alert">
            {supportError}
          </p>
        ) : null}
        <header className="app-header">
          <div className="title-stack">
            <h1>Painel ADM</h1>
            <h2>{session.tenant.name}</h2>
          </div>
          <form className="header-search" role="search" onSubmit={submitGlobalSearch}>
            <label>
              <span className="sr-only">Buscar no painel</span>
              <input
                type="search"
                aria-label="Buscar no painel"
                placeholder="Buscar conversas"
                value={conversationQuery}
                onChange={(event) => setConversationQuery(event.target.value)}
              />
            </label>
          </form>
          <button
            className="notification-button secondary"
            type="button"
            aria-label={`${pendingTotal} notificações pendentes`}
            onClick={() => {
              setPage('hoje');
              window.requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>('[aria-label="Pendências de hoje"]')
                  ?.scrollIntoView({ block: 'start' }),
              );
            }}
          >
            <span aria-hidden="true">!</span>
            {pendingTotal ? <strong>{pendingTotal}</strong> : null}
          </button>
          <div className="user-menu">
            <span className="avatar">
              {(session.user.name ?? session.user.email).slice(0, 1).toUpperCase()}
            </span>
            <div className="user-menu-copy">
              <strong>{session.user.name ?? session.user.email}</strong>
              <span>
                {session.tenant.role === 'PLATFORM_ADMIN'
                  ? 'Admin Pulso'
                  : session.tenant.role === 'OWNER'
                    ? 'Proprietário'
                    : 'Integrante'}
              </span>
            </div>
            <button
              className="icon-button secondary"
              type="button"
              aria-label="Abrir menu da conta"
              aria-expanded={accountMenuOpen}
              onClick={() => {
                setAccountError('');
                setAccountMenuOpen((open) => !open);
              }}
            >
              ⌄
            </button>
            {accountMenuOpen ? (
              <div className="account-menu-popover" role="menu" aria-label="Menu da conta">
                <button
                  className="secondary"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPage('configuracoes');
                    setAccountMenuOpen(false);
                  }}
                >
                  Abrir configurações
                </button>
                <button
                  className="secondary"
                  type="button"
                  role="menuitem"
                  disabled={signingOut}
                  onClick={() => void signOut()}
                >
                  {signingOut ? 'Saindo…' : 'Sair da conta'}
                </button>
                {accountError ? (
                  <span className="account-menu-error" role="alert">
                    {accountError}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        </header>

        {lastPanelRefreshAt !== null || panelError ? (
          <div
            className={`freshness-banner ${panelError ? 'stale' : 'fresh'}`}
            role={panelError ? 'alert' : 'status'}
          >
            <strong>{panelError ? 'Painel desatualizado' : 'Painel sincronizado'}</strong>
            <span>
              {panelError
                ? `${panelError} Última sincronização: ${formatFreshnessTime(lastPanelRefreshAt)}.`
                : `Última sincronização: ${formatFreshnessTime(lastPanelRefreshAt)}.`}
            </span>
          </div>
        ) : null}

        {page === 'hoje' ? (
          <TodayPage
            session={session}
            conversations={conversations}
            actionCenter={actionCenter}
            opportunities={opportunities}
            selectedId={selectedId}
            detail={detail}
            pendingConversationIds={pendingConversationIds}
            conversationQuery={conversationQuery}
            onConversationQueryChange={setConversationQuery}
            loading={panelLoading}
            error={panelError}
            conversationError={conversationError}
            onOpen={openConversation}
            onOpenPendingConversation={openPendingConversation}
            onControl={controlConversation}
            onSend={sendHumanMessage}
            setPage={setPage}
            onRefresh={refreshCollections}
          />
        ) : page === 'conversas' ? (
          <section className="standard-page">
            <div className="page-title-row">
              <div>
                <span className="eyebrow">Atendimento</span>
                <h2>Conversas</h2>
                <p>Histórico, contexto comercial e controle humano no mesmo fluxo.</p>
              </div>
            </div>
            <ConversationWorkspace
              conversations={conversations}
              selectedId={selectedId}
              detail={detail}
              session={session}
              initialMobileView={conversationEntryView}
              pendingConversationIds={pendingConversationIds}
              query={conversationQuery}
              onQueryChange={setConversationQuery}
              error={conversationError}
              onOpen={openConversation}
              onControl={controlConversation}
              onSend={sendHumanMessage}
            />
          </section>
        ) : page === 'oportunidades' ? (
          <OpportunitiesPage
            opportunities={opportunities}
            isOwner={session.tenant.role !== 'MEMBER'}
            onOpenConversation={(conversationId) => {
              void openConversation(conversationId);
              setPage('conversas');
            }}
            onRefresh={refreshCollections}
          />
        ) : page === 'clientes' ? (
          <ClientsPage
            clients={clients}
            isOwner={session.tenant.role !== 'MEMBER'}
            onOpenConversation={(conversationId) => {
              void openConversation(conversationId);
              setPage('conversas');
            }}
            onRefresh={refreshCollections}
          />
        ) : page === 'metricas' ? (
          <MetricsPage
            metricPeriod={metricPeriod}
            setMetricPeriod={selectMetricPeriod}
            metrics={metrics}
            metricsError={metricsError}
          />
        ) : (
          <section className="standard-page">
            <div className="page-title-row">
              <div>
                <span className="eyebrow">Empresa</span>
                <h2>Configurações</h2>
                <p>Geral, WhatsApp, Playbook, equipe e permissões.</p>
              </div>
            </div>
            <SettingsPage theme={theme} setTheme={setTheme} />
          </section>
        )}
      </main>
      <nav className="mobile-navigation" aria-label="Navegação mobile">
        <button
          className={page === 'hoje' ? 'active' : ''}
          type="button"
          onClick={() => {
            setPage('hoje');
            setMobileMenuOpen(false);
          }}
        >
          Hoje
        </button>
        <button
          className={page === 'conversas' ? 'active' : ''}
          type="button"
          onClick={() => {
            setPage('conversas');
            setMobileMenuOpen(false);
          }}
        >
          Conversas
        </button>
        <button
          className={page === 'oportunidades' ? 'active' : ''}
          type="button"
          onClick={() => {
            setPage('oportunidades');
            setMobileMenuOpen(false);
          }}
        >
          Oportunidades
        </button>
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
                setPage('clientes');
                setMobileMenuOpen(false);
              }}
            >
              Clientes
            </button>
            <button
              type="button"
              onClick={() => {
                setPage('metricas');
                setMobileMenuOpen(false);
              }}
            >
              Métricas
            </button>
            <button
              type="button"
              onClick={() => {
                setPage('configuracoes');
                setMobileMenuOpen(false);
              }}
            >
              Configurações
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
