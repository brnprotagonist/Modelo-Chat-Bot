import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CrmPaymentCardSection } from './crm-payment-card.js';
import { CrmQuoteCard, type CrmQuote } from './crm-quote-card.js';
import { apiFetch } from './api.js';
import { usePanelResource } from './panel-resource.js';
import { Badge, Button, EmptyState, ErrorState, Page, Skeleton, SkeletonText } from './ui/index.js';
import './crm.css';

type FieldValue = string | number | boolean;
type FieldType = 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'DATE';
type Temperature = 'FRIO' | 'MORNO' | 'QUENTE' | null;

type Tag = { id: string; name: string; color: string; archived: boolean };
type Field = {
  id: string;
  key: string;
  name: string;
  type: FieldType;
  archived: boolean;
  aiEnabled: boolean;
};
type Rule = { tagId: string; temperature: Temperature; commercialStage: string | null };
/**
 * A configuração guardada ainda carrega funis antigos; o painel não os mostra
 * e os devolve sem mudança ao salvar.
 */
type Config = {
  revision: number;
  tags: Tag[];
  fields: Field[];
  pipelines: unknown[];
  automation: {
    tags: boolean;
    fields: boolean;
    stages: boolean;
    assignment: boolean;
    pipelineId: string | null;
    tagRules: Rule[];
    assignmentMode: 'DEFAULT' | 'ROUND_ROBIN';
    defaultAssignee: string | null;
  };
};

type Contact = {
  id: string;
  name: string;
  phone: string;
  stage: string;
  conversationId: string | null;
  revision: number;
  tags: string[];
  fields: Record<string, FieldValue>;
};
type Meta = {
  configuration: Config;
  canConfigure: boolean;
  canEdit: boolean;
  canApproveQuotes: boolean;
  pendingAutomation: number;
};
type ContactPage = { items: Contact[]; nextCursor: string | null };
type BoardCard = {
  contactId: string;
  name: string;
  phone: string;
  stage: string;
  tags: string[];
  conversationId: string | null;
  controlState: 'AI_ACTIVE' | 'HUMAN_ACTIVE' | null;
  temperature: Temperature;
  nextBestAction: string | null;
  lastActivityAt: string | null;
  pending: boolean;
  lastQuoteCents: number | null;
};
type BoardColumn = { stage: string; total: number; items: BoardCard[] };

const clone = (c: Contact): Contact => ({
  ...c,
  tags: [...c.tags],
  fields: { ...c.fields },
});
const uid = () => crypto.randomUUID();
const statusOf = (e: unknown): number | undefined => {
  const x = e as { status?: number; response?: { status?: number } };
  return x?.status ?? x?.response?.status;
};
const errorText = (e: unknown) =>
  statusOf(e) === 409
    ? 'Este registro mudou em outra sessão. Recarregue os dados antes de salvar novamente.'
    : statusOf(e) === 400
      ? 'Confira os nomes, os valores dos campos e as regras antes de salvar.'
      : statusOf(e) === 403
        ? 'Seu acesso não permite esta alteração.'
        : statusOf(e) === 500
          ? 'Não foi possível concluir agora. Seus dados digitados foram preservados.'
          : e instanceof Error
            ? e.message
            : 'Falha na operação. Tente novamente.';
const money = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const activity = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Sem atividade';
const temperatureText = (temperature: Temperature) =>
  temperature ? { FRIO: 'Frio', MORNO: 'Morno', QUENTE: 'Quente' }[temperature] : null;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const raw: unknown = await apiFetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (raw instanceof Response) {
    if (!raw.ok) throw Object.assign(new Error(`HTTP ${raw.status}`), { status: raw.status });
    return raw.status === 204 ? (undefined as T) : ((await raw.json()) as T);
  }
  return raw as T;
}

