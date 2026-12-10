import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  activity,
  controlStateText,
  errorText,
  money,
  request,
  temperatureText,
  type BoardCard,
  type Config,
  type Contact,
  type ContactPage,
  type Field,
} from './crm-api.js';
import type { StageTone } from './ui/badge.js';
import { Badge, Button, Icon, Popup, Skeleton, SkeletonText } from './ui/index.js';
import { useAiGate } from './subscription-panel.js';
import './crm-contact.css';

/**
 * Nome da Etapa → token de cor `[data-stage]` (ui.css). A cor acompanha o nome
 * escrito, nunca substitui.
 */
const STAGE_TONES: Record<string, StageTone> = {
  Novo: 'novo',
  'Em atendimento': 'atendimento',
  'Aguardando orçamento': 'aguard-orcamento',
  'Orçamento enviado': 'orcamento-enviado',
  'Aguardando pagamento': 'aguard-pagamento',
  'Comprovante enviado': 'comprovante',
  Comprou: 'comprou',
  'Sem interesse': 'sem-interesse',
};

const stageTone = (stage: string): StageTone => STAGE_TONES[stage] ?? 'atendimento';

/** Iniciais do contato para o selo do design; nomes sem letra caem no telefone. */
function initials(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toLocaleUpperCase('pt-BR');
  return letters || name.slice(0, 2).toLocaleUpperCase('pt-BR');
}

/** Etiquetas e campos personalizados de um contato, iguais na lista e no card. */
export function ContactFields({
  contact,
  config,
  disabled,
  onChange,
}: {
  contact: Contact;
  config: Config | null;
  disabled: boolean;
  onChange: (next: Contact) => void;
}) {
  function setField(field: Field, raw: string) {
    const fields = { ...contact.fields };
    if (raw === '') delete fields[field.id];
    else
      fields[field.id] =
        field.type === 'NUMBER' ? Number(raw) : field.type === 'BOOLEAN' ? raw === 'true' : raw;
    onChange({ ...contact, fields });
  }
  const tags = (config?.tags ?? []).filter((t) => !t.archived || contact.tags.includes(t.id));
  const fields = (config?.fields ?? []).filter((f) => !f.archived || f.id in contact.fields);
  return (
    <>
      {tags.length > 0 && (
        <fieldset disabled={disabled}>
          <legend>Etiquetas</legend>
          {tags.map((t) => (
            <label key={t.id}>
              <input
                type="checkbox"
                checked={contact.tags.includes(t.id)}
                disabled={t.archived && !contact.tags.includes(t.id)}
                onChange={(e) =>
                  onChange({
                    ...contact,
                    tags: e.target.checked
                      ? [...new Set([...contact.tags, t.id])]
                      : contact.tags.filter((id) => id !== t.id),
                  })
                }
              />
              {t.name}
              {t.archived ? ' (arquivada)' : ''}
            </label>
          ))}
        </fieldset>
      )}
      {fields.length > 0 && (
        <fieldset disabled={disabled}>
          <legend>Campos personalizados</legend>
          {fields.map((f) => {
            const value = contact.fields[f.id];
            return (
              <label key={f.id}>
                {f.name}
                {f.type === 'BOOLEAN' ? (
                  <select
                    disabled={f.archived}
                    value={value === undefined ? '' : String(value)}
                    onChange={(e) => setField(f, e.target.value)}
                  >
                    <option value="">Não informado</option>
                    <option value="true">Sim</option>
                    <option value="false">Não</option>
                  </select>
                ) : (
                  <input
                    disabled={f.archived}
                    type={f.type === 'NUMBER' ? 'number' : f.type === 'DATE' ? 'date' : 'text'}
                    value={value === undefined ? '' : String(value)}
                    onChange={(e) => setField(f, e.target.value)}
                  />
                )}
              </label>
            );
          })}
        </fieldset>
      )}
    </>
  );
}

/** A busca por telefone devolve páginas de 50; o card só tem o id do contato. */
async function findContact(contactId: string, phone: string): Promise<Contact | null> {
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const data: ContactPage = await request<ContactPage>(
      `/api/crm/contacts?q=${encodeURIComponent(phone)}` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
    );
    const found = data.items.find((item) => item.id === contactId);
    if (found) return { ...found, tags: [...found.tags], fields: { ...found.fields } };
    if (!data.nextCursor) return null;
    cursor = data.nextCursor;
  }
  return null;
}

