import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from './api.js';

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
};
type Member = { id: string; name: string };
type Meta = {
  configuration: Config;
  canConfigure: boolean;
  canEdit: boolean;
  members: Member[];
  pendingAutomation: number;
};
type ContactPage = { items: Contact[]; nextCursor: string | null };
type BoardPage = { items: Opportunity[]; nextCursor: string | null };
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
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (raw instanceof Response) {
    if (!raw.ok) throw Object.assign(new Error(`HTTP ${raw.status}`), { status: raw.status });
    return raw.status === 204 ? (undefined as T) : ((await raw.json()) as T);
  }
  return raw as T;
}

const css = `
.crm{color:var(--text,#17212f);background:var(--surface,#fff);font:inherit}
.crm *{box-sizing:border-box}
.crm h1,.crm h2,.crm h3{margin:.35rem 0 .8rem}
.crm button,.crm input,.crm select{font:inherit}
.crm input,.crm select{max-width:100%;padding:.45rem;border:1px solid var(--border,#94a3b8);border-radius:6px;background:var(--surface,#fff);color:inherit}
.crm button{padding:.5rem .75rem;border:1px solid var(--border,#94a3b8);border-radius:6px;background:var(--surface-strong,#f1f5f9);color:inherit;cursor:pointer}
.crm button:disabled,.crm select:disabled{opacity:.55;cursor:not-allowed}
.crm :focus-visible{outline:3px solid var(--green-strong,#2563eb);outline-offset:2px}
.crm label{display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;margin:.35rem 0}
.crm .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:1rem}
.crm .panel,.crm details{border:1px solid var(--border,#cbd5e1);border-radius:10px;padding:1rem;margin:.75rem 0;background:var(--surface-strong,var(--surface,#fff))}
.crm .row{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin:.5rem 0}
.crm .item{padding:.6rem;border-bottom:1px solid var(--border,#cbd5e1)}
.crm .list{list-style:none;padding:0;margin:0}
.crm .list button{width:100%;text-align:left}
.crm .board{display:flex;gap:1rem;overflow-x:auto;padding-bottom:1rem}
.crm .column{flex:0 0 260px;min-width:260px;border:1px solid var(--border,#cbd5e1);border-radius:8px;padding:.65rem}
.crm .card{padding:.7rem;margin:.5rem 0;border:1px solid var(--border,#cbd5e1);border-radius:7px}
.crm .muted{color:var(--muted,#64748b)}
.crm .status{padding:.65rem;border:1px solid var(--border,#cbd5e1);border-radius:6px}
.crm summary{cursor:pointer;font-weight:600}
`;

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

  const members = meta?.members ?? [];
  const canEdit = Boolean(meta?.canEdit);
  const canConfigure = Boolean(meta?.canConfigure);
  const activePipeline = config?.pipelines.find((p) => p.id === pipelineId);

  const contactUrl = (extra?: string) =>
    `/api/crm/contacts?q=${encodeURIComponent(query)}${extra ? `&cursor=${encodeURIComponent(extra)}` : ''}`;

  async function reloadMeta() {
    const data = await request<Meta>('/api/crm');
    setMeta(data);
    setConfig(data.configuration);
    setConfigLocked(false);
    setPipelineId((old) =>
      data.configuration.pipelines.some((p) => p.id === old)
        ? old
        : (data.configuration.pipelines.find((p) => !p.archived)?.id ?? ''),
    );
  }

  useEffect(() => {
    let active = true;
    request<Meta>('/api/crm')
      .then((data) => {
        if (!active) return;
        setMeta(data);
        setConfig(data.configuration);
        setPipelineId(data.configuration.pipelines.find((p) => !p.archived)?.id ?? '');
      })
      .catch((e) => {
        if (active) setNotice(errorText(e));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      request<ContactPage>(contactUrl())
        .then((data) => {
          if (!active) return;
          setContacts(data.items);
          setCursor(data.nextCursor);
        })
        .catch((e) => {
          if (active) setNotice(errorText(e));
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, contactVersion]);

  useEffect(() => {
    if (!pipelineId) return;
    let active = true;
    request<BoardPage>(`/api/crm/board?pipelineId=${encodeURIComponent(pipelineId)}`)
      .then((data) => {
        if (active) {
          setBoard(data.items);
          setBoardCursor(data.nextCursor);
        }
      })
      .catch((e) => {
        if (active) setNotice(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [pipelineId, boardVersion]);

  useEffect(() => {
    setHistory([]);
    if (!selected?.id) return;
    let active = true;
    request<{ items: ContactHistory[] }>(`/api/crm/contacts/${selected.id}/history`)
      .then((data) => {
        if (active) setHistory(data.items);
      })
      .catch((e) => {
        if (active) setNotice(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [selected?.id]);

  async function run(action: () => Promise<void>, message: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await action();
      setNotice(message);
    } catch (e) {
      setNotice(errorText(e));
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
      await request(`/api/crm/contacts/${encodeURIComponent(draft.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          revision: draft.revision,
          name: draft.name,
          tags: draft.tags,
          fields: draft.fields,
        }),
      });
      setSelected(null);
      setContactVersion((n) => n + 1);
    }, 'Contato salvo. Selecione-o novamente para continuar.');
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
      setContactVersion((n) => n + 1);
    }, 'Contato criado.');
  }

  function changeOpportunity(o: Opportunity, patch: Partial<Opportunity>) {
    if (!canEdit) return;
    void run(async () => {
      await request(`/api/crm/opportunities/${encodeURIComponent(o.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          revision: o.revision,
          pipelineId:
            patch.pipelineId !== undefined
              ? patch.pipelineId
              : patch.stageId
                ? pipelineId
                : o.pipelineId,
          stageId: patch.stageId !== undefined ? patch.stageId : o.stageId,
          assignee: patch.assignee !== undefined ? patch.assignee : o.assignee,
        }),
      });
      setBoardVersion((n) => n + 1);
    }, 'Oportunidade atualizada.');
  }

  function saveConfiguration() {
    if (!config || !canConfigure || configLocked) return;
    const keys = config.fields.filter((f) => !f.archived).map((f) => f.key.trim());
    if (keys.some((k) => !k) || new Set(keys).size !== keys.length) {
      setNotice('As chaves dos campos ativos devem ser únicas e não vazias.');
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
  function renderCard(o: Opportunity) {
    return (
      <article className="card" key={o.id}>
        <strong>{o.name}</strong>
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
            <option value="">Sem etapa</option>
            {boardStages
              .filter((s) => !s.archived || s.id === o.stageId)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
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
        <p>
          Resultado financeiro:{' '}
          <strong>
            {o.result === 'WON' ? 'Ganho' : o.result === 'LOST' ? 'Perdido' : 'Não definido'}
          </strong>
        </p>
        <button type="button" onClick={() => onOpenConversation(o.conversationId)}>
          Abrir conversa
        </button>
      </article>
    );
  }

  return (
    <section className="crm">
      <style>{css}</style>
      <h1>CRM</h1>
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
      <div className="row">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await reloadMeta();
              setContactVersion((n) => n + 1);
              setBoardVersion((n) => n + 1);
              setSelected(null);
            }, 'Dados recarregados.')
          }
        >
          Recarregar dados
        </button>
      </div>
      {notice && (
        <p className="status" role="status" aria-live="polite">
          {notice}
        </p>
      )}

      <section aria-labelledby="contacts-title">
        <h2 id="contacts-title">Contatos</h2>
        <div className="grid">
          <div className="panel">
            <label>
              Buscar por nome ou telefone
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <ul className="list">
              {contacts.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setSelected(clone(c))}>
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
              <details>
                <summary>Novo contato</summary>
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
            <h3>Ficha do contato</h3>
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
                                f.type === 'NUMBER' ? 'number' : f.type === 'DATE' ? 'date' : 'text'
                              }
                              value={value === undefined ? '' : String(value)}
                              onChange={(e) => setContactField(f, e.target.value)}
                            />
                          )}
                        </label>
                      );
                    })}
                </fieldset>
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

      <section aria-labelledby="board-title">
        <h2 id="board-title">Kanban</h2>
        <label>
          Funil
          <select
            value={pipelineId}
            onChange={(e) => {
              if (e.target.value === pipelineId) return;
              setBoard([]);
              setBoardCursor(null);
              setPipelineId(e.target.value);
            }}
          >
            {config?.pipelines
              .filter((p) => !p.archived || p.id === pipelineId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <div className="board">
          {boardStages.map((stage) => (
            <section className="column" key={stage.id} aria-label={'Etapa ' + stage.name}>
              <h3>{stage.name}</h3>
              {board.filter((o) => o.stageId === stage.id).map(renderCard)}
            </section>
          ))}
          {withoutStage.length ? (
            <section className="column" aria-label="Oportunidades sem etapa">
              <h3>Sem etapa ({withoutStage.length})</h3>
              {withoutStage.map(renderCard)}
            </section>
          ) : null}
        </div>
        {boardCursor && (
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const data = await request<BoardPage>(
                  `/api/crm/board?pipelineId=${encodeURIComponent(pipelineId)}&cursor=${encodeURIComponent(boardCursor)}`,
                );
                setBoard((old) => [
                  ...old,
                  ...data.items.filter((o) => !old.some((item) => item.id === o.id)),
                ]);
                setBoardCursor(data.nextCursor);
              }, 'Mais oportunidades carregadas.')
            }
          >
            Carregar mais oportunidades
          </button>
        )}
      </section>

      {canConfigure && config && (
        <section aria-labelledby="config-title">
          <h2 id="config-title">Configuração do proprietário</h2>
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
          <button type="button" disabled={busy || configLocked} onClick={saveConfiguration}>
            Salvar configuração
          </button>
          {configLocked && <p className="muted">Recarregue para continuar configurando.</p>}
        </section>
      )}
    </section>
  );
}
