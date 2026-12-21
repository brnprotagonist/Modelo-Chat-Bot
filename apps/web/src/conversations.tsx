import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  useConversationHistory,
  type ConversationMedia,
  type ConversationMessage,
} from './conversation-history.js';
import { apiFetch, fetchProtectedMedia, getSessionGeneration } from './api.js';
import { notifyConversationChanged, onConversationChanged } from './conversation-events.js';
import { formatElapsedMinutes } from './duration.js';
import { QuoteSendUncertainActions } from './quote-send-resolution.js';
import { formatDate } from './format-date.js';
import type { StageTone } from './ui/badge.js';
import { ReturnToAiNotice, returnToAiNotice, type ReturnToAiResponse } from './return-to-ai.js';
import { aiGateHint, aiGateText, useAiGate, type AiGate } from './subscription-panel.js';
import { Badge, Button, EmptyState, ErrorState, Page, Skeleton, SkeletonText } from './ui/index.js';
import './conversations.css';

export type ControlState = 'AI_ACTIVE' | 'HUMAN_ACTIVE';
export type Temperature = 'FRIO' | 'MORNO' | 'QUENTE';

export type OpportunitySummary = {
  id: string;
  temperature: Temperature;
  signals: string[];
  classificationReason: string;
  nextBestAction: string;
  /** Resumo curto para o dono; ausente em oportunidades antigas. */
  ownerSummary: string | null;
  summary: {
    facts: Array<{ key: string; value: string }>;
    updates: Array<{ key: string; value: string }>;
    objection: string | null;
  };
};

export type Conversation = {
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

export type ConversationDetail = {
  id: string;
  controlState: ControlState;
  humanOwnerAuthSubject: string | null;
  contact: { name: string | null; whatsappUserId: string };
  messages: ConversationMessage[];
  messagePage?: { nextCursor: string | null };
};

/** Estado de controle vindo de `GET /api/conversations/control` (#385). */
type ConversationControl = {
  conversationId: string;
  controlState: ControlState;
  controlUpdatedAt: string;
  openPendency: {
    kind: string;
    /** Motivo da pendência aberta; `QUOTE_SEND_UNCERTAIN` é o envio incerto. */
    reasonCode?: string | null;
    /** Pedido do envio incerto de orçamento; `null` nos demais motivos. */
    quoteRequestId?: string | null;
    openedAt: string;
  } | null;
};

type ConversationStateView =
  | { kind: 'ia' }
  | {
      kind: 'pendencia';
      waitingMinutes: number;
      /** Motivo da pendência aberta, quando a origem o informa. */
      reasonCode?: string | null;
      /** Pedido do envio incerto de orçamento (`QUOTE_SEND_UNCERTAIN`). */
      quoteRequestId?: string | null;
    }
  | { kind: 'humano'; remainingMs: number };

/** Os 15 minutos do Handoff (`HANDOFF_RESUME_DELAY_MS` no backend). */
const HANDOFF_WINDOW_MS = 15 * 60 * 1_000;

const shortTime = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

async function getJson<T>(path: string, message: string, signal?: AbortSignal): Promise<T> {
  const response = await apiFetch(path, { signal });
  if (!response.ok) throw Object.assign(new Error(message), { status: response.status });
  return response.json() as Promise<T>;
}

export function contactLabel(contact: { name: string | null; whatsappUserId: string }) {
  return contact.name ?? contact.whatsappUserId;
}

/** Rótulos legíveis para o tipo cru da mensagem do WhatsApp (#A9). */
const messageTypeLabels: Record<string, string> = {
  sticker: 'Figurinha',
  image: 'Foto',
  audio: 'Áudio',
  video: 'Vídeo',
  document: 'Documento',
  location: 'Localização',
  contacts: 'Contato',
};

/** O dono lê o tipo da mensagem em português; tipo desconhecido vira "Mensagem". */
export function messageTypeLabel(type: string) {
  return messageTypeLabels[type.trim().toLowerCase()] ?? 'Mensagem';
}

function temperatureLabel(temperature: Temperature | undefined) {
  if (temperature === 'QUENTE') return 'Lead quente';
  if (temperature === 'MORNO') return 'Lead morno';
  if (temperature === 'FRIO') return 'Lead frio';
  return 'Contato';
}

/** Rótulo curto do painel do cliente, como no design. */
function temperatureShortLabel(temperature: Temperature | undefined) {
  if (temperature === 'QUENTE') return 'Quente';
  if (temperature === 'MORNO') return 'Morno';
  if (temperature === 'FRIO') return 'Frio';
  return '—';
}

/** Etapas do funil (CONTEXT.md) para a cor de `[data-stage]`; rótulo desconhecido fica neutro. */
const stageToneByLabel: Record<string, StageTone> = {
  Novo: 'novo',
  'Em atendimento': 'atendimento',
  'Aguardando orçamento': 'aguard-orcamento',
  'Orçamento enviado': 'orcamento-enviado',
  'Aguardando pagamento': 'aguard-pagamento',
  'Comprovante enviado': 'comprovante',
  Comprovante: 'comprovante',
  Comprou: 'comprou',
  'Sem interesse': 'sem-interesse',
};

function stageTone(stage: string | undefined) {
  return stage ? stageToneByLabel[stage] : undefined;
}

/** Etapas fixas do funil para o filtro da lista (CONTEXT.md). */
const STAGE_OPTIONS = [
  'Novo',
  'Em atendimento',
  'Aguardando orçamento',
  'Orçamento enviado',
  'Aguardando pagamento',
  'Comprovante enviado',
  'Comprou',
  'Sem interesse',
] as const;

/** Ícones de traço só desta tela; decorativos, o texto ao lado dá o sentido. */
const glyphs = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM16 16l4.5 4.5',
  left: 'm14.5 5.5-7 6.5 7 6.5',
  right: 'm9.5 5.5 7 6.5-7 6.5',
  close: 'm6 6 12 12M18 6 6 18',
  panelLeft: 'M4 5h16v14H4zM10 5v14',
  panelRight: 'M4 5h16v14H4zM14 5v14',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  kanban: 'M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v6h-4z',
  whatsapp:
    'M12 3a9 9 0 0 0-7.7 13.6L3 21l4.5-1.2A9 9 0 1 0 12 3ZM9.2 9.4c.4 2.2 1.8 3.6 4 4l1-1.2 1.7.9v1.4c0 .7-.6 1.2-1.3 1.1-3.5-.5-6.1-3.1-6.6-6.6-.1-.7.4-1.3 1.1-1.3h1.5l.9 1.7-1.3 1Z',
} as const;