/** Esqueleto do quadro: as mesmas colunas e cartões que vão chegar. */
function BoardSkeleton() {
  return (
    <div className="crm-board-skeleton" aria-busy="true">
      {Array.from({ length: 4 }, (_, column) => (
        <div className="crm-column" key={column}>
          <Skeleton width="55%" height="12px" />
          <div className="crm-card crm-card-skeleton">
            <Skeleton width="42px" height="10px" />
            <SkeletonText lines={2} />
            <Skeleton width="70%" height="10px" />
          </div>
          <div className="crm-card crm-card-skeleton">
            <Skeleton width="48px" height="10px" />
            <SkeletonText lines={2} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CrmPage({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [columns, setColumns] = useState<BoardColumn[]>([]);
  const [query, setQuery] = useState('');
  const [boardQuery, setBoardQuery] = useState('');
  const [boardSearch, setBoardSearch] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [contactVersion, setContactVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [configLocked, setConfigLocked] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [view, setView] = useState<'kanban' | 'contacts'>('kanban');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newContactOpen, setNewContactOpen] = useState(false);
  const [error, setError] = useState('');
  const [metaFailed, setMetaFailed] = useState(false);
  const [metaAttempt, setMetaAttempt] = useState(0);
  const [boardError, setBoardError] = useState('');
  const [boardLoading, setBoardLoading] = useState(true);
  const [quotes, setQuotes] = useState<Record<string, CrmQuote>>({});
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [visibleStage, setVisibleStage] = useState('');

  const canEdit = Boolean(meta?.canEdit);
  const canConfigure = Boolean(meta?.canConfigure);

  const board = usePanelResource<{ columns: BoardColumn[] }>({
    key: () => (view === 'kanban' && meta ? 'crm:board:' + boardSearch : null),
    load: (signal) => request(`/api/crm/board?q=${encodeURIComponent(boardSearch)}`, { signal }),
    wakeOnFocus: true,
    onData: (data) => {
      setColumns(data.columns);
      setVisibleStage((current) =>
        data.columns.some((column) => column.stage === current)
          ? current
          : (data.columns[0]?.stage ?? ''),
      );
    },
    onLoading: setBoardLoading,
    onError: (message) => setBoardError(message ?? ''),
    classifyError: () => ({ message: 'Não foi possível atualizar o funil agora.' }),
  });
  const quotesResource = usePanelResource<{ items: CrmQuote[] }>({
    key: () => (view === 'kanban' && meta?.canApproveQuotes ? 'crm:quotes' : null),
    load: (signal) => request('/api/crm/quotes', { signal }),
    wakeOnFocus: true,
    onData: (data) =>
      setQuotes(Object.fromEntries(data.items.map((quote) => [quote.contactId, quote]))),
  });

  const contactUrl = (extra?: string) =>
    `/api/crm/contacts?q=${encodeURIComponent(query)}${extra ? `&cursor=${encodeURIComponent(extra)}` : ''}`;

  async function reloadMeta() {
    const data = await request<Meta>('/api/crm');
    setMeta(data);
    setConfig(data.configuration);
    setConfigLocked(false);
  }

  useEffect(() => {
    let active = true;
    setMetaFailed(false);
    request<Meta>('/api/crm')
      .then((data) => {
        if (!active) return;
        setMeta(data);
        setConfig(data.configuration);
      })
      .catch(() => {
        // Sem os metadados a página inteira fica sem ação: mostre o erro com
        // uma tentativa real em vez de um esqueleto eterno.
        if (active) setMetaFailed(true);
      });
    return () => {
      active = false;
    };
  }, [metaAttempt]);

  useEffect(() => {
    const timer = setTimeout(() => setBoardSearch(boardQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [boardQuery]);

  useEffect(() => {
    if (view !== 'contacts') return;
    let active = true;
    const timer = setTimeout(() => {
      request<ContactPage>(contactUrl())
        .then((data) => {
          if (!active) return;
          setContacts(data.items);
          setCursor(data.nextCursor);
        })
        .catch((e) => {
          if (active) setError(errorText(e));
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, contactVersion, view]);

  /** Troca de Etapa no celular: a coluna vem para a borda e a aba acompanha. */
  const showStage = useCallback((stage: string) => {
    const list = boardRef.current;
    const target = list?.querySelector<HTMLElement>(`[data-stage="${CSS.escape(stage)}"]`);
    if (!list || !target) return;
    list.scrollTo({
      left:
        list.scrollLeft + target.getBoundingClientRect().left - list.getBoundingClientRect().left,
      behavior: 'smooth',
    });
    setVisibleStage(stage);
  }, []);

  const syncVisibleStage = useCallback(() => {
    const list = boardRef.current;
    if (!list) return;
    const left = list.getBoundingClientRect().left + 16;
    let current = '';
    list.querySelectorAll<HTMLElement>('[data-stage]').forEach((column) => {
      if (column.getBoundingClientRect().left <= left) current = column.dataset.stage ?? '';
    });
    if (current) setVisibleStage(current);
  }, []);

  async function run(action: () => Promise<void>, message: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await action();
      setNotice(message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function modify(fn: (c: Config) => Config) {
    if (!canConfigure || configLocked || busy) return;
    setConfig((c) => (c ? fn(c) : c));
  }
  function editTag(id: string, patch: Partial<Tag>) {
    modify((c) => ({ ...c, tags: c.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  }
  function editField(id: string, patch: Partial<Field>) {
    modify((c) => ({ ...c, fields: c.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  }
  function editAutomation(patch: Partial<Config['automation']>) {
    modify((c) => ({ ...c, automation: { ...c.automation, ...patch } }));
  }
  function editRule(index: number, patch: Partial<Rule>) {
    if (!config) return;
    editAutomation({
      tagRules: config.automation.tagRules.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    });
  }

  function setContactField(field: Field, raw: string) {
    setSelected((c) => {
      if (!c) return c;
      const fields = { ...c.fields };
      if (raw === '') delete fields[field.id];
      else
        fields[field.id] =
          field.type === 'NUMBER' ? Number(raw) : field.type === 'BOOLEAN' ? raw === 'true' : raw;
      return { ...c, fields };
    });
  }

  function saveContact(e: FormEvent) {
    e.preventDefault();
    if (!selected || !canEdit) return;
    const draft = selected;
    void run(async () => {
      const saved = await request<{ revision: number }>(
        `/api/crm/contacts/${encodeURIComponent(draft.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            revision: draft.revision,
            name: draft.name,
            tags: draft.tags,
            fields: draft.fields,
          }),
        },
      );
      setSelected({ ...draft, revision: saved.revision });
      setContactVersion((n) => n + 1);
      board.invalidate();
    }, 'Contato salvo.');
  }

  function createContact(e: FormEvent) {
    e.preventDefault();
    if (!canEdit || !contactName.trim() || !contactPhone.trim()) return;
    void run(async () => {
      await request('/api/crm/contacts', {
        method: 'POST',
        body: JSON.stringify({ name: contactName.trim(), phone: contactPhone.trim() }),
      });
      setContactName('');
      setContactPhone('');
      setNewContactOpen(false);
      setContactVersion((n) => n + 1);
      board.invalidate();
    }, 'Contato criado.');
  }

  async function sendQuote(quote: CrmQuote, amountCents: number) {
    try {
      await request<unknown>(`/api/quote-requests/${encodeURIComponent(quote.id)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ valueType: 'FINAL', amountCents }),
      });
      setQuotes((current) => {
        const next = { ...current };
        delete next[quote.contactId];
        return next;
      });
    } finally {
      void board.reload();
      void quotesResource.reload();
    }
  }

  function saveConfiguration() {
    if (!config || !canConfigure || configLocked) return;
    const keys = config.fields.filter((f) => !f.archived).map((f) => f.key.trim());
    if (keys.some((k) => !k) || new Set(keys).size !== keys.length) {
      setError('As chaves dos campos ativos devem ser únicas e não vazias.');
      return;
    }
    void run(async () => {
      const result = await request<{ configuration: Config }>('/api/crm/configuration', {
        method: 'PUT',
        body: JSON.stringify(config),
      });
      setConfig(result.configuration);
      setMeta((m) => m && { ...m, configuration: result.configuration });
      setConfigLocked(false);
      board.invalidate();
    }, 'Configuração salva.');
  }

  function renderCard(card: BoardCard) {
    const name = card.name || card.phone;
    const quote = meta?.canApproveQuotes ? quotes[card.contactId] : undefined;
    const status =
      card.controlState === 'HUMAN_ACTIVE'
        ? 'Atendimento humano'
        : card.controlState === 'AI_ACTIVE'
          ? 'IA ativa'
          : 'Sem conversa';
    return (
      <article
        className="card crm-card"
        key={card.contactId}
        data-card-id={card.contactId}
        data-pending={card.pending ? 'true' : undefined}
      >
        <div className="crm-card-top">
          <span className="crm-avatar" aria-hidden="true">
            {name.slice(0, 2).toLocaleUpperCase('pt-BR')}
          </span>
          <div className="crm-card-identity">
            <strong title={name}>{name}</strong>
            <span className="crm-card-phone">{card.phone}</span>
          </div>
          {card.temperature && (
            <span className={'crm-temperature ' + card.temperature.toLowerCase()}>
              {temperatureText(card.temperature)}
            </span>
          )}
        </div>
        <p className="crm-next-step" title={card.nextBestAction ?? undefined}>
          {card.nextBestAction || 'Acompanhar atendimento.'}
        </p>
        <div className="crm-chips">
          {card.tags
            .map((id) => config?.tags.find((t) => t.id === id))
            .filter((t): t is Tag => Boolean(t))
            .slice(0, 2)
            .map((t) => (
              <span
                key={t.id}
                className="crm-chip"
                title={t.name}
                style={{ borderLeft: '3px solid ' + t.color }}
              >
                {t.name}
              </span>
            ))}
          {card.pending && <Badge tone="warning">Pendência aberta</Badge>}
          <Badge tone={status === 'IA ativa' ? 'success' : 'neutral'}>{status}</Badge>
        </div>
        <div className="crm-card-footer">
          <span>
            {card.lastQuoteCents !== null
              ? 'Último valor ' + money(card.lastQuoteCents) + ' · '
              : ''}
            {activity(card.lastActivityAt)}
          </span>
          {card.conversationId && (
            <button
              className="text-button"
              type="button"
              onClick={() => onOpenConversation(card.conversationId!)}
            >
              Abrir conversa
            </button>
          )}
        </div>
        {quote && <CrmQuoteCard quote={quote} disabled={busy} onSend={sendQuote} />}
      </article>
    );
  }

  const boardTotal = columns.reduce((sum, column) => sum + column.total, 0);
  const description =
    view === 'kanban'
      ? 'O funil inteiro, uma coluna por Etapa. A IA move o contato; você resolve as pendências pelo card.'
      : 'Cadastro dos contatos, etiquetas e campos personalizados.';

  if (metaFailed && !meta) {
    return (
      <section className="crm crm-kanban">
        <Page title="CRM" description={description}>
          <ErrorState
            title="Não foi possível carregar o CRM"
            description="Confira sua conexão e tente de novo."
            onRetry={() => setMetaAttempt((value) => value + 1)}
          />
        </Page>
      </section>
    );
  }

  return (
    <section className={'crm ' + (view === 'kanban' ? 'crm-kanban' : 'crm-contacts')}>
      <Page
        title={view === 'kanban' ? 'CRM' : 'Contatos'}
        description={description}
        actions={
          view === 'kanban' ? (
            <div className="ui-page-actions" data-tour="crm-actions">
              <Button onClick={() => setView('contacts')}>Contatos</Button>
              <label className="crm-search">
                <span className="sr-only">Buscar no quadro</span>
                <input
                  type="search"
                  placeholder="Nome ou telefone"
                  maxLength={120}
                  value={boardQuery}
                  onChange={(e) => setBoardQuery(e.target.value)}
                />
              </label>
              {canConfigure && (
                <Button
                  variant="ghost"
                  aria-label="Configurar CRM"
                  aria-expanded={settingsOpen}
                  aria-controls="crm-configuration"
                  onClick={() => setSettingsOpen((v) => !v)}
                >
                  ⚙
                </Button>
              )}
            </div>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setView('kanban')}>
                Voltar ao CRM
              </Button>
              {canEdit && (
                <Button variant="primary" onClick={() => setNewContactOpen(true)}>
                  ＋ Novo contato
                </Button>
              )}
            </>
          )
        }
      >
        {view === 'contacts' && (
          <label className="crm-search">
            <span className="sr-only">Buscar contatos</span>
            <input
              type="search"
              placeholder="Nome, telefone ou etiqueta"
              maxLength={120}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
        {Boolean(meta?.pendingAutomation) && (
          <div className="crm-note" role="status">
            <p>{meta?.pendingAutomation} atualizações aguardam sincronização.</p>
            {canEdit && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await request('/api/crm/automation/retry', { method: 'POST' });
                    await reloadMeta();
                    board.invalidate();
                    setContactVersion((n) => n + 1);
                  }, 'Sincronização verificada.')
                }
              >
                Tentar sincronizar
              </Button>
            )}
          </div>
        )}
        {error && (
          <p className="crm-alert" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p
            className={view === 'contacts' ? 'crm-alert crm-alert-ok' : 'sr-only'}
            role="status"
            aria-live="polite"
          >
            {notice}
          </p>
        )}

        <section aria-labelledby="contacts-title" hidden={view !== 'contacts'}>
          <span id="contacts-title" className="sr-only">
            Contatos
          </span>
          <div className="crm-contacts-grid">
            <div className="crm-panel">
              {!contacts.length && (
                <p className="muted">
                  Nenhum contato encontrado. Ajuste a busca ou use o cadastro manual abaixo.
                </p>
              )}
              <ul className="list">
                {contacts.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSelected(clone(c));
                      }}
                    >
                      {c.name} <small className="muted">{c.phone}</small>
                    </button>
                  </li>
                ))}
              </ul>
              {cursor && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const data = await request<ContactPage>(contactUrl(cursor));
                      setContacts((old) => [
                        ...old,
                        ...data.items.filter((c) => !old.some((x) => x.id === c.id)),
                      ]);
                      setCursor(data.nextCursor);
                    }, 'Mais contatos carregados.')
                  }
                >
                  Carregar mais
                </Button>
              )}
              {canEdit && (
                <details
                  open={newContactOpen}
                  onToggle={(e) => setNewContactOpen(e.currentTarget.open)}
                >
                  <summary>Cadastro manual</summary>
                  <form onSubmit={createContact}>
                    <label>
                      Nome{' '}
                      <input
                        required
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                      />
                    </label>
                    <label>
                      Telefone{' '}
                      <input
                        type="tel"
                        required
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                      />
                    </label>
                    <Button type="submit" disabled={busy}>
                      Criar contato
                    </Button>
                  </form>
                </details>
              )}
            </div>

            <div className="crm-panel">
              <h3>Contato</h3>
              {!selected && <p className="muted">Selecione um contato.</p>}
              {selected && (
                <form onSubmit={saveContact}>
                  <label>
                    Nome do contato
                    <input
                      required
                      maxLength={120}
                      value={selected.name ?? ''}
                      disabled={!canEdit || busy}
                      onChange={(e) => setSelected((c) => c && { ...c, name: e.target.value })}
                    />
                  </label>
                  <p>{selected.phone}</p>
                  <p>
                    Etapa: <strong>{selected.stage}</strong>
                  </p>
                  {Boolean(config?.tags.length) && (
                    <fieldset disabled={!canEdit || busy}>
                      <legend>Etiquetas</legend>
                      {config?.tags
                        .filter((t) => !t.archived || selected.tags.includes(t.id))
                        .map((t) => (
                          <label key={t.id}>
                            <input
                              type="checkbox"
                              checked={selected.tags.includes(t.id)}
                              disabled={t.archived && !selected.tags.includes(t.id)}
                              onChange={(e) =>
                                setSelected(
                                  (c) =>
                                    c && {
                                      ...c,
                                      tags: e.target.checked
                                        ? [...new Set([...c.tags, t.id])]
                                        : c.tags.filter((id) => id !== t.id),
                                    },
                                )
                              }
                            />
                            {t.name}
                            {t.archived ? ' (arquivada)' : ''}
                          </label>
                        ))}
                    </fieldset>
                  )}
                  {Boolean(config?.fields.length) && (
                    <fieldset disabled={!canEdit || busy}>
                      <legend>Campos personalizados</legend>
                      {config?.fields
                        .filter((f) => !f.archived || f.id in selected.fields)
                        .map((f) => {
                          const value = selected.fields[f.id];
                          return (
                            <label key={f.id}>
                              {f.name}
                              {f.type === 'BOOLEAN' ? (
                                <select
                                  disabled={f.archived}
                                  value={value === undefined ? '' : String(value)}
                                  onChange={(e) => setContactField(f, e.target.value)}
                                >
                                  <option value="">Não informado</option>
                                  <option value="true">Sim</option>
                                  <option value="false">Não</option>
                                </select>
                              ) : (
                                <input
                                  disabled={f.archived}
                                  type={
                                    f.type === 'NUMBER'
                                      ? 'number'
                                      : f.type === 'DATE'
                                        ? 'date'
                                        : 'text'
                                  }
                                  value={value === undefined ? '' : String(value)}
                                  onChange={(e) => setContactField(f, e.target.value)}
                                />
                              )}
                            </label>
                          );
                        })}
                    </fieldset>
                  )}
                  {canEdit && (
                    <Button type="submit" disabled={busy}>
                      Salvar contato
                    </Button>
                  )}
                </form>
              )}
              {selected?.conversationId && (
                <Button
                  variant="ghost"
                  onClick={() => onOpenConversation(selected.conversationId!)}
                >
                  Abrir conversa
                </Button>
              )}
            </div>
          </div>
        </section>

        <section
          aria-labelledby="board-title"
          hidden={view !== 'kanban'}
          className="crm-board-section"
          data-tour="crm-board"
        >
          <h2 id="board-title" className="sr-only">
            Kanban
          </h2>
          <CrmPaymentCardSection
            onChanged={() => void board.reload()}
            onOpenConversation={onOpenConversation}
          />
          {boardError && columns.length > 0 && (
            <div className="crm-alert crm-alert-row" role="alert">
              <span>{boardError}</span>
              <Button size="sm" onClick={() => void board.reload()}>
                Tentar de novo
              </Button>
            </div>
          )}
          {boardError && columns.length === 0 ? (
            <ErrorState
              title="Não foi possível carregar o funil"
              description="Tente de novo. Se continuar, recarregue a página."
              onRetry={() => void board.reload()}
            />
          ) : boardLoading && columns.length === 0 ? (
            <BoardSkeleton />
          ) : boardTotal === 0 ? (
            <EmptyState
              symbol="◎"
              title={
                boardSearch ? 'Nenhum contato com essa busca' : 'Nenhum contato no funil ainda'
              }
              description={
                boardSearch
                  ? 'Tente outro nome ou telefone. A busca vale para todo o funil.'
                  : 'Quando um cliente escrever para o WhatsApp da empresa, ele aparece aqui. A IA move a Etapa sozinha e as pendências chegam como cartões para você resolver.'
              }
              action={
                boardSearch ? (
                  <Button onClick={() => setBoardQuery('')}>Limpar busca</Button>
                ) : (
                  <Button onClick={() => setView('contacts')}>Ver contatos</Button>
                )
              }
            />
          ) : (
            <>
              <nav className="crm-stage-tabs" aria-label="Etapas do funil">
                {columns.map((column) => (
                  <button
                    key={column.stage}
                    type="button"
                    aria-current={visibleStage === column.stage ? 'true' : undefined}
                    onClick={() => showStage(column.stage)}
                  >
                    {column.stage}
                    <small>{column.total}</small>
                  </button>
                ))}
              </nav>
              <div
                className="board"
                ref={boardRef}
                data-tour="crm-columns"
                onScroll={syncVisibleStage}
                tabIndex={0}
                role="region"
                aria-label="Quadro de contatos por Etapa"
                aria-busy={boardLoading || undefined}
              >
                {columns.map((column) => (
                  <section
                    className="column"
                    key={column.stage}
                    data-stage={column.stage}
                    aria-label={'Etapa ' + column.stage}
                  >
                    <h3>
                      <span>{column.stage}</span>
                      <small>{column.total}</small>
                    </h3>
                    {column.items.map(renderCard)}
                    {column.items.length === 0 && (
                      <p className="crm-column-empty">
                        Nenhum contato nesta Etapa. A IA move o contato quando ele avança.
                      </p>
                    )}
                    {column.total > column.items.length && (
                      <p className="crm-column-note">
                        Mostrando {column.items.length} de {column.total}. Use a busca para
                        encontrar os demais.
                      </p>
                    )}
                  </section>
                ))}
              </div>
              <p className="crm-board-hint">Deslize para o lado para ver as outras Etapas.</p>
            </>
          )}
        </section>

        {view === 'kanban' && canConfigure && config && (
          <section
            aria-labelledby="config-title"
            id="crm-configuration"
            className="crm-configuration"
            hidden={!settingsOpen}
          >
            <h2 id="config-title">Configurar CRM</h2>
            <p className="muted">
              As Etapas do funil são fixas e a IA move o contato entre elas. Aqui ficam as etiquetas
              e os campos de cada contato.
            </p>
            <details>
              <summary>Etiquetas</summary>
              {config.tags.map((t) => (
                <div className="row" key={t.id}>
                  <label>
                    Nome{' '}
                    <input
                      value={t.name}
                      onChange={(e) => editTag(t.id, { name: e.target.value })}
                    />
                  </label>
                  <label>
                    Cor{' '}
                    <input
                      value={t.color}
                      onChange={(e) => editTag(t.id, { color: e.target.value })}
                    />
                  </label>
                  <label>
                    Arquivada{' '}
                    <input
                      type="checkbox"
                      checked={t.archived}
                      onChange={(e) => editTag(t.id, { archived: e.target.checked })}
                    />
                  </label>
                </div>
              ))}
              <Button
                variant="ghost"
                onClick={() =>
                  modify((c) => ({
                    ...c,
                    tags: [...c.tags, { id: uid(), name: '', color: '#64748b', archived: false }],
                  }))
                }
              >
                Adicionar etiqueta
              </Button>
            </details>

            <details>
              <summary>Campos personalizados</summary>
              {config.fields.map((f) => (
                <div className="row" key={f.id}>
                  <label>
                    Nome{' '}
                    <input
                      value={f.name}
                      onChange={(e) => editField(f.id, { name: e.target.value })}
                    />
                  </label>
                  <label>
                    Tipo{' '}
                    <select
                      disabled={meta?.configuration.fields.some((saved) => saved.id === f.id)}
                      value={f.type}
                      onChange={(e) => editField(f.id, { type: e.target.value as FieldType })}
                    >
                      {(['TEXT', 'NUMBER', 'BOOLEAN', 'DATE'] as const).map((t) => (
                        <option key={t} value={t}>
                          {
                            {
                              TEXT: 'Texto',
                              NUMBER: 'Número',
                              BOOLEAN: 'Sim ou não',
                              DATE: 'Data',
                            }[t]
                          }
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    IA habilitada{' '}
                    <input
                      type="checkbox"
                      checked={f.aiEnabled}
                      onChange={(e) => editField(f.id, { aiEnabled: e.target.checked })}
                    />
                  </label>
                  <label>
                    Arquivado{' '}
                    <input
                      type="checkbox"
                      checked={f.archived}
                      onChange={(e) => editField(f.id, { archived: e.target.checked })}
                    />
                  </label>
                </div>
              ))}
              <Button
                variant="ghost"
                onClick={() =>
                  modify((c) => ({
                    ...c,
                    fields: [
                      ...c.fields,
                      {
                        id: uid(),
                        key: `campo_${uid().slice(0, 8)}`,
                        name: '',
                        type: 'TEXT',
                        archived: false,
                        aiEnabled: false,
                      },
                    ],
                  }))
                }
              >
                Adicionar campo
              </Button>
            </details>

            <details>
              <summary>Automações</summary>
              {(['tags', 'fields'] as const).map((key) => (
                <label key={key}>
                  {
                    {
                      tags: 'Aplicar etiquetas',
                      fields: 'Preencher campos informados pelo cliente',
                    }[key]
                  }
                  <input
                    type="checkbox"
                    checked={config.automation[key]}
                    onChange={(e) => editAutomation({ [key]: e.target.checked })}
                  />
                </label>
              ))}
              <h3>Regras de etiquetas</h3>
              {config.automation.tagRules.map((rule, i) => (
                <div className="row" key={i}>
                  <label>
                    Etiqueta
                    <select
                      value={rule.tagId}
                      onChange={(e) => editRule(i, { tagId: e.target.value })}
                    >
                      <option value="">Selecione</option>
                      {config.tags
                        .filter((t) => !t.archived || t.id === rule.tagId)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Temperatura
                    <select
                      value={rule.temperature ?? ''}
                      onChange={(e) =>
                        editRule(i, { temperature: (e.target.value || null) as Temperature })
                      }
                    >
                      <option value="">Qualquer</option>
                      <option value="FRIO">Frio</option>
                      <option value="MORNO">Morno</option>
                      <option value="QUENTE">Quente</option>
                    </select>
                  </label>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      editAutomation({
                        tagRules: config.automation.tagRules.filter((_, j) => j !== i),
                      })
                    }
                  >
                    Remover regra
                  </Button>
                </div>
              ))}
              <Button
                variant="ghost"
                onClick={() =>
                  editAutomation({
                    tagRules: [
                      ...config.automation.tagRules,
                      { tagId: '', temperature: 'QUENTE', commercialStage: null },
                    ],
                  })
                }
              >
                Adicionar regra
              </Button>
            </details>
            <Button variant="primary" disabled={busy || configLocked} onClick={saveConfiguration}>
              Salvar configuração
            </Button>
            {configLocked && <p className="muted">Recarregue para continuar configurando.</p>}
          </section>
        )}
      </Page>
    </section>
  );
}
