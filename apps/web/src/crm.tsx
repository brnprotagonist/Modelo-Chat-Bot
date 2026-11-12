import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
  type KeyboardEvent,
} from 'react';
import { moveBoardSummary, type BoardSummary } from './crm-board-state.js';
import { CrmPaymentCardSection } from './crm-payment-card.js';
import { CrmQuoteCard, type CrmQuote } from './crm-quote-card.js';
import { apiFetch } from './api.js';
import { usePanelResource } from './panel-resource.js';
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
type Stage = {
  id: string;
  name: string;
  commercialStage: string | null;
  archived: boolean;
};
type Pipeline = { id: string; name: string; archived: boolean; stages: Stage[] };
type Rule = { tagId: string; temperature: Temperature; commercialStage: string | null };
type Config = {
  revision: number;
  tags: Tag[];
  fields: Field[];
  pipelines: Pipeline[];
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
  revision: number;
  tags: string[];
  fields: Record<string, FieldValue>;
};
type Opportunity = {
  id: string;
  conversationId: string;
  contactId: string;
  name: string;
  phone: string;
  revision: number;
  pipelineId: string | null;
  stageId: string | null;
  assignee: string | null;
  result: 'WON' | 'LOST' | null;
  temperature: 'FRIO' | 'MORNO' | 'QUENTE';
  nextBestAction: string;
  controlState: 'AI_ACTIVE' | 'HUMAN_ACTIVE' | null;
  tags: string[];
  isDemo?: boolean;
  manualStage?: boolean;
  automaticStage?: boolean;
};
type Member = { id: string; name: string };
type Meta = {
  configuration: Config;
  canConfigure: boolean;
  canEdit: boolean;
  canApproveQuotes: boolean;
  members: Member[];
  pendingAutomation: number;
};
type ContactPage = { items: Contact[]; nextCursor: string | null };
type BoardPage = {
  items: Opportunity[];
  demoItems: Opportunity[];
  demoCount: number;
  nextCursor: string | null;
  summary: BoardSummary;
};
type ContactHistory = {
  id: string;
  conversationId: string;
  commercialStage: string;
  temperature: string;
  result: 'WON' | 'LOST' | null;
  startedAt: string;
  assignee: string | null;
};

const uid = () => crypto.randomUUID();
const clone = (c: Contact): Contact => ({
  ...c,
  tags: [...c.tags],
  fields: { ...c.fields },
});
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