/** Bloco do pop-up: faixa plana com divisória, sem cartão dentro de cartão. */
function ContactBlock({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: 'person' | 'briefcase' | 'sparkles' | 'tag';
  children: ReactNode;
}) {
  return (
    <section className="crm-contact-block" aria-label={title}>
      <h3 className="crm-contact-block-title">
        {icon ? <Icon name={icon} /> : null}
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Card do cliente no funil: dados do atendimento e edição do contato. */
export function CrmContactPopup({
  card,
  config,
  canEdit,
  onClose,
  onSaved,
  onOpenConversation,
}: {
  card: BoardCard;
  config: Config | null;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  onOpenConversation: (id: string) => void;
}) {
  const [contact, setContact] = useState<Contact | null>(null);
  const [loadFailed, setLoadFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const gate = useAiGate();
  const { contactId, phone } = card;
  useEffect(() => {
    let active = true;
    setLoadFailed('');
    setContact(null);
    findContact(contactId, phone)
      .then((found) => {
        if (!active) return;
        if (found) setContact(found);
        else setLoadFailed('Este contato não foi encontrado. Atualize o funil e tente de novo.');
      })
      .catch(() => {
        if (active) setLoadFailed('Não foi possível carregar o contato.');
      });
    return () => {
      active = false;
    };
  }, [contactId, phone, attempt]);

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!contact || !canEdit || saving) return;
    if (!contact.name.trim()) {
      setError('Informe o nome do contato.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await request<{ revision: number }>(`/api/crm/contacts/${encodeURIComponent(contact.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          revision: contact.revision,
          name: contact.name.trim(),
          tags: contact.tags,
          fields: contact.fields,
        }),
      });
      onSaved(`Contato "${contact.name.trim()}" salvo.`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const name = contact?.name || card.name || card.phone;
  const temperature = temperatureText(card.temperature);
  const hasExtras = Boolean(config?.tags.length || config?.fields.length);
  return (
    <Popup
      title={name}
      icon="person"
      description="Dados do cliente e do atendimento."
      size="wide"
      className="crm-contact-popup"
      onClose={onClose}
      footer={
        <>
          {canEdit && contact ? (
            <Button variant="primary" disabled={saving} onClick={() => void save()}>
              <Icon name="check" />
              {saving ? 'Salvando...' : 'Salvar contato'}
            </Button>
          ) : null}
          {card.conversationId ? (
            <Button variant="soft" onClick={() => onOpenConversation(card.conversationId!)}>
              <Icon name="chat" />
              Abrir conversa
            </Button>
          ) : null}
        </>
      }
    >
      <form
        id="crm-contact-form"
        className="crm-contact-form"
        noValidate
        onSubmit={(event) => void save(event)}
      >
        <div className="crm-contact-identity">
          <span className="crm-contact-avatar" aria-hidden="true">
            {initials(name)}
          </span>
          <div className="crm-contact-id">
            <strong>{name}</strong>
            <span>{card.phone}</span>
          </div>
        </div>
        <dl className="crm-contact-facts">
          <div>
            <dt>Etapa</dt>
            <dd>
              <Badge stage={stageTone(card.stage)}>{card.stage}</Badge>
            </dd>
          </div>
          <div>
            <dt>Atendimento</dt>
            <dd>
              <span className="crm-contact-chip" data-tone="quiet">
                {controlStateText(card.controlState, gate)}
              </span>
            </dd>
          </div>
          {temperature ? (
            <div>
              <dt>Temperatura</dt>
              <dd>
                <span className="crm-contact-chip" data-temp={card.temperature?.toLowerCase()}>
                  {temperature}
                </span>
              </dd>
            </div>
          ) : null}
          <div>
            <dt>Telefone</dt>
            <dd>{card.phone}</dd>
          </div>
          <div>
            <dt>Última atividade</dt>
            <dd>{activity(card.lastActivityAt)}</dd>
          </div>
          {card.lastQuoteCents !== null ? (
            <div>
              <dt>Último valor</dt>
              <dd className="crm-contact-cents">{money(card.lastQuoteCents)}</dd>
            </div>
          ) : null}
          {card.pending ? (
            <div>
              <dt>Pendência</dt>
              <dd>Aberta: a IA espera você no atendimento.</dd>
            </div>
          ) : null}
        </dl>
        {contact ? (
          <label className="crm-contact-field">
            Nome do contato
            <input
              required
              maxLength={120}
              value={contact.name}
              disabled={!canEdit || saving}
              onChange={(e) => setContact({ ...contact, name: e.target.value })}
            />
          </label>
        ) : null}
        <ContactBlock title="Resumo" icon="briefcase">
          <p className="crm-contact-summary">
            {card.ownerSummary?.trim() || 'Sem resumo comercial suficiente.'}
          </p>
        </ContactBlock>
        <ContactBlock title="Próximo passo" icon="sparkles">
          <p className="crm-contact-next">{card.nextBestAction || 'Acompanhar atendimento.'}</p>
        </ContactBlock>
        <details className="crm-contact-reason">
          <summary>Por que esta classificação</summary>
          <p>{card.classificationReason || 'Sem classificação ainda.'}</p>
        </details>
        {hasExtras ? (
          <ContactBlock title="Etiquetas e campos" icon="tag">
            {contact ? (
              <ContactFields
                contact={contact}
                config={config}
                disabled={!canEdit || saving}
                onChange={setContact}
              />
            ) : null}
          </ContactBlock>
        ) : null}
        {!contact && !loadFailed ? (
          <div role="status" aria-label="Carregando contato">
            <Skeleton width="60%" height="14px" />
            <SkeletonText lines={2} lineHeight="12px" />
          </div>
        ) : null}
        {loadFailed ? (
          <div className="crm-alert crm-alert-row" role="alert">
            <span>{loadFailed}</span>
            <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </Button>
          </div>
        ) : null}
        {error ? (
          <p className="crm-alert" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Popup>
  );
}

type CrmMeta = { configuration: Config; canEdit: boolean };
type CrmBoardPage = { columns: Array<{ items: BoardCard[] }> };

/**
 * Abre o card do contato a partir da Conversa (#A12). A Conversa só conhece o
 * telefone do WhatsApp, então o card vem do quadro do CRM e é o mesmo card do
 * funil: mesmas ações, mesmo card para editar.
 */
export function CrmContactByPhone({
  phone,
  onClose,
  onOpenConversation,
}: {
  phone: string;
  onClose: () => void;
  onOpenConversation: (id: string) => void;
}) {
  const [card, setCard] = useState<BoardCard | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const digits = phone.replace(/\D/g, '');

  useEffect(() => {
    let active = true;
    setFailed('');
    setCard(null);
    async function load() {
      try {
        // A busca do quadro ignora telefone, então o contato é localizado pelo
        // cadastro e o nome estreita o quadro até o card certo.
        const [meta, contacts] = await Promise.all([
          request<CrmMeta>('/api/crm'),
          request<ContactPage>(`/api/crm/contacts?q=${encodeURIComponent(digits || phone)}`),
        ]);
        if (!active) return;
        setConfig(meta.configuration);
        setCanEdit(Boolean(meta.canEdit));
        const contact = contacts.items.find((item) => item.phone.replace(/\D/g, '') === digits);
        if (!contact) {
          setFailed('Este contato não está no CRM. Atualize o funil e tente de novo.');
          return;
        }
        const board = await request<CrmBoardPage>(
          `/api/crm/board?q=${encodeURIComponent(contact.name)}`,
        );
        if (!active) return;
        const found =
          board.columns
            .flatMap((column) => column.items)
            .find((item) => item.contactId === contact.id) ?? null;
        if (found) setCard(found);
        else setFailed('Este contato não está no CRM. Atualize o funil e tente de novo.');
      } catch {
        if (active) setFailed('Não foi possível abrir o contato no CRM.');
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [digits, phone, attempt]);

  if (card)
    return (
      <CrmContactPopup
        card={card}
        config={config}
        canEdit={canEdit}
        onClose={onClose}
        onSaved={() => setAttempt((n) => n + 1)}
        onOpenConversation={onOpenConversation}
      />
    );

  return (
    <Popup
      title="Contato no CRM"
      icon="person"
      description="Dados do cliente e do atendimento."
      className="crm-contact-popup"
      onClose={onClose}
      footer={
        failed ? (
          <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Tentar de novo
          </Button>
        ) : undefined
      }
    >
      {failed ? (
        <div className="crm-alert crm-alert-row" role="alert">
          <span>{failed}</span>
        </div>
      ) : (
        <div role="status" aria-label="Carregando contato">
          <Skeleton width="60%" height="14px" />
          <SkeletonText lines={2} lineHeight="12px" />
        </div>
      )}
    </Popup>
  );
}