function Glyph({ name }: { name: keyof typeof glyphs }) {
  return (
    <svg
      className="conv-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={glyphs[name]} />
    </svg>
  );
}

/** Separa o histórico por dia com a data real da mensagem, nunca uma inventada. */
function daySeparator(sentAt: string, now: number) {
  const date = new Date(sentAt);
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate());
  const days = Math.round(
    (startOf(new Date(now)).getTime() - startOf(date).getTime()) / 86_400_000,
  );
  if (days === 0) return 'Hoje';
  if (days === 1) return 'Ontem';
  return formatDate(sentAt);
}

/** Horário de hoje, "Ontem" ou a data, como o design mostra na linha da lista. */
function listDayLabel(sentAt: string, now: number) {
  const day = daySeparator(sentAt, now);
  return day === 'Hoje' ? shortTime.format(new Date(sentAt)) : day;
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

/** Iniciais e tom decorativo do avatar: cor não é dado, só o desenho do design. */
function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

function avatarTone(seed: string) {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return 1 + (hash % 5);
}

function Avatar({ name, seed, size }: { name: string; seed?: string; size?: 'lg' | 'sm' }) {
  return (
    <span
      className="conv-avatar"
      data-tone={avatarTone(seed ?? name)}
      data-size={size}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </span>
  );
}

/** Barras de temperatura do design; o texto ao lado diz o valor. */
function Temperature({ temperature }: { temperature: Temperature | undefined }) {
  if (!temperature) return <span className="conv-kv-value">—</span>;
  return (
    <span className="conv-temperature-kv" data-temp={temperature.toLowerCase()}>
      <i aria-hidden="true">
        <b />
        <b />
        <b />
      </i>
      {temperatureShortLabel(temperature)}
    </span>
  );
}

/** Chip de atendimento do design: ponto colorido e texto, sem pílula. */
function ControlChip({ state, gate }: { state: ConversationStateView; gate?: AiGate | null }) {
  if (state.kind === 'pendencia') {
    return (
      <span className="conv-ai-chip" data-state="pendencia">
        <span className="conv-attn-dot" aria-hidden="true" />
        Pendência aberta
      </span>
    );
  }
  if (state.kind === 'humano') {
    return (
      <span className="conv-ai-chip" data-state="humano">
        <span className="conv-state-dot" aria-hidden="true" />
        Você atendendo
      </span>
    );
  }
  if (aiGateText(gate)) {
    return (
      <span className="conv-ai-chip" data-state="pausada">
        <span className="conv-state-dot" aria-hidden="true" />
        IA pausada
      </span>
    );
  }
  return (
    <span className="conv-ai-chip" data-state="ia">
      <span className="conv-live-pulse" aria-hidden="true" />
      IA atendendo
    </span>
  );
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

  // A falha de download tem texto próprio: "Arquivo não disponível" não pode
  // durar para sempre sem dizer que o arquivo chegou e não pôde ser baixado.
  if (media.storageStatus === 'FAILED')
    return (
      <span className="conv-media-failed">
        Não foi possível baixar este arquivo. Ele chegou pelo WhatsApp, mas não foi baixado.
      </span>
    );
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

/**
 * Traduz o estado de controle do backend para o texto do painel (#385).
 *
 * - Pendência de Handoff aberta: a IA segue atendendo o resto e o dono responde pelo
 *   WhatsApp Business.
 * - `HUMAN_ACTIVE` sem pendência: o dono está atendendo e a IA volta 15
 *   minutos depois da última ação humana.
 * - Quando a contagem chega a zero, a tela mostra "IA atendendo" sem recarregar:
 *   o worker de Handoff devolve a conversa para a IA no backend.
 */
export function conversationStateView(
  control: ConversationControl | undefined,
  fallbackState: ControlState,
  now: number,
): ConversationStateView {
  if (control?.openPendency) {
    const waitingMinutes = Math.max(
      0,
      Math.floor((now - Date.parse(control.openPendency.openedAt)) / 60_000),
    );
    return {
      kind: 'pendencia',
      waitingMinutes,
      reasonCode: control.openPendency.reasonCode ?? null,
      quoteRequestId: control.openPendency.quoteRequestId ?? null,
    };
  }
  if ((control?.controlState ?? fallbackState) !== 'HUMAN_ACTIVE') return { kind: 'ia' };
  if (!control) return { kind: 'humano', remainingMs: HANDOFF_WINDOW_MS };
  const remainingMs = Date.parse(control.controlUpdatedAt) + HANDOFF_WINDOW_MS - now;
  if (remainingMs <= 0) return { kind: 'ia' };
  return { kind: 'humano', remainingMs };
}

function stateCopy(state: ConversationStateView, gate?: AiGate | null) {
  if (state.kind === 'ia') {
    const paused = aiGateText(gate);
    if (paused) {
      return {
        title: paused,
        text: aiGateHint(gate) ?? '',
        side: 'IA pausada',
      };
    }
    return {
      title: 'IA atendendo',
      text: '',
      side: 'IA no controle',
    };
  }
  if (state.kind === 'pendencia') {
    return {
      title: 'Pendência aberta · responda pelo WhatsApp',
      text: 'Este assunto espera você; a IA segue atendendo o resto.',
      side:
        state.waitingMinutes <= 0
          ? 'Aguardando você agora'
          : `Aguardando você há ${formatElapsedMinutes(state.waitingMinutes)}`,
    };
  }
  const minutes = Math.max(0, Math.floor(state.remainingMs / 60_000));
  const seconds = Math.ceil(state.remainingMs / 1_000) % 60;
  return {
    title: `Você está atendendo · a IA volta em ${minutes}:${String(seconds).padStart(2, '0')}`,
    text: 'Você respondeu pelo WhatsApp. A IA retoma sozinha.',
    side: `${minutes}:${String(seconds).padStart(2, '0')}`,
  };
}

type ListFilter = 'all' | 'pending' | 'ai' | 'human' | 'hot';

function ConversationList({
  conversations,
  selectedId,
  pendingConversationIds,
  controlByConversation,
  now,
  gate,
  onOpen,
}: {
  conversations: Conversation[];
  selectedId: string | null;
  pendingConversationIds: Set<string>;
  controlByConversation: Map<string, ConversationControl>;
  now: number;
  /** Portão da cobrança: com a IA pausada a lista não promete resposta. */
  gate?: AiGate | null;
  onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState<ListFilter>('all');
  const [stage, setStage] = useState<string>('todas');
  const [query, setQuery] = useState('');
  const stateFor = (conversation: Conversation) =>
    conversationStateView(
      controlByConversation.get(conversation.id),
      conversation.controlState,
      now,
    );
  const isPending = (conversation: Conversation) => pendingConversationIds.has(conversation.id);
  const filters: Array<[ListFilter, string, number]> = [
    ['all', 'Todos', conversations.length],
    ['pending', 'Pendência', conversations.filter(isPending).length],
    ['ai', 'IA atendendo', conversations.filter((item) => stateFor(item).kind === 'ia').length],
    [
      'human',
      'Você atendendo',
      conversations.filter((item) => stateFor(item).kind === 'humano').length,
    ],
    [
      'hot',
      'Quentes',
      conversations.filter((item) => item.opportunity?.temperature === 'QUENTE').length,
    ],
  ];
  const visible = conversations.filter((conversation) => {
    const state = stateFor(conversation);
    const matchesFilter =
      filter === 'all' ||
      (filter === 'hot' && conversation.opportunity?.temperature === 'QUENTE') ||
      (filter === 'pending' && isPending(conversation)) ||
      (filter === 'human' && state.kind === 'humano') ||
      (filter === 'ai' && state.kind === 'ia');
    const matchesStage = stage === 'todas' || conversation.contact.stage === stage;
    const haystack = `${contactLabel(conversation.contact)} ${
      conversation.lastMessage?.body ?? ''
    }`.toLowerCase();
    return matchesFilter && matchesStage && haystack.includes(query.toLowerCase());
  });

  return (
    <section
      className="conv-pane conv-pane-list"
      aria-label="Lista de conversas"
      data-tour="conversations-list"
    >
      <div className="conv-list-tools">
        <label className="conv-search">
          <Glyph name="search" />
          <span className="sr-only">Buscar conversa</span>
          <input
            aria-label="Buscar conversas"
            type="search"
            placeholder="Buscar conversa"
            value={query}
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="conv-chips" role="group" aria-label="Filtros de conversas">
          {filters.map(([value, label, count]) => (
            <button
              className="conv-chip"
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label} <span className="conv-chip-count">{count}</span>
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="conv-stage">
          Filtrar por Etapa
        </label>
        <select
          className="conv-select"
          id="conv-stage"
          value={stage}
          onChange={(event) => setStage(event.target.value)}
        >
          <option value="todas">Todas as Etapas</option>
          {STAGE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      <div className="conv-list">
        {visible.length === 0 ? (
          <div className="conv-list-empty">
            <span>
              {conversations.length === 0
                ? 'Nenhuma conversa ainda.'
                : 'Nenhuma conversa com esse filtro.'}
            </span>
            {conversations.length > 0 ? (
              <Button
                size="sm"
                variant="soft"
                onClick={() => {
                  setFilter('all');
                  setStage('todas');
                  setQuery('');
                }}
              >
                Limpar filtros
              </Button>
            ) : null}
          </div>
        ) : (
          visible.map((conversation) => {
            const state = stateFor(conversation);
            const opportunity = conversation.opportunity;
            const active = selectedId === conversation.id;
            const name = contactLabel(conversation.contact);
            return (
              <button
                className={`conv-item conversation-card${active ? ' is-active' : ''}`}
                key={conversation.id}
                type="button"
                aria-current={active}
                data-attn={isPending(conversation) ? '' : undefined}
                onClick={() => onOpen(conversation.id)}
              >
                <Avatar name={name} seed={conversation.id} />
                <span className="conv-copy">
                  <span className="conv-top">
                    <strong>{name}</strong>
                    <time>
                      {conversation.lastMessage
                        ? listDayLabel(conversation.lastMessage.sentAt, now)
                        : ''}
                    </time>
                  </span>
                  <span className="conv-preview">
                    {conversation.lastMessage?.body ??
                      (conversation.lastMessage
                        ? messageTypeLabel(conversation.lastMessage.type)
                        : 'Sem mensagens')}
                  </span>
                  <span className="conv-tags">
                    {conversation.contact.stage ? (
                      <Badge stage={stageTone(conversation.contact.stage)}>
                        {conversation.contact.stage}
                      </Badge>
                    ) : null}
                    <ControlChip state={state} gate={gate} />
                    {opportunity ? (
                      <span
                        className="conv-temperature"
                        data-temp={opportunity.temperature.toLowerCase()}
                      >
                        <i aria-hidden="true">
                          <b />
                          <b />
                          <b />
                        </i>
                        {temperatureLabel(opportunity.temperature)}
                      </span>
                    ) : null}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}

export function ConversationChat({
  detail,
  tenantId,
  error,
  state,
  view,
  gate,
  detailsOpen = true,
  hasOpenPendency = false,
  onBackToList,
  onShowContact,
  onCollapseDetails,
}: {
  detail: ConversationDetail | null;
  tenantId: string;
  error: string;
  state: ConversationStateView;
  view: 'list' | 'chat' | 'context';
  gate?: AiGate | null;
  /** O painel do cliente está aberto: o botão do cabeçalho fecha em vez de abrir. */
  detailsOpen?: boolean;
  /** Há pendência aberta nesta conversa mesmo com a IA no controle. */
  hasOpenPendency?: boolean;
  onBackToList: () => void;
  onShowContact: () => void;
  onCollapseDetails: () => void;
}) {
  const historyRef = useRef<HTMLDivElement>(null);
  const openedConversationIdRef = useRef<string | null>(null);
  const history = useConversationHistory(detail, tenantId, historyRef);
  const conversationId = detail?.id ?? null;
  const copy = stateCopy(state, gate);
  // A data só separa mensagens quando o dia muda; é a data real de cada envio.
  const historyRows = useMemo(() => {
    let previousDay = '';
    return history.messages.map((message) => {
      const day = daySeparator(message.sentAt, Date.now());
      const showDay = day !== previousDay;
      previousDay = day;
      return { message, day: showDay ? day : null };
    });
  }, [history.messages]);
  const [returning, setReturning] = useState(false);
  const [returnError, setReturnError] = useState('');
  const [returnNotice, setReturnNotice] = useState('');

  /** Devolve a conversa para a IA direto do detalhe (#A4) e avisa a tela. */
  async function returnToAi() {
    if (!conversationId || returning) return;
    setReturning(true);
    setReturnError('');
    setReturnNotice('');
    try {
      const response = await apiFetch(`/api/conversations/${conversationId}/return-to-ai`, {
        method: 'POST',
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setReturnError(
          body?.message ?? 'Não foi possível devolver a conversa para a IA. Tente de novo.',
        );
        return;
      }
      const body = (await response.json().catch(() => null)) as ReturnToAiResponse | null;
      // Fora da janela de 24 horas a IA não é chamada: a tela explica que a
      // resposta fica esperando o cliente escrever de novo.
      setReturnNotice(returnToAiNotice(body));
      notifyConversationChanged(conversationId);
    } catch {
      setReturnError('Não foi possível devolver a conversa para a IA. Tente de novo.');
    } finally {
      setReturning(false);
    }
  }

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

  const name = detail ? contactLabel(detail.contact) : '';
  // Envio incerto de orçamento: a IA segue atendendo, o assunto em espera é o
  // orçamento e "Devolver para a IA" não resolve esse sinal — quem resolve é
  // confirmar a chegada ou reenviar o mesmo valor aprovado.
  const uncertainQuote = state.kind === 'pendencia' && state.reasonCode === 'QUOTE_SEND_UNCERTAIN';
  const uncertainQuoteRequestId = uncertainQuote ? (state.quoteRequestId ?? null) : null;
  const iaTitle = aiGateText(gate) ?? 'IA atendendo';

  return (
    <section
      className="conv-pane conv-pane-chat"
      aria-label="Conversa aberta"
      data-tour="conversations-chat"
    >
      <header className="conv-chat-head">
        <button
          className="conv-icon-button conv-back-to-list"
          type="button"
          aria-label="Voltar para lista"
          onClick={onBackToList}
        >
          <Glyph name="left" />
        </button>
        {detail ? (
          <>
            <Avatar name={name} seed={detail.id} />
            <div className="conv-chat-id">
              <strong role="heading" aria-level={2}>
                {name}
              </strong>
              <span>
                {detail.contact.whatsappUserId} · <span className="conv-wa">WhatsApp</span>
              </span>
            </div>
            <button
              className="conv-icon-button conv-details-toggle"
              type="button"
              aria-label="Ver contato"
              title="Detalhes do cliente"
              aria-pressed={detailsOpen}
              onClick={detailsOpen ? onCollapseDetails : onShowContact}
            >
              <Glyph name="panelRight" />
            </button>
          </>
        ) : (
          <strong className="conv-chat-placeholder">Conversas</strong>
        )}
      </header>
      {detail ? (
        <div className="conv-state-banner" data-state={state.kind} role="status" aria-live="polite">
          {state.kind === 'humano' ? (
            <span className="conv-countdown" aria-hidden="true">
              <svg viewBox="0 0 34 34">
                <circle className="conv-countdown-track" cx="17" cy="17" r="15" />
                <circle
                  className="conv-countdown-bar"
                  cx="17"
                  cy="17"
                  r="15"
                  strokeDasharray={2 * Math.PI * 15}
                  strokeDashoffset={
                    2 *
                    Math.PI *
                    15 *
                    (1 - Math.min(1, Math.max(0, state.remainingMs / HANDOFF_WINDOW_MS)))
                  }
                />
              </svg>
            </span>
          ) : state.kind === 'pendencia' && !uncertainQuote ? (
            <span className="conv-attn-dot" aria-hidden="true" />
          ) : (
            <span className="conv-live-pulse" aria-hidden="true" />
          )}
          <div className="conv-state-copy">
            <strong data-testid="conversation-state-title">
              {state.kind === 'humano' ? (
                <>
                  Você está atendendo · a IA volta em{' '}
                  <span data-testid="conversation-state-side">{copy.side}</span>
                </>
              ) : uncertainQuote ? (
                iaTitle
              ) : (
                copy.title
              )}
            </strong>
            {uncertainQuote ? (
              <span data-testid="conversation-state-side">
                Orçamento em espera: confirme se chegou para o cliente.
              </span>
            ) : state.kind === 'pendencia' || copy.text ? (
              <span
                data-testid={state.kind === 'pendencia' ? 'conversation-state-side' : undefined}
              >
                {state.kind === 'pendencia' ? copy.side : copy.text}
              </span>
            ) : null}
          </div>
          {uncertainQuoteRequestId ? (
            <QuoteSendUncertainActions
              quoteRequestId={uncertainQuoteRequestId}
              contactName={name}
              size="sm"
              onResolved={(message) => {
                setReturnNotice(message);
                if (conversationId) notifyConversationChanged(conversationId);
              }}
              onRetry={() => {
                if (conversationId) notifyConversationChanged(conversationId);
              }}
            />
          ) : !uncertainQuote && (state.kind !== 'ia' || hasOpenPendency) ? (
            <Button
              className="conv-return-action"
              size="sm"
              variant="soft"
              disabled={returning}
              onClick={() => void returnToAi()}
            >
              {returning ? 'Devolvendo…' : 'Devolver para a IA'}
            </Button>
          ) : null}
        </div>
      ) : null}
      {returnError ? (
        <p className="conv-inline-error conv-return-error" role="alert">
          {returnError}
        </p>
      ) : null}
      <ReturnToAiNotice className="conv-return-notice" text={returnNotice} />
      {!detail ? (
        error ? (
          <div className="conv-feedback">
            <p className="conv-inline-error" role="alert">
              {error}
            </p>
          </div>
        ) : (
          <div className="conv-feedback">
            <EmptyState
              icon="chat"
              title="Nenhuma conversa aberta"
              description="Escolha uma conversa na lista."
              action={
                <Button variant="soft" onClick={onBackToList}>
                  Ver a lista
                </Button>
              }
            />
          </div>
        )
      ) : history.denied ? (
        <div className="conv-feedback">
          <p className="conv-inline-error" role="alert">
            {history.error}
          </p>
        </div>
      ) : (
        <>
          <div ref={historyRef} className="conv-history" aria-label="Histórico da conversa">
            {history.showNavigation ? (
              <nav
                className="conversation-history-navigation"
                aria-label="Navegação do histórico"
                aria-busy={history.pending}
              >
                <span>{history.historical ? 'Histórico' : 'Recentes'}</span>
                <Button
                  size="sm"
                  aria-label="Mensagens anteriores"
                  disabled={history.pending || !history.hasOlder}
                  onClick={history.older}
                >
                  Anteriores
                </Button>
                {history.hasNewer ? (
                  <Button
                    size="sm"
                    aria-label="Mensagens mais recentes"
                    disabled={history.pending}
                    onClick={history.newer}
                  >
                    Mais recentes
                  </Button>
                ) : null}
                {history.historical ? (
                  <Button size="sm" aria-label="Voltar às recentes" onClick={history.recent}>
                    Recentes
                  </Button>
                ) : null}
                {history.pending ? <small role="status">Carregando…</small> : null}
                {history.error ? (
                  <p className="conv-inline-error" role="alert">
                    {history.error}
                  </p>
                ) : null}
                {history.retry ? (
                  <Button size="sm" disabled={history.pending} onClick={history.retry}>
                    Tentar novamente
                  </Button>
                ) : null}
              </nav>
            ) : null}
            {history.messages.length === 0 ? (
              <p className="conv-list-foot">Nenhuma mensagem ainda.</p>
            ) : (
              historyRows.map(({ message, day }) => (
                <Fragment key={message.id}>
                  {day ? <span className="conv-day-sep">{day}</span> : null}
                  <article
                    className={`conv-message ${message.direction === 'OUTBOUND' ? 'outbound' : 'inbound'}`}
                    data-message-id={message.id}
                  >
                    {message.media && !message.media.contentExpired ? (
                      <div className="conv-media">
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
                    ) : !message.media ? (
                      <p className="conv-message-kind">{messageTypeLabel(message.type)}</p>
                    ) : message.media.contentExpired ? (
                      <p className="conv-message-unavailable">
                        {messageTypeLabel(message.type)} · conteúdo indisponível.
                      </p>
                    ) : null}
                    <div className="conv-bubble-meta">
                      <time>{shortTime.format(new Date(message.sentAt))}</time>
                      {message.direction === 'OUTBOUND' && message.deliveryStatus ? (
                        message.deliveryStatus === 'FAILED' ? (
                          <span className="conv-delivery failed">
                            {deliveryStatusLabel(
                              message.deliveryStatus,
                              message.deliveryErrorCodes,
                            )}
                          </span>
                        ) : (
                          <span
                            className="conv-delivery"
                            role="img"
                            aria-label={deliveryStatusLabel(
                              message.deliveryStatus,
                              message.deliveryErrorCodes,
                            )}
                            title={deliveryStatusLabel(
                              message.deliveryStatus,
                              message.deliveryErrorCodes,
                            )}
                          >
                            <Glyph name="check" />
                          </span>
                        )
                      ) : null}
                    </div>
                  </article>
                </Fragment>
              ))
            )}
          </div>
          {error ? (
            <p className="conv-inline-error" role="alert">
              {error}
            </p>
          ) : null}
        </>
      )}
      <footer className="conv-chat-foot">
        <Glyph name="whatsapp" />
        <p>
          Você responde pelo WhatsApp Business. A IA volta sozinha 15 min depois da sua última
          mensagem.
        </p>
      </footer>
    </section>
  );
}

function CustomerDetails({
  conversation,
  state,
  gate,
  crmEnabled,
  onOpenCrmContact,
  onClose,
}: {
  conversation: Conversation | null;
  state: ConversationStateView;
  gate?: AiGate | null;
  crmEnabled: boolean;
  onOpenCrmContact: (phone: string) => void;
  onClose: () => void;
}) {
  const opportunity = conversation?.opportunity ?? null;
  const interest = interestFromOpportunity(opportunity);
  const summaryText = readableSummaryFacts(opportunity?.summary.facts ?? [])
    .slice(0, 3)
    .map((fact) => `${fact.label}: ${fact.value}`)
    .join(' · ');
  const pausedHint = state.kind === 'ia' ? aiGateHint(gate) : null;
  return (
    <aside className="conv-pane conv-pane-details" aria-label="Contexto comercial">
      <div className="conv-pane-head">
        <h2 className="conv-pane-title">Cliente</h2>
        <button
          className="conv-icon-button"
          type="button"
          aria-label="Recolher painel de detalhes ( ] )"
          title="Fechar detalhes"
          onClick={onClose}
        >
          <Glyph name="close" />
        </button>
      </div>
      {!conversation ? (
        <div className="conv-details-body">
          <p className="conv-list-foot">Selecione uma conversa para ver o contexto.</p>
        </div>
      ) : (
        <div className="conv-details-body">
          <div className="conv-details-id">
            <Avatar name={contactLabel(conversation.contact)} seed={conversation.id} size="lg" />
            <div>
              <h3>{contactLabel(conversation.contact)}</h3>
              <span>{conversation.contact.whatsappUserId}</span>
            </div>
          </div>
          <div className="conv-kv">
            <span className="conv-eyebrow">Etapa</span>
            <div className="conv-detail-tags">
              {conversation.contact.stage ? (
                <Badge stage={stageTone(conversation.contact.stage)}>
                  {conversation.contact.stage}
                </Badge>
              ) : (
                <span className="conv-kv-value">—</span>
              )}
            </div>
          </div>
          <div className="conv-kv">
            <span className="conv-eyebrow">Temperatura</span>
            <div>
              <Temperature temperature={opportunity?.temperature} />
            </div>
          </div>
          <div className="conv-kv">
            <span className="conv-eyebrow">Atendimento</span>
            <div className="conv-detail-tags">
              <ControlChip state={state} gate={gate} />
            </div>
            {state.kind === 'pendencia' ? (
              <p className="conv-detail-hint">
                Este assunto espera você; a IA continua atendendo o resto.
              </p>
            ) : state.kind === 'humano' ? (
              <p className="conv-detail-hint">
                Você está atendendo esta conversa. A IA volta 15 minutos depois da sua última
                resposta.
              </p>
            ) : pausedHint ? (
              <p className="conv-detail-hint">{pausedHint}</p>
            ) : null}
          </div>
          <div className="conv-kv">
            <span className="conv-eyebrow">Interesse</span>
            <span className="conv-kv-value">{interest ?? '—'}</span>
          </div>
          <div className="conv-kv">
            <span className="conv-eyebrow">Resumo da IA</span>
            <p>{opportunity?.ownerSummary?.trim() || summaryText || '—'}</p>
          </div>
          <div className="conv-kv">
            <span className="conv-eyebrow">Próxima ação</span>
            <p>{opportunity?.nextBestAction || '—'}</p>
          </div>
          {crmEnabled && state.kind !== 'ia' ? (
            <button
              className="conv-details-action"
              type="button"
              aria-label="Abrir no CRM"
              onClick={() => onOpenCrmContact(conversation.contact.whatsappUserId)}
            >
              <Glyph name="kanban" />
              <span aria-hidden="true">Abrir card no CRM</span>
            </button>
          ) : null}
          <details className="conv-detail-reason">
            <summary>Por que esta classificação</summary>
            <p>{opportunity?.classificationReason ?? 'Sem classificação ainda.'}</p>
          </details>
        </div>
      )}
    </aside>
  );
}

function WorkspaceSkeleton() {
  return (
    <div className="conv-workspace" aria-busy="true" aria-label="Carregando conversas">
      <section className="conv-pane conv-pane-list">
        <div className="conv-skeleton-tools">
          <Skeleton height="40px" radius="10px" />
          <Skeleton height="32px" radius="999px" />
          <Skeleton height="38px" radius="10px" />
        </div>
        <div className="conv-skeleton-list">
          {Array.from({ length: 6 }, (_, index) => (
            <div className="conv-skeleton-row" key={index}>
              <Skeleton width="34px" height="34px" radius="50%" />
              <span className="conv-skeleton-copy">
                <Skeleton width="60%" height="12px" />
                <SkeletonText lines={2} lineHeight="10px" />
              </span>
            </div>
          ))}
        </div>
      </section>
      <section className="conv-pane conv-pane-chat">
        <div className="conv-skeleton-chat">
          <Skeleton width="45%" height="18px" />
          <Skeleton height="52px" radius="12px" />
          <Skeleton width="70%" height="52px" radius="14px" />
          <Skeleton width="64%" height="52px" radius="14px" />
          <Skeleton width="72%" height="52px" radius="14px" />
        </div>
      </section>
      <aside className="conv-pane conv-pane-details">
        <div className="conv-skeleton-chat">
          <Skeleton width="52px" height="52px" radius="50%" />
          <Skeleton width="70%" height="14px" />
          <SkeletonText lines={3} lineHeight="10px" />
          <SkeletonText lines={4} lineHeight="10px" />
        </div>
      </aside>
    </div>
  );
}

/**
 * Tela Conversas em 3 painéis (#385): lista, conversa e detalhes do cliente.
 *
 * Não envia mensagem e não assume a conversa: o dono responde pelo app do
 * WhatsApp Business. O único controle aqui é devolver para a IA uma conversa em
 * que ela está em silêncio.
 */
export function ConversationsPage({
  conversations,
  selectedId,
  detail,
  tenantId,
  pendingConversationIds,
  pendingCount,
  loading,
  error,
  panelError,
  crmEnabled = false,
  onOpen,
  onOpenCrmContact,
  onRetry,
  initialMobileView = 'list',
  openChatRequest,
}: {
  conversations: Conversation[];
  selectedId: string | null;
  detail: ConversationDetail | null;
  tenantId: string;
  pendingConversationIds: Set<string>;
  /** Pendências abertas (itens, não conversas) para o subtítulo do Atendimento. */
  pendingCount: number;
  loading: boolean;
  error: string;
  panelError: string;
  /** O CRM está ligado para esta empresa: só então "Abrir no CRM" aparece. */
  crmEnabled?: boolean;
  onOpen: (id: string) => void;
  /** Abre o card do mesmo contato no CRM pelo telefone do WhatsApp (#A12). */
  onOpenCrmContact?: (phone: string) => void;
  onRetry: () => Promise<void>;
  initialMobileView?: 'list' | 'chat';
  /**
   * Muda a cada pedido explícito de abrir a conversa (aviso de cliente
   * esperando, fila da Hoje). No celular a tela Conversas já costuma estar
   * montada quando o pedido chega, então a visão inicial não basta: o pedido
   * abre o painel da conversa sem remontar a tela.
   */
  openChatRequest?: number;
}) {
  const [mobileView, setMobileView] = useState<'list' | 'chat' | 'context'>(initialMobileView);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [narrow, setNarrow] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia('(max-width: 1200px)').matches,
  );
  const [controlByConversation, setControlByConversation] = useState<
    Map<string, ConversationControl>
  >(new Map());
  const [controlError, setControlError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  /** Portão da IA (cobrança e `ai_enabled`): a tela nunca promete resposta pausada. */
  const gate = useAiGate();
  /** Detalhe buscado de novo depois de uma ação, enquanto a tela está aberta (#A4). */
  const [freshDetail, setFreshDetail] = useState<ConversationDetail | null>(null);

  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const currentDetail = freshDetail?.id === selectedId ? freshDetail : detail;
  const selectedControl = selected ? controlByConversation.get(selected.id) : undefined;
  const selectedState = conversationStateView(
    selectedControl,
    selected?.controlState ?? currentDetail?.controlState ?? 'AI_ACTIVE',
    now,
  );

  const loadControl = useCallback(async (signal?: AbortSignal) => {
    try {
      const control = await getJson<ConversationControl[]>(
        '/api/conversation-control',
        'Não foi possível carregar o estado das conversas.',
        signal,
      );
      setControlByConversation(new Map(control.map((entry) => [entry.conversationId, entry])));
      setControlError('');
    } catch (cause) {
      if (signal?.aborted) return;
      setControlError(
        cause instanceof Error
          ? cause.message
          : 'Não foi possível carregar o estado das conversas.',
      );
    }
  }, []);

  // Recarrega também ao trocar de empresa (modo suporte), como antes do lint de hooks.
  useEffect(() => {
    const controller = new AbortController();
    void loadControl(controller.signal);
    return () => controller.abort();
  }, [loadControl, conversations, tenantId]);

  // Depois de qualquer ação que muda uma conversa (devolver para a IA), a lista,
  // o estado e o detalhe vêm da API outra vez, sem recarregar a página (#A4).
  useEffect(
    () =>
      onConversationChanged((changedId) => {
        void loadControl();
        void onRetry().catch(() => undefined);
        if (changedId !== selectedId) return;
        void getJson<ConversationDetail>(
          `/api/conversations/${changedId}`,
          'Não foi possível atualizar a conversa.',
        )
          .then(setFreshDetail)
          .catch(() => undefined);
      }),
    [loadControl, onRetry, selectedId],
  );

  useEffect(() => setFreshDetail(null), [selectedId]);

  const hasHumanConversation = useMemo(
    () =>
      conversations.some(
        (conversation) =>
          conversationStateView(
            controlByConversation.get(conversation.id),
            conversation.controlState,
            now,
          ).kind === 'humano',
      ),
    [conversations, controlByConversation, now],
  );

  const hasOpenPendency = useMemo(
    () =>
      conversations.some((conversation) =>
        Boolean(controlByConversation.get(conversation.id)?.openPendency),
      ),
    [conversations, controlByConversation],
  );

  useEffect(() => {
    if (!hasHumanConversation && !hasOpenPendency) return;
    const timer = window.setInterval(
      () => setNow(Date.now()),
      hasHumanConversation ? 1_000 : 60_000,
    );
    return () => window.clearInterval(timer);
  }, [hasHumanConversation, hasOpenPendency]);

  useEffect(() => {
    // Três painéis precisam de ~1200 px com o menu lateral aberto; abaixo disso
    // o painel vira a visão de uma coluna, sem espremer a conversa.
    const media = window.matchMedia('(max-width: 1200px)');
    const sync = () => setNarrow(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  // A visão inicial só vale na montagem; um pedido novo precisa abrir a
  // conversa mesmo com a tela já montada (o celular abre em Conversas).
  const handledChatRequestRef = useRef(openChatRequest);
  useEffect(() => {
    if (openChatRequest === handledChatRequestRef.current) return;
    handledChatRequestRef.current = openChatRequest;
    setMobileView('chat');
  }, [openChatRequest]);

  const closeDetails = useCallback(() => {
    if (narrow) setMobileView('chat');
    else setRightOpen(false);
  }, [narrow]);

  const openDetailsView = useCallback(() => {
    setRightOpen(true);
    setMobileView('context');
  }, []);

  const toggleLeft = useCallback(() => {
    if (narrow) setMobileView('list');
    else setLeftOpen((current) => !current);
  }, [narrow]);

  const toggleRight = useCallback(() => {
    if (narrow) setMobileView((current) => (current === 'context' ? 'chat' : 'context'));
    else setRightOpen((current) => !current);
  }, [narrow]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      )
        return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === '[') {
        event.preventDefault();
        toggleLeft();
      } else if (event.key === ']') {
        event.preventDefault();
        toggleRight();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleLeft, toggleRight]);

  useEffect(() => {
    if (mobileView !== 'list') return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileView('chat');
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [mobileView]);

  const description = `${conversations.length} ${
    conversations.length === 1 ? 'conversa' : 'conversas'
  } · ${pendingCount} ${pendingCount === 1 ? 'pendência aberta' : 'pendências abertas'}`;

  const retry = useCallback(async () => {
    await loadControl();
    await onRetry();
  }, [loadControl, onRetry]);

  if (loading && conversations.length === 0) {
    return (
      <div className="conversations-screen">
        <Page
          title="Atendimento"
          description={description}
          actions={
            <button
              className="conv-icon-button conv-list-toggle"
              type="button"
              aria-label="Mostrar a lista"
              title="Lista ( [ )"
              aria-pressed={leftOpen}
              onClick={toggleLeft}
            >
              <Glyph name="panelLeft" />
            </button>
          }
        >
          <WorkspaceSkeleton />
        </Page>
      </div>
    );
  }

  if (panelError && conversations.length === 0) {
    return (
      <div className="conversations-screen">
        <Page title="Atendimento">
          <ErrorState
            title="Não foi possível carregar as conversas"
            description="Tente de novo. Se continuar, recarregue a página."
            onRetry={() => void retry()}
          />
        </Page>
      </div>
    );
  }

  if (!loading && conversations.length === 0) {
    return (
      <div className="conversations-screen">
        <Page title="Atendimento">
          <EmptyState
            icon="chat"
            title="Ainda sem conversas"
            description="Quando um cliente mandar mensagem, a conversa aparece aqui. Veja como a IA responde:"
            action={
              <Button variant="soft" onClick={() => (window.location.hash = '#assistente')}>
                Testar
              </Button>
            }
          />
        </Page>
      </div>
    );
  }

  return (
    <div className="conversations-screen">
      <Page
        title="Atendimento"
        description={description}
        actions={
          <button
            className="conv-icon-button conv-list-toggle"
            type="button"
            aria-label="Mostrar a lista"
            title="Lista ( [ )"
            aria-pressed={leftOpen}
            onClick={toggleLeft}
          >
            <Glyph name="panelLeft" />
          </button>
        }
      >
        {panelError ? (
          <div className="conv-page-error">
            <p className="conv-inline-error" role="alert">
              {panelError}
            </p>
            <Button size="sm" onClick={() => void retry()}>
              Tentar de novo
            </Button>
          </div>
        ) : null}
        {controlError ? (
          <div className="conv-page-error">
            <p className="conv-inline-error" role="alert">
              {controlError}
            </p>
            <Button size="sm" onClick={() => void loadControl()}>
              Tentar de novo
            </Button>
          </div>
        ) : null}
        <div
          className="conv-workspace"
          data-tour="conversations-workspace"
          data-left={leftOpen ? 'open' : 'closed'}
          data-right={rightOpen ? 'open' : 'closed'}
          data-view={mobileView}
          data-narrow={narrow ? 'true' : 'false'}
        >
          <ConversationList
            conversations={conversations}
            selectedId={selectedId}
            pendingConversationIds={pendingConversationIds}
            controlByConversation={controlByConversation}
            now={now}
            gate={gate}
            onOpen={(id) => {
              onOpen(id);
              setMobileView('chat');
            }}
          />
          <ConversationChat
            key={getSessionGeneration() + ':' + selectedId}
            detail={currentDetail?.id === selectedId ? currentDetail : null}
            tenantId={tenantId}
            error={error}
            state={selectedState}
            view={mobileView}
            gate={gate}
            detailsOpen={narrow ? mobileView === 'context' : rightOpen}
            hasOpenPendency={selected ? pendingConversationIds.has(selected.id) : false}
            onBackToList={() => setMobileView('list')}
            onShowContact={openDetailsView}
            onCollapseDetails={closeDetails}
          />
          <CustomerDetails
            conversation={selected}
            state={selectedState}
            gate={gate}
            crmEnabled={crmEnabled}
            onOpenCrmContact={(phone) => onOpenCrmContact?.(phone)}
            onClose={closeDetails}
          />
        </div>
      </Page>
    </div>
  );
}