export function CrmPage({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [board, setBoard] = useState<Opportunity[]>([]);
  const [boardCursor, setBoardCursor] = useState<string | null>(null);
  const [history, setHistory] = useState<ContactHistory[]>([]);
  const [pipelineId, setPipelineId] = useState('');
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [contactVersion, setContactVersion] = useState(0);
  const [boardVersion, setBoardVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [configLocked, setConfigLocked] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [view, setView] = useState<'kanban' | 'contacts'>('kanban');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newContactOpen, setNewContactOpen] = useState(false);
  const [summary, setSummary] = useState<BoardSummary | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [dropStage, setDropStage] = useState<string | null>(null);
  const [demoCount, setDemoCount] = useState(0);
  const [error, setError] = useState('');
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [quotes, setQuotes] = useState<Record<string, CrmQuote>>({});
  const pendingMoves = useRef(new Set<string>());
  const mutationEpoch = useRef(0);
  const reconcileBoard = useRef(false);
  const boardElement = useRef<HTMLDivElement | null>(null);
  const ghost = useRef<HTMLElement | null>(null);
  const previousPositions = useRef(new Map<string, DOMRect>());
  const drag = useRef<{
    id: string;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    active: boolean;
  } | null>(null);
  const boardRequest = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      ghost.current?.remove();
    },
    [],
  );
  useEffect(() => {
    const cancel = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      drag.current = null;
      ghost.current?.remove();
      ghost.current = null;
      setMovingId(null);
      setDropStage(null);
    };
    window.addEventListener('keydown', cancel);
    const blur = () => cancel({ key: 'Escape' } as globalThis.KeyboardEvent);
    window.addEventListener('blur', blur);
    const resized = () => previousPositions.current.clear();
    window.addEventListener('resize', resized);
    return () => {
      window.removeEventListener('keydown', cancel);
      window.removeEventListener('blur', blur);
      window.removeEventListener('resize', resized);
    };
  }, []);
  useLayoutEffect(() => {
    const positions = new Map<string, DOMRect>();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    boardElement.current?.querySelectorAll<HTMLElement>('[data-card-id]').forEach((element) => {
      const id = element.dataset.cardId!;
      const rect = element.getBoundingClientRect();
      const old = previousPositions.current.get(id);
      if (!reduced && old && (old.x !== rect.x || old.y !== rect.y)) {
        element.animate(
          [
            { transform: `translate(${old.x - rect.x}px, ${old.y - rect.y}px)` },
            { transform: 'translate(0, 0)' },
          ],
          { duration: 180, easing: 'ease-out' },
        );
      }
      positions.set(id, rect);
    });
    previousPositions.current = positions;
  }, [board]);
  const members = meta?.members ?? [];
  const canEdit = Boolean(meta?.canEdit);
  const canConfigure = Boolean(meta?.canConfigure);
  const activePipeline = config?.pipelines.find((p) => p.id === pipelineId);

  usePanelResource<never>({
    key: () => (view === 'kanban' && !busy ? 'crm:kanban' : null),
    canRun: () => !drag.current && !boardRequest.current && !pendingMoves.current.size && !movingId,
    wakeOnFocus: true,
    onInvalidate: () => setBoardVersion((version) => version + 1),
  });
  const quotesResource = usePanelResource<{ items: CrmQuote[] }>({
    key: () => (view === 'kanban' && !busy && meta?.canApproveQuotes ? 'crm:quotes' : null),
    load: (signal) => request('/api/crm/quotes', { signal }),
    wakeOnFocus: true,
    onData: (data) =>
      setQuotes(Object.fromEntries(data.items.map((quote) => [quote.opportunityId, quote]))),
  });

  const contactUrl = (extra?: string) =>
    `/api/crm/contacts?q=${encodeURIComponent(query)}${extra ? `&cursor=${encodeURIComponent(extra)}` : ''}`;

  function boardUrl(cursor?: string) {
    const search = new URLSearchParams();
    if (pipelineId) search.set('pipelineId', pipelineId);
    if (cursor) search.set('cursor', cursor);
    return '/api/crm/board?' + search.toString();
  }

  async function reloadMeta() {
    const data = await request<Meta>('/api/crm');
    setMeta(data);
    setConfig(data.configuration);
    setConfigLocked(false);
    setPipelineId((old) =>
      data.configuration.pipelines.some((p) => p.id === old)
        ? old
        : (data.configuration.pipelines.find((p) => !p.archived)?.id ??
          data.configuration.pipelines[0]?.id ??
          ''),
    );
  }

  useEffect(() => {
    let active = true;
    request<Meta>('/api/crm')
      .then(async (data) => {
        if (view === 'kanban' && data.canConfigure && !data.configuration.pipelines.length) {
          const initialized = await request<{ configuration: Config }>('/api/crm/initialize', {
            method: 'POST',
          });
          return { ...data, configuration: initialized.configuration };
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setMeta(data);
        setConfig(data.configuration);
        setPipelineId(
          data.configuration.pipelines.find((p) => !p.archived)?.id ??
            data.configuration.pipelines[0]?.id ??
            '',
        );
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, []);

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

  useEffect(() => {
    if (!meta || view !== 'kanban' || pendingMoves.current.size) return;
    let active = true;
    const controller = new AbortController();
    const epoch = mutationEpoch.current;
    boardRequest.current = controller;
    request<BoardPage>(boardUrl(), { signal: controller.signal })
      .then((data) => {
        if (
          !active ||
          controller.signal.aborted ||
          epoch !== mutationEpoch.current ||
          pendingMoves.current.size
        )
          return;
        setBoard([...data.items, ...(data.demoItems ?? [])]);
        setBoardCursor(data.nextCursor);
        setSummary(data.summary);
        setDemoCount(data.demoCount ?? 0);
      })
      .catch((e) => {
        if (active && !controller.signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (boardRequest.current === controller) boardRequest.current = null;
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [pipelineId, boardVersion, meta?.configuration.revision, view]);

  useEffect(() => {
    setHistory([]);
    if (!selected?.id) return;
    let active = true;
    request<{ items: ContactHistory[] }>(`/api/crm/contacts/${selected.id}/history`)
      .then((data) => {
        if (active) setHistory(data.items);
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [selected?.id]);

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
    if (!canConfigure || configLocked || busy || pendingMoves.current.size) return;
    setConfig((c) => (c ? fn(c) : c));
  }
  function editTag(id: string, patch: Partial<Tag>) {
    modify((c) => ({ ...c, tags: c.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
  }
  function editField(id: string, patch: Partial<Field>) {
    modify((c) => ({ ...c, fields: c.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  }
  function editPipeline(id: string, patch: Partial<Pipeline>) {
    modify((c) => ({
      ...c,
      pipelines: c.pipelines.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }
  function editStage(pid: string, sid: string, patch: Partial<Stage>) {
    modify((c) => ({
      ...c,
      pipelines: c.pipelines.map((p) =>
        p.id !== pid
          ? p
          : {
              ...p,
              stages: p.stages.map((s) => (s.id === sid ? { ...s, ...patch } : s)),
            },
      ),
    }));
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
      setBoardVersion((n) => n + 1);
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
    }, 'Contato criado.');
  }

  function changeOpportunity(o: Opportunity, patch: Partial<Opportunity>) {
    if (!canEdit || pendingMoves.current.has(o.id)) return;
    const next = {
      ...o,
      ...patch,
      pipelineId:
        patch.pipelineId !== undefined
          ? patch.pipelineId
          : patch.stageId
            ? pipelineId
            : o.pipelineId,
      manualStage: patch.automaticStage
        ? false
        : patch.stageId !== undefined
          ? true
          : o.manualStage,
    };
    boardRequest.current?.abort();
    mutationEpoch.current++;
    pendingMoves.current.add(o.id);
    setPendingIds(new Set(pendingMoves.current));
    setError('');
    setBoard((items) => items.map((item) => (item.id === o.id ? next : item)));
    setSummary((value) => moveBoardSummary(value, o, next));
    void (async () => {
      try {
        const saved = await request<Partial<Opportunity>>(
          `/api/crm/${o.isDemo ? 'demo-cards' : 'opportunities'}/${encodeURIComponent(o.id)}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              revision: o.revision,
              pipelineId: next.pipelineId,
              stageId: next.stageId,
              ...(!o.isDemo
                ? {
                    assignee: next.assignee,
                    ...(patch.automaticStage ? { automaticStage: true } : {}),
                  }
                : {}),
            }),
          },
        );
        const confirmed = { ...next, ...saved };
        setBoard((items) => items.map((item) => (item.id === o.id ? confirmed : item)));
        setSummary((value) => moveBoardSummary(value, next, confirmed));
      } catch (e) {
        setBoard((items) => items.map((item) => (item.id === o.id ? o : item)));
        setSummary((value) => moveBoardSummary(value, next, o));
        setError(errorText(e));
        // Reconcile ambiguous network failures and revision conflicts without repeating the write.
        try {
          let canonical: Opportunity | undefined;
          let cursor: string | undefined;
          do {
            const latest = await request<BoardPage>(boardUrl(cursor));
            canonical = [...latest.items, ...(latest.demoItems ?? [])].find(
              (item) => item.id === o.id,
            );
            cursor = latest.nextCursor ?? undefined;
          } while (!canonical && cursor);
          if (canonical) {
            const confirmed = canonical;
            setBoard((items) => items.map((item) => (item.id === o.id ? confirmed : item)));
            setSummary((value) => moveBoardSummary(value, o, confirmed));
          } else {
            // The card was removed or moved to another pipeline by another session.
            reconcileBoard.current = true;
          }
        } catch {
          /* The visible error remains; the next refresh reconciles the board. */
        }
      } finally {
        pendingMoves.current.delete(o.id);
        setPendingIds(new Set(pendingMoves.current));
        if (!pendingMoves.current.size && reconcileBoard.current) {
          reconcileBoard.current = false;
          setBoardVersion((value) => value + 1);
        }
      }
    })();
  }

  async function sendQuote(quote: CrmQuote, amountCents: number) {
    try {
      await request<unknown>(`/api/quote-requests/${encodeURIComponent(quote.id)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ valueType: 'FINAL', amountCents }),
      });
      setQuotes((current) => {
        const next = { ...current };
        delete next[quote.opportunityId];
        return next;
      });
    } finally {
      setBoardVersion((value) => value + 1);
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
      setPipelineId(
        (old) => old || result.configuration.pipelines.find((p) => !p.archived)?.id || '',
      );
      setConfigLocked(false);
    }, 'Configuração salva.');
  }

  const boardStages = activePipeline?.stages ?? [];
  const withoutStage = board.filter((o) => !boardStages.some((s) => s.id === o.stageId));
  function moveTo(o: Opportunity, stageId: string | null) {
    stageId = stageId || null;
    if (stageId === o.stageId || (o.isDemo && !stageId)) return;
    if (stageId && !boardStages.some((s) => s.id === stageId && !s.archived)) return;
    changeOpportunity(o, { pipelineId: stageId ? pipelineId : null, stageId });
  }
  function startDrag(e: PointerEvent<HTMLElement>, o: Opportunity) {
    if (!canEdit || busy || pendingMoves.current.has(o.id) || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (
      target.closest('button,input,select,summary,a,details') &&
      !target.closest('[data-drag-handle]')
    )
      return;
    if (e.pointerType !== 'mouse' && !target.closest('[data-drag-handle]')) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    drag.current = {
      id: o.id,
      x: e.clientX,
      y: e.clientY,
      offsetX: e.clientX - bounds.left,
      offsetY: e.clientY - bounds.top,
      active: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function continueDrag(e: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current) return;
    if (!current.active && Math.hypot(e.clientX - current.x, e.clientY - current.y) < 6) return;
    if (!current.active) {
      const copy = e.currentTarget.cloneNode(true) as HTMLElement;
      const rect = e.currentTarget.getBoundingClientRect();
      copy.className = 'crm card crm-drag-overlay';
      copy.removeAttribute('data-card-id');
      copy.removeAttribute('data-demo');
      copy.setAttribute('inert', '');
      copy.setAttribute('aria-hidden', 'true');
      Object.assign(copy.style, {
        position: 'fixed',
        width: rect.width + 'px',
        margin: '0',
        pointerEvents: 'none',
        zIndex: '10000',
        left: '0',
        top: '0',
      });
      document.body.appendChild(copy);
      ghost.current = copy;
    }
    current.active = true;
    if (ghost.current)
      ghost.current.style.transform = `translate3d(${e.clientX - current.offsetX}px,${e.clientY - current.offsetY}px,0) rotate(2deg)`;
    e.preventDefault();
    setMovingId(current.id);
    const boardElement = e.currentTarget.closest('.board');
    const bounds = boardElement?.getBoundingClientRect();
    if (bounds && e.clientX > bounds.right - 45) boardElement?.scrollBy({ left: 25 });
    else if (bounds && e.clientX < bounds.left + 45) boardElement?.scrollBy({ left: -25 });
    const lane = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>('[data-crm-stage]');
    setDropStage(lane?.dataset.crmStage ?? null);
  }
  function finishDrag(e: PointerEvent<HTMLElement>, o: Opportunity) {
    const current = drag.current;
    drag.current = null;
    ghost.current?.remove();
    ghost.current = null;
    if (current?.active) {
      e.preventDefault();
      const lane = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-crm-stage]');
      if (lane) moveTo(o, lane.dataset.crmStage || null);
    }
    setMovingId(null);
    setDropStage(null);
  }
  function keyboardMove(e: KeyboardEvent<HTMLButtonElement>, o: Opportunity) {
    const stages = [
      ...boardStages.filter((s) => !s.archived),
      ...(!o.isDemo ? [{ id: '', name: 'Entrada sem funil' }] : []),
    ];
    if (e.key === 'Escape') {
      drag.current = null;
      ghost.current?.remove();
      ghost.current = null;
      setMovingId(null);
      setDropStage(null);
      return;
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (movingId === o.id) {
        moveTo(o, dropStage);
        setMovingId(null);
        setDropStage(null);
      } else {
        setMovingId(o.id);
        setDropStage(o.stageId);
        setNotice('Use as setas para escolher a coluna; Enter para mover ou Escape para cancelar.');
      }
    } else if (movingId === o.id && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const next =
        stages[
          Math.max(
            0,
            Math.min(
              stages.length - 1,
              stages.findIndex((s) => s.id === (dropStage ?? '')) +
                (e.key === 'ArrowRight' ? 1 : -1),
            ),
          )
        ];
      if (next) {
        setDropStage(next.id);
        setNotice('Destino: ' + next.name + '. Enter para mover.');
      }
    }
  }
  function renderCard(o: Opportunity) {
    const name = o.name || o.phone;
    const assigneeName = members.find((m) => m.id === o.assignee)?.name;
    const quote = !o.isDemo && meta?.canApproveQuotes ? quotes[o.id] : undefined;
    const status =
      o.result === 'WON'
        ? 'Ganho'
        : o.result === 'LOST'
          ? 'Perdido'
          : o.controlState === 'HUMAN_ACTIVE'
            ? 'Atendimento humano'
            : o.controlState === 'AI_ACTIVE'
              ? 'IA ativa'
              : 'Em atendimento';
    return (
      <article
        className={'card' + (movingId === o.id ? ' crm-dragging' : '')}
        key={o.id}
        data-card-id={o.id}
        aria-busy={pendingIds.has(o.id)}
        data-demo={o.isDemo || undefined}
        onPointerDown={(e) => startDrag(e, o)}
        onPointerMove={continueDrag}
        onPointerUp={(e) => finishDrag(e, o)}
        onPointerCancel={() => {
          drag.current = null;
          ghost.current?.remove();
          ghost.current = null;
          setMovingId(null);
          setDropStage(null);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
          ghost.current?.remove();
          ghost.current = null;
          setMovingId(null);
          setDropStage(null);
        }}
      >
        <div className="crm-card-top">
          {canEdit && (
            <button
              type="button"
              className="crm-drag-handle"
              data-drag-handle
              disabled={busy || pendingIds.has(o.id)}
              aria-label={'Mover cartão de ' + name}
              aria-pressed={movingId === o.id}
              title="Segure e arraste. Pelo teclado: Espaço, setas e Enter."
              onKeyDown={(e) => keyboardMove(e, o)}
            >
              ⠿
            </button>
          )}
          <span className="crm-avatar" aria-hidden="true">
            {name.slice(0, 2).toLocaleUpperCase('pt-BR')}
          </span>
          <strong title={name}>{name}</strong>
          <span className={'crm-temperature ' + o.temperature.toLowerCase()}>
            {{ FRIO: 'Frio', MORNO: 'Morno', QUENTE: 'Quente' }[o.temperature]}
          </span>
        </div>
        <p className="crm-next-step" title={o.nextBestAction}>
          {o.nextBestAction || 'Acompanhar atendimento.'}
        </p>
        <div className="crm-chips">
          {o.isDemo && <span className="crm-chip">Demonstração</span>}
          {!o.isDemo && (
            <span className="crm-chip">
              {o.manualStage
                ? 'Etapa manual'
                : config?.automation.stages && o.stageId
                  ? 'Etapa pela IA'
                  : 'Sem classificação automática'}
            </span>
          )}
          {o.tags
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
          {!o.isDemo && (
            <span className={'crm-chip ' + (status === 'IA ativa' ? 'crm-chip-ai' : '')}>
              {status}
            </span>
          )}
        </div>
        <div className="crm-card-footer">
          <span title={assigneeName || 'Sem responsável'}>{assigneeName || 'Sem responsável'}</span>
          {!o.isDemo && (
            <button
              className="text-button"
              type="button"
              onClick={() => onOpenConversation(o.conversationId)}
            >
              Abrir conversa
            </button>
          )}
        </div>
        {quote && <CrmQuoteCard quote={quote} disabled={busy} onSend={sendQuote} />}
        <details className="crm-card-actions">
          <summary>Gerenciar cartão</summary>
          <p className="muted">{o.phone}</p>
          <label>
            Etapa
            <select
              value={o.stageId ?? ''}
              disabled={!canEdit || busy}
              onChange={(e) =>
                changeOpportunity(o, {
                  pipelineId: e.target.value ? pipelineId : null,
                  stageId: e.target.value || null,
                })
              }
            >
              {!o.isDemo && <option value="">Entrada sem funil</option>}
              {boardStages
                .filter((s) => !s.archived || s.id === o.stageId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
          {!o.isDemo && (
            <label>
              Responsável
              <select
                value={o.assignee ?? ''}
                disabled={!canEdit || busy}
                onChange={(e) => changeOpportunity(o, { assignee: e.target.value || null })}
              >
                <option value="">Sem responsável</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!o.isDemo && o.manualStage && !o.result && config?.automation.stages && (
            <button
              disabled={busy || pendingIds.has(o.id)}
              onClick={() => changeOpportunity(o, { automaticStage: true })}
            >
              Retomar classificação da IA
            </button>
          )}
          {!o.isDemo && (
            <p>
              Resultado financeiro:{' '}
              <strong>
                {o.result === 'WON' ? 'Ganho' : o.result === 'LOST' ? 'Perdido' : 'Não definido'}
              </strong>
            </p>
          )}
        </details>
      </article>
    );
  }

  return (
    <section className={'crm ' + (view === 'kanban' ? 'crm-kanban' : 'crm-contacts')}>
      <header className="crm-heading">
        <div>{view === 'kanban' ? <h1>CRM</h1> : <h2>Contatos</h2>}</div>
        {view === 'kanban' ? (
          <div className="crm-toolbar">
            <button
              className="crm-contacts-button"
              type="button"
              onClick={() => setView('contacts')}
            >
              Contatos
            </button>
            <label className="crm-pipeline">
              <span className="sr-only">Funil</span>
              <select
                value={pipelineId}
                disabled={busy || pendingIds.size > 0}
                onChange={(e) => {
                  if (e.target.value === pipelineId) return;
                  setPipelineId(e.target.value);
                  setBoard([]);
                  setBoardCursor(null);
                  setSummary(null);
                }}
              >
                {!config?.pipelines.length && <option value="">Sem funil configurado</option>}
                {config?.pipelines
                  .filter((p) => !p.archived || p.id === pipelineId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
            {canConfigure && (
              <button
                className="crm-settings-button"
                aria-label="Configurar CRM"
                aria-expanded={settingsOpen}
                aria-controls="crm-configuration"
                onClick={() => setSettingsOpen((v) => !v)}
              >
                ⚙
              </button>
            )}
          </div>
        ) : (
          <div className="crm-toolbar">
            <button className="secondary" type="button" onClick={() => setView('kanban')}>
              Voltar ao CRM
            </button>
            {canEdit && (
              <button className="crm-primary" onClick={() => setNewContactOpen(true)}>
                ＋ Novo contato
              </button>
            )}
          </div>
        )}
      </header>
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
        <div className="status" role="status">
          <p>{meta?.pendingAutomation} atualizações aguardam sincronização.</p>
          {canEdit && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await request('/api/crm/automation/retry', { method: 'POST' });
                  await reloadMeta();
                  setBoardVersion((n) => n + 1);
                  setContactVersion((n) => n + 1);
                }, 'Sincronização verificada.')
              }
            >
              Tentar sincronizar
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="status crm-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={view === 'contacts' ? 'status' : 'sr-only'} role="status" aria-live="polite">
          {notice}
        </p>
      )}

      <section aria-labelledby="contacts-title" hidden={view !== 'contacts'}>
        <span id="contacts-title" className="sr-only">
          Contatos
        </span>
        <div className="grid">
          <div className="panel">
            {!contacts.length && <p className="muted">Nenhum contato encontrado.</p>}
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
              <button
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
              </button>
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
                  <button disabled={busy}>Criar contato</button>
                </form>
              </details>
            )}
          </div>

          <div className="panel">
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
                {canEdit && <button disabled={busy}>Salvar contato</button>}
              </form>
            )}
            {selected && (
              <details open>
                <summary>Últimas oportunidades</summary>
                {!history.length && <p className="muted">Nenhuma oportunidade registrada.</p>}
                {history.map((o) => (
                  <article className="item" key={o.id}>
                    <p>
                      {new Date(o.startedAt).toLocaleDateString('pt-BR')} ·{' '}
                      {o.result === 'WON'
                        ? 'Ganho'
                        : o.result === 'LOST'
                          ? 'Perdido'
                          : 'Em atendimento'}
                    </p>
                    <p>
                      Responsável:{' '}
                      {members.find((m) => m.id === o.assignee)?.name ?? 'Não atribuído'}
                    </p>
                    <button type="button" onClick={() => onOpenConversation(o.conversationId)}>
                      Abrir conversa
                    </button>
                  </article>
                ))}
              </details>
            )}
          </div>
        </div>
      </section>

      <section aria-labelledby="board-title" hidden={view !== 'kanban'}>
        <h2 id="board-title" className="sr-only">
          Kanban
        </h2>
        <CrmPaymentCardSection
          onChanged={() => setBoardVersion((value) => value + 1)}
          onOpenConversation={onOpenConversation}
        />
        {!activePipeline && (
          <p className="crm-empty">
            {canConfigure
              ? 'Crie um funil nas configurações para organizar as etapas do atendimento.'
              : 'A empresa ainda não configurou um funil.'}
          </p>
        )}
        <div
          className="board"
          ref={boardElement}
          tabIndex={0}
          role="region"
          aria-label="Quadro de oportunidades"
        >
          {boardStages.map((stage) => (
            <section
              className={'column' + (movingId && dropStage === stage.id ? ' crm-drop-target' : '')}
              key={stage.id}
              aria-label={'Etapa ' + stage.name}
              data-crm-stage={stage.archived ? undefined : stage.id}
            >
              <h3>
                <span>{stage.name}</span>
                <small>{summary ? (summary.stageCounts[stage.id] ?? 0) : '—'}</small>
              </h3>
              {board.filter((o) => o.stageId === stage.id).map(renderCard)}
              {movingId &&
                dropStage === stage.id &&
                board.find((o) => o.id === movingId)?.stageId !== stage.id && (
                  <div className="crm-drop-slot" aria-hidden="true" />
                )}
            </section>
          ))}
          {withoutStage.length ||
          (movingId && board.some((o) => o.id === movingId && !o.isDemo)) ? (
            <section
              className={'column' + (movingId && dropStage === '' ? ' crm-drop-target' : '')}
              aria-label="Oportunidades sem funil"
              data-crm-stage=""
            >
              <h3>
                <span>Entrada · sem funil</span>
                <small>{summary?.unstaged ?? '—'}</small>
              </h3>
              {withoutStage.map(renderCard)}
              {movingId && dropStage === '' && <div className="crm-drop-slot" aria-hidden="true" />}
            </section>
          ) : null}
        </div>
        {boardCursor && (
          <button
            disabled={busy || pendingIds.size > 0}
            onClick={() =>
              void run(async () => {
                const data = await request<BoardPage>(boardUrl(boardCursor));
                setBoard((old) => [
                  ...old,
                  ...data.items.filter((o) => !old.some((item) => item.id === o.id)),
                ]);
                setBoardCursor(data.nextCursor);
                setSummary(data.summary);
              }, 'Mais oportunidades carregadas.')
            }
          >
            Carregar mais oportunidades
          </button>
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
          <details>
            <summary>Ferramentas do quadro</summary>
            <p className="muted">
              {config.automation.stages
                ? 'Classificação automática ativa.'
                : 'Classificação automática desativada.'}
            </p>
            <button
              disabled={busy || pendingIds.size > 0}
              onClick={() =>
                void run(async () => {
                  await reloadMeta();
                  setBoardVersion((v) => v + 1);
                }, 'Dados recarregados.')
              }
            >
              Recarregar dados
            </button>
            <button
              disabled={busy || !activePipeline || pendingIds.size > 0}
              onClick={() =>
                void run(
                  async () => {
                    await request('/api/crm/demo-cards', {
                      method: demoCount ? 'DELETE' : 'POST',
                      ...(demoCount ? {} : { body: JSON.stringify({ pipelineId }) }),
                    });
                    setBoardVersion((v) => v + 1);
                  },
                  demoCount ? 'Exemplos removidos.' : 'Exemplos criados.',
                )
              }
            >
              {demoCount ? 'Remover exemplos' : 'Criar cartões de teste'}
            </button>
            <p className="muted">
              Os exemplos são demonstrações, não enviam mensagens e não entram nos indicadores
              comerciais.
            </p>
          </details>
          <details>
            <summary>Etiquetas</summary>
            {config.tags.map((t) => (
              <div className="row" key={t.id}>
                <label>
                  Nome{' '}
                  <input value={t.name} onChange={(e) => editTag(t.id, { name: e.target.value })} />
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
            <button
              type="button"
              onClick={() =>
                modify((c) => ({
                  ...c,
                  tags: [...c.tags, { id: uid(), name: '', color: '#64748b', archived: false }],
                }))
              }
            >
              Adicionar etiqueta
            </button>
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
                          { TEXT: 'Texto', NUMBER: 'Número', BOOLEAN: 'Sim ou não', DATE: 'Data' }[
                            t
                          ]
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
            <button
              type="button"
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
            </button>
          </details>

          <details>
            <summary>Funis e etapas</summary>
            {config.pipelines.map((p) => (
              <details key={p.id}>
                <summary>{p.name || 'Novo funil'}</summary>
                <label>
                  Nome do funil{' '}
                  <input
                    value={p.name}
                    onChange={(e) => editPipeline(p.id, { name: e.target.value })}
                  />
                </label>
                <label>
                  Arquivado{' '}
                  <input
                    type="checkbox"
                    checked={p.archived}
                    onChange={(e) => editPipeline(p.id, { archived: e.target.checked })}
                  />
                </label>
                {p.stages.map((s) => (
                  <div className="row" key={s.id}>
                    <label>
                      Etapa{' '}
                      <input
                        value={s.name}
                        onChange={(e) => editStage(p.id, s.id, { name: e.target.value })}
                      />
                    </label>
                    <label>
                      Etapa comercial{' '}
                      <input
                        value={s.commercialStage ?? ''}
                        onChange={(e) =>
                          editStage(p.id, s.id, { commercialStage: e.target.value || null })
                        }
                      />
                    </label>
                    <label>
                      Arquivada{' '}
                      <input
                        type="checkbox"
                        checked={s.archived}
                        onChange={(e) => editStage(p.id, s.id, { archived: e.target.checked })}
                      />
                    </label>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    editPipeline(p.id, {
                      stages: [
                        ...p.stages,
                        { id: uid(), name: '', commercialStage: null, archived: false },
                      ],
                    })
                  }
                >
                  Adicionar etapa
                </button>
              </details>
            ))}
            <button
              type="button"
              onClick={() =>
                modify((c) => ({
                  ...c,
                  pipelines: [
                    ...c.pipelines,
                    {
                      id: uid(),
                      name: '',
                      archived: false,
                      stages: [
                        {
                          id: uid(),
                          name: 'Novos contatos',
                          commercialStage: null,
                          archived: false,
                        },
                      ],
                    },
                  ],
                }))
              }
            >
              Adicionar funil
            </button>
          </details>

          <details>
            <summary>Automações</summary>
            {(['tags', 'fields', 'stages', 'assignment'] as const).map((key) => (
              <label key={key}>
                {
                  {
                    tags: 'Aplicar etiquetas',
                    fields: 'Preencher campos informados pelo cliente',
                    stages: 'Atualizar etapas do funil',
                    assignment: 'Distribuir responsáveis',
                  }[key]
                }
                <input
                  type="checkbox"
                  checked={config.automation[key]}
                  onChange={(e) => editAutomation({ [key]: e.target.checked })}
                />
              </label>
            ))}
            <label>
              Funil da automação
              <select
                value={config.automation.pipelineId ?? ''}
                onChange={(e) => editAutomation({ pipelineId: e.target.value || null })}
              >
                <option value="">Nenhum</option>
                {config.pipelines
                  .filter((p) => !p.archived)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Distribuição
              <select
                value={config.automation.assignmentMode}
                onChange={(e) =>
                  editAutomation({
                    assignmentMode: e.target.value as 'DEFAULT' | 'ROUND_ROBIN',
                  })
                }
              >
                <option value="DEFAULT">Responsável padrão</option>
                <option value="ROUND_ROBIN">Rodízio</option>
              </select>
            </label>
            <label>
              Responsável padrão
              <select
                value={config.automation.defaultAssignee ?? ''}
                onChange={(e) => editAutomation({ defaultAssignee: e.target.value || null })}
              >
                <option value="">Nenhum</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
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
                <label>
                  Etapa comercial{' '}
                  <input
                    value={rule.commercialStage ?? ''}
                    onChange={(e) => editRule(i, { commercialStage: e.target.value || null })}
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    editAutomation({
                      tagRules: config.automation.tagRules.filter((_, j) => j !== i),
                    })
                  }
                >
                  Remover regra
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                editAutomation({
                  tagRules: [
                    ...config.automation.tagRules,
                    {
                      tagId: '',
                      temperature: null,
                      commercialStage: null,
                    },
                  ],
                })
              }
            >
              Adicionar regra
            </button>
          </details>
          <button
            type="button"
            disabled={busy || configLocked || pendingIds.size > 0}
            onClick={saveConfiguration}
          >
            Salvar configuração
          </button>
          {configLocked && <p className="muted">Recarregue para continuar configurando.</p>}
        </section>
      )}
    </section>
  );
}
