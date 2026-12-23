import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { apiFetch } from './api.js';
import type { PlatformAlert, PlatformKapsoAccount } from './platform-types.js';
import { Badge, Button, Icon } from './ui/index.js';

/**
 * Página "Contas Kapso" da Administração: reserva com slots, tabela de contas,
 * cadastro (com o mapa de erros de código do servidor atual), desativar conta
 * livre (D6), liberar conta em uso (sem desfazer: desconecta na Kapso) e os
 * alertas da plataforma — timeline da reserva agrupada por mês e a lista
 * completa do servidor logo abaixo (D7). Só o miolo; o título e o subtítulo
 * vão ao esqueleto por `KAPSO_PAGE_META`.
 */
export const KAPSO_PAGE_META = {
  title: 'Contas Kapso',
  subtitle: 'Reserva de contas usadas para conectar o WhatsApp das empresas.',
} as const;

export const KAPSO_ACCOUNTS_PATH = '/api/platform/kapso-accounts';
export const KAPSO_ALERTS_PATH = '/api/platform/alerts';

type KapsoStatus = PlatformKapsoAccount['status'];

const statusLabels: Record<KapsoStatus, string> = {
  available: 'Disponível',
  in_use: 'Em uso',
  disabled: 'Desativada',
};

const statusBadgeTones: Record<KapsoStatus, 'success' | 'warning' | 'danger'> = {
  available: 'success',
  in_use: 'warning',
  disabled: 'danger',
};

/** Mensagens atuais do servidor por código de erro (as mesmas do legado). */
export const KAPSO_API_ERROR_MESSAGES: Record<string, string> = {
  invalid_kapso_account: 'Confira o nome da conta e a chave de API.',
  kapso_key_invalid: 'A Kapso não aceitou esta chave de API. Confira a chave e tente novamente.',
  kapso_project_has_number:
    'Este projeto Kapso já tem um número conectado. Use um projeto sem número conectado.',
  kapso_unavailable: 'A Kapso está indisponível agora. Tente novamente em instantes.',
  kapso_not_configured:
    'O cadastro de contas Kapso não está configurado neste ambiente. Avise o responsável técnico.',
  platform_admin_required: 'Seu acesso não permite administrar contas Kapso.',
  kapso_account_not_found: 'Conta não encontrada. Atualize a lista.',
  kapso_account_in_use:
    'Esta conta está em uso por uma empresa. Libere a conta antes de desativá-la.',
  kapso_account_not_in_use: 'Esta conta não está em uso. Atualize a lista.',
};

/** Mensagem em português para o código de erro do servidor, ou o texto de reserva. */
export function kapsoErrorMessage(code: string | null | undefined, fallback: string): string {
  return (code && KAPSO_API_ERROR_MESSAGES[code]) || fallback;
}

/** Lê o código de erro do corpo da resposta e o traduz; sem código, usa a reserva. */
export async function readKapsoError(
  response: { json: () => Promise<unknown> },
  fallback: string,
): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return kapsoErrorMessage(typeof body.error === 'string' ? body.error : null, fallback);
  } catch {
    return fallback;
  }
}

export type KapsoRequest = { url: string; init: RequestInit };

/** POST de cadastro: nome e chave aparados, como o servidor espera. */
export function buildCreateKapsoAccountRequest(label: string, apiKey: string): KapsoRequest {
  return {
    url: KAPSO_ACCOUNTS_PATH,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: label.trim(), apiKey: apiKey.trim() }),
    },
  };
}

/** POST de desativar conta livre da reserva. */
export function buildDisableKapsoAccountRequest(accountId: string): KapsoRequest {
  return { url: `${KAPSO_ACCOUNTS_PATH}/${accountId}/disable`, init: { method: 'POST' } };
}

/** POST de liberar conta em uso (desconecta o número na Kapso). */
export function buildReleaseKapsoAccountRequest(accountId: string): KapsoRequest {
  return { url: `${KAPSO_ACCOUNTS_PATH}/${accountId}/release`, init: { method: 'POST' } };
}

/** Validações do desenho no cadastro; o servidor continua sendo a autoridade. */
export function validateKapsoAccountInput(
  label: string,
  apiKey: string,
  accounts: readonly PlatformKapsoAccount[],
): string | null {
  const name = label.trim();
  if (!name) return 'Dê um nome para a conta.';
  if (accounts.some((account) => account.label.toLowerCase() === name.toLowerCase())) {
    return 'Já existe uma conta com esse nome.';
  }
  if (apiKey.trim().length < 8) return 'Cole a chave de API completa.';
  return null;
}

/** Data no formato do painel; valor que não é data vira aviso, nunca texto cru. */
export function formatKapsoDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Data não informada' : date.toLocaleDateString('pt-BR');
}

function formatPeriod(period: string): string {
  const [year, month] = period.split('-');
  return month ? `${month}/${year}` : period;
}

/** Contas livres da reserva; é o selo de "Contas Kapso" na navegação (R1 §1.1). */
export function countAvailableKapsoAccounts(accounts: readonly PlatformKapsoAccount[]): number {
  return accounts.filter((account) => account.status === 'available').length;
}

export type KapsoReserveTone = 'danger' | 'warning' | 'success';

export type KapsoReserveSummaryData = {
  available: number;
  inUse: number;
  total: number;
  tone: KapsoReserveTone;
  badge: string;
  message: string;
};

/** Faixa da reserva pelo número de livres: 0 perigo, 1 atenção, 2+ em dia. */
export function kapsoReserveSummary(
  accounts: readonly PlatformKapsoAccount[],
): KapsoReserveSummaryData {
  const available = countAvailableKapsoAccounts(accounts);
  const inUse = accounts.filter((account) => account.status === 'in_use').length;
  if (available === 0) {
    return {
      available,
      inUse,
      total: accounts.length,
      tone: 'danger',
      badge: 'Reserva vazia',
      message:
        'Novas empresas não conseguem conectar o WhatsApp. Adicione uma conta para liberar novos cadastros.',
    };
  }
  if (available === 1) {
    return {
      available,
      inUse,
      total: accounts.length,
      tone: 'warning',
      badge: 'Só 1 conta disponível',
      message:
        'A próxima empresa que conectar o WhatsApp usa a última conta. Cadastre mais antes que acabe.',
    };
  }
  return {
    available,
    inUse,
    total: accounts.length,
    tone: 'success',
    badge: 'Reserva em dia',
    message: `${available} contas prontas para as próximas empresas que conectarem o WhatsApp.`,
  };
}

/** Rótulos dos tipos de alerta, como no legado (inclui o limite de 1.600 mensagens). */
export const KAPSO_ALERT_KIND_LABELS: Record<string, string> = {
  account_message_limit: 'Conta com 1.600 mensagens',
  ai_budget_limit: 'IA parada por falta de crédito',
  ai_budget_warn80: 'Crédito da IA acabando',
  connection_attention: 'WhatsApp com atenção',
  connection_down: 'WhatsApp desconectado',
  reserve_low: 'Reserva com 1 conta',
  reserve_empty: 'Reserva vazia',
};

/** Título curto do alerta; tipo novo ainda não mapeado sai como "Alerta". */
export function kapsoAlertKindLabel(kind: string): string {
  return KAPSO_ALERT_KIND_LABELS[kind] ?? 'Alerta';
}

/** Empresa, número e conta como aparecem em "Contas Kapso". */
export function kapsoAlertOrigin(alert: PlatformAlert): string {
  const parts: string[] = [];
  if (alert.tenantName) parts.push(`Empresa: ${alert.tenantName}`);
  if (alert.phoneLast4) parts.push(`Número: final ${alert.phoneLast4}`);
  if (alert.kapsoAccountLabel) parts.push(`Conta: ${alert.kapsoAccountLabel}`);
  return parts.join(' · ');
}

export const RESERVE_ALERT_TEXT: Record<
  'reserve_low' | 'reserve_empty',
  { title: string; fallback: string; tone: 'warning' | 'danger' }
> = {
  reserve_low: {
    title: 'Reserva com 1 conta',
    fallback: 'A reserva tinha apenas 1 conta disponível.',
    tone: 'warning',
  },
  reserve_empty: {
    title: 'Reserva vazia',
    fallback: 'Novas empresas não conseguiam conectar o WhatsApp.',
    tone: 'danger',
  },
};

export type KapsoReserveAlertGroup = {
  period: string;
  label: string;
  items: PlatformAlert[];
};

/** Só os alertas da reserva, agrupados por mês do mais recente para o mais antigo. */
export function groupReserveAlertsByMonth(
  alerts: readonly PlatformAlert[],
): KapsoReserveAlertGroup[] {
  const groups = new Map<string, PlatformAlert[]>();
  for (const alert of alerts) {
    if (alert.kind !== 'reserve_low' && alert.kind !== 'reserve_empty') continue;
    const items = groups.get(alert.period) ?? [];
    items.push(alert);
    groups.set(alert.period, items);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([period, items]) => ({ period, label: formatPeriod(period), items }));
}

/** Texto da confirmação de liberar: volta à reserva e desconecta o WhatsApp da empresa. */
export function kapsoReleaseDescription(account: PlatformKapsoAccount): string {
  const company = account.tenantName ?? 'empresa vinculada';
  return `A conta deixa de estar ligada à ${company} e volta para a reserva, disponível para outra empresa. O número de WhatsApp da empresa será desconectado na Kapso.`;
}

type KapsoGlyphName = 'whatsapp' | 'lock' | 'eye' | 'refresh';

/** Traços que faltam no conjunto global, com o mesmo desenho do protótipo. */
const kapsoGlyphs: Record<KapsoGlyphName, ReactNode> = {
  whatsapp: (
    <>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
      <path d="M9 9.2c0 3.2 2.6 5.8 5.8 5.8l1-1.6-2-1-1 1a3.6 3.6 0 0 1-2.2-2.2l1-1-1-2Z" />
    </>
  ),
  lock: (
    <>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5-7-10-7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </>
  ),
};

/** Ícone decorativo da página; o texto ao lado dá o sentido. */
function KapsoGlyph({ name }: { name: KapsoGlyphName }) {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {kapsoGlyphs[name]}
    </svg>
  );
}

type KapsoModalTone = 'warning' | 'success';

/** Camada do desenho: fundo, painel central, Esc/fundo fecham, Tab fica dentro. */
function KapsoModal({
  title,
  subtitle,
  icon,
  tone,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  icon: ReactNode;
  tone?: KapsoModalTone;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const returnToRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnToRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>('[data-autofocus]');
    if (first) first.focus();
    // O autoFocus do React já pode ter levado o foco a um campo; não roubar de volta.
    else if (panel && !panel.contains(document.activeElement)) panel.focus();
    return () => {
      if (returnToRef.current?.isConnected) returnToRef.current.focus();
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !panelRef.current) return;
    const items = Array.from(
      panelRef.current.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ),
    ).filter((item) => item.getClientRects().length > 0);
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey
      ? current <= 0
        ? items[items.length - 1]
        : items[current - 1]
      : current < 0 || current === items.length - 1
        ? items[0]
        : items[current + 1];
    if (next && next !== document.activeElement) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <div className="platform-admin pa-layer">
      <div className="pa-layer-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        ref={panelRef}
        className="pa-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        {...(tone ? { 'data-tone': tone } : {})}
        onKeyDown={handleKeyDown}
      >
        <div className="pa-modal-glow" aria-hidden="true" />
        <div className="pa-modal-head">
          <span className="pa-modal-icon" {...(tone ? { 'data-tone': tone } : {})}>
            {icon}
          </span>
          <div className="pa-modal-titles">
            <h2 id={titleId}>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button
            type="button"
            className="pa-icon-button pa-modal-close"
            aria-label="Fechar"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export type CreateKapsoAccountOutcome =
  { ok: true; account: PlatformKapsoAccount } | { ok: false; error: string };

/** Modal "Adicionar conta Kapso": nome, chave com olho e o aviso de chave única. */
export function AddKapsoAccountModal({
  accounts,
  onClose,
  onCreate,
}: {
  accounts: readonly PlatformKapsoAccount[];
  onClose: () => void;
  onCreate: (label: string, apiKey: string) => Promise<CreateKapsoAccountOutcome>;
}) {
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{
    account: PlatformKapsoAccount;
    available: number;
  } | null>(null);
  const [baselineAvailable] = useState(() => countAvailableKapsoAccounts(accounts));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || created) return;
    const validation = validateKapsoAccountInput(label, apiKey, accounts);
    if (validation) {
      setError(validation);
      return;
    }
    setSubmitting(true);
    setError('');
    const outcome = await onCreate(label, apiKey);
    setSubmitting(false);
    // A chave digitada sai do campo em qualquer resposta: sucesso ou erro dela.
    setApiKey('');
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setApiKey('');
    setCreated({
      account: outcome.account,
      available: baselineAvailable + (outcome.account.status === 'available' ? 1 : 0),
    });
  }

  return (
    <KapsoModal
      title="Adicionar conta Kapso"
      subtitle="A conta entra na reserva e fica pronta para a próxima empresa."
      icon={<KapsoGlyph name="whatsapp" />}
      onClose={onClose}
    >
      {created ? (
        <>
          <div className="pa-modal-body">
            <div className="pa-success-step">
              <span className="pa-success-mark" aria-hidden="true">
                <svg className="pa-done-check" viewBox="0 0 48 48" aria-hidden="true">
                  <circle cx="24" cy="24" r="22" />
                  <path d="m14.5 24.5 6.5 6.5 12.5-13" />
                </svg>
              </span>
              <h3>Conta cadastrada</h3>
              <p>
                {`${created.account.label} entrou na reserva. Agora há ${created.available} ${
                  created.available === 1 ? 'conta disponível' : 'contas disponíveis'
                }.`}
              </p>
              <div className="pa-invite" data-align="center">
                <KapsoGlyph name="lock" />
                <code>•••• {created.account.apiKeyLast4}</code>
              </div>
            </div>
          </div>
          <div className="pa-modal-foot">
            <Button variant="primary" autoFocus onClick={onClose}>
              Fechar
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <div className="pa-modal-body">
            <label className="ui-field">
              <span className="ui-field-label">Nome da conta</span>
              <input
                className="ui-input"
                value={label}
                placeholder="Ex.: Pulso Reserva 2"
                autoComplete="off"
                autoFocus
                maxLength={120}
                aria-invalid={error ? true : undefined}
                onChange={(event) => setLabel(event.target.value)}
              />
              <span className="ui-field-hint">Só para vocês identificarem a conta aqui.</span>
            </label>
            <label className="ui-field">
              <span className="ui-field-label">Chave de API</span>
              <span style={{ position: 'relative', display: 'block' }}>
                <input
                  className="ui-input"
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={512}
                  style={{ paddingRight: 44, fontFamily: 'ui-monospace, monospace' }}
                  aria-invalid={error ? true : undefined}
                  onChange={(event) => setApiKey(event.target.value)}
                />
                <button
                  type="button"
                  className="pa-icon-button pa-input-eye"
                  aria-label={showKey ? 'Esconder a chave' : 'Mostrar a chave'}
                  onClick={() => setShowKey((current) => !current)}
                >
                  <KapsoGlyph name="eye" />
                </button>
              </span>
            </label>
            <div className="pa-chk" data-ok="0" data-tone="warning">
              <span className="pa-chk-status" aria-hidden="true">
                <KapsoGlyph name="lock" />
              </span>
              <span className="pa-chk-copy">
                <strong>A chave aparece só agora</strong>
                <span>
                  Ela é enviada uma única vez e nunca volta a ser exibida. Depois de cadastrar, só
                  os quatro últimos caracteres aparecem.
                </span>
              </span>
            </div>
            {error ? (
              <span className="ui-field-error" role="alert">
                {error}
              </span>
            ) : null}
          </div>
          <div className="pa-modal-foot">
            <Button variant="ghost" onClick={onClose} disabled={submitting}>
              Cancelar
            </Button>
            <Button variant="primary" type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting ? 'Cadastrando…' : 'Cadastrar conta'}
            </Button>
          </div>
        </form>
      )}
    </KapsoModal>
  );
}

/** Confirmação de liberar: sem desfazer, porque o número é desconectado na Kapso. */
export function ReleaseKapsoAccountModal({
  account,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  account: PlatformKapsoAccount;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <KapsoModal
      title={`Liberar ${account.label}?`}
      icon={<KapsoGlyph name="refresh" />}
      tone="warning"
      onClose={onClose}
    >
      <div className="pa-modal-body">
        <p className="pa-lead">{kapsoReleaseDescription(account)}</p>
        {error ? (
          <span className="ui-field-error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
      <div className="pa-modal-foot">
        <Button variant="ghost" autoFocus onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button variant="primary" onClick={onConfirm} disabled={busy} aria-busy={busy}>
          {busy ? 'Liberando…' : 'Liberar conta'}
        </Button>
      </div>
    </KapsoModal>
  );
}

/** Cartão da reserva: número de livres, faixa por tamanho e um slot por conta. */
export function KapsoReserveSummary({
  accounts,
  onAdd,
}: {
  accounts: readonly PlatformKapsoAccount[];
  onAdd: () => void;
}) {
  const summary = kapsoReserveSummary(accounts);
  return (
    <section className="pa-reserve" data-tone={summary.tone} aria-label="Resumo da reserva">
      <div className="pa-res-num">
        <strong>{summary.available}</strong>
        <span>{summary.available === 1 ? 'disponível' : 'disponíveis'}</span>
      </div>
      <div className="pa-res-copy">
        <Badge tone={summary.tone}>{summary.badge}</Badge>
        <p>{summary.message}</p>
        <div className="pa-slots" aria-label="Contas na reserva">
          {accounts.map((account) => {
            if (account.status === 'disabled') {
              return (
                <span
                  key={account.id}
                  className="pa-slot pa-slot-disabled"
                  title={`${account.label} · desativada`}
                >
                  <Icon name="close" />
                </span>
              );
            }
            const inUse = account.status === 'in_use';
            return (
              <span
                key={account.id}
                className={inUse ? 'pa-slot pa-slot-used' : 'pa-slot'}
                title={
                  inUse
                    ? `${account.label} · em uso por ${account.tenantName ?? 'empresa vinculada'}`
                    : `${account.label} · disponível`
                }
              >
                {inUse ? <KapsoGlyph name="whatsapp" /> : <Icon name="check" />}
              </span>
            );
          })}
          <button
            type="button"
            className="pa-slot pa-slot-add"
            aria-label="Adicionar conta Kapso"
            onClick={onAdd}
          >
            <Icon name="plus" />
          </button>
        </div>
        <small>
          {`${summary.inUse} em uso · ${summary.available} livre${summary.available === 1 ? '' : 's'} · ${summary.total} no total`}
        </small>
      </div>
    </section>
  );
}

/** Tabela de contas: chave mascarada, empresa, data e a ação de cada estado. */
export function KapsoAccountsTable({
  accounts,
  busyAccountId,
  onRelease,
  onDisable,
}: {
  accounts: readonly PlatformKapsoAccount[];
  busyAccountId: string | null;
  onRelease: (account: PlatformKapsoAccount) => void;
  onDisable: (account: PlatformKapsoAccount) => void;
}) {
  return (
    <div className="pa-table" role="table" aria-label="Contas Kapso">
      <div className="pa-thead pa-kgrid" role="row">
        <span>Conta</span>
        <span>Chave de API</span>
        <span>Empresa</span>
        <span>Cadastrada em</span>
        <span />
      </div>
      {accounts.length === 0 ? (
        <div className="pa-empty-row">
          <strong>Nenhuma conta cadastrada</strong>
          <span>Adicione a primeira conta para as empresas conectarem o WhatsApp.</span>
        </div>
      ) : (
        accounts.map((account, index) => {
          const busy = busyAccountId === account.id;
          return (
            <div
              key={account.id}
              className="pa-trow pa-kgrid"
              role="row"
              style={{ cursor: 'default', animationDelay: `${index * 50}ms` }}
            >
              <div className="pa-co">
                <span
                  className={`pa-kicon${account.status === 'available' ? ' pa-kicon-free' : ''}`}
                  style={account.status === 'disabled' ? { opacity: 0.55 } : undefined}
                  aria-hidden="true"
                >
                  <KapsoGlyph name="whatsapp" />
                </span>
                <div className="pa-co-copy">
                  <span className="pa-co-name">
                    {account.label}
                    <Badge tone={statusBadgeTones[account.status]}>
                      {statusLabels[account.status]}
                    </Badge>
                  </span>
                </div>
              </div>
              <div className="pa-cell">
                <span className="pa-keymask">
                  <KapsoGlyph name="lock" />
                  •••• {account.apiKeyLast4}
                </span>
              </div>
              <div className={`pa-cell${account.status === 'in_use' ? '' : ' pa-cell-muted'}`}>
                {account.status === 'in_use'
                  ? (account.tenantName ?? 'Empresa vinculada')
                  : account.status === 'available'
                    ? 'Livre para a próxima empresa'
                    : 'Sem empresa'}
              </div>
              <div className="pa-cell">{formatKapsoDate(account.createdAt)}</div>
              <div className="pa-row-acts">
                {account.status === 'in_use' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Liberar conta ${account.label}`}
                    onClick={() => onRelease(account)}
                  >
                    <KapsoGlyph name="refresh" />
                    {busy ? 'Liberando…' : 'Liberar conta'}
                  </Button>
                ) : null}
                {account.status === 'available' ? (
                  <Button
                    variant="danger-ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Desativar conta ${account.label}`}
                    onClick={() => onDisable(account)}
                  >
                    {busy ? 'Desativando…' : 'Desativar conta'}
                  </Button>
                ) : null}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

/** Timeline dos alertas da reserva (reserve_low/reserve_empty), por mês. */
export function KapsoAlertsTimeline({ alerts }: { alerts: PlatformAlert[] | null }) {
  const groups = alerts ? groupReserveAlertsByMonth(alerts) : [];
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <section
      className="pa-radar"
      style={{ marginTop: 22 }}
      aria-labelledby="kapso-alerts-history-title"
    >
      <div className="pa-radar-head">
        <h2 id="kapso-alerts-history-title">Histórico de alertas</h2>
        <p>
          {alerts === null ? 'Carregando…' : `${count} alerta${count === 1 ? '' : 's'} da reserva`}
        </p>
      </div>
      {alerts === null ? (
        <div className="pa-timeline" aria-busy="true">
          <span className="pa-sr-only">Carregando alertas…</span>
          <div className="pa-skeleton-stack">
            <span className="pa-skeleton" style={{ height: 36 }} />
            <span className="pa-skeleton" style={{ height: 36 }} />
          </div>
        </div>
      ) : groups.length === 0 ? (
        <p className="pa-section-meta" style={{ margin: 0, padding: '14px 18px 16px' }}>
          Nenhum alerta da reserva.
        </p>
      ) : (
        <div className="pa-timeline">
          {groups.map((group) => (
            <div className="pa-tl-month" key={group.period}>
              <span className="pa-tl-m">{group.label}</span>
              <div className="pa-tl-items">
                {group.items.map((alert) => {
                  const text =
                    RESERVE_ALERT_TEXT[
                      alert.kind === 'reserve_empty' ? 'reserve_empty' : 'reserve_low'
                    ];
                  return (
                    <div className="pa-tl-item" data-tone={text.tone} key={alert.id}>
                      <i aria-hidden="true" />
                      <div className="pa-tl-item-copy">
                        <strong>{text.title}</strong>
                        <span>{alert.message?.trim() ? alert.message : text.fallback}</span>
                      </div>
                      <time dateTime={alert.createdAt}>{formatKapsoDate(alert.createdAt)}</time>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

type KapsoAlertTone = 'danger' | 'warning';

function kapsoAlertTone(kind: string): KapsoAlertTone {
  return kind === 'reserve_empty' || kind === 'connection_down' || kind === 'ai_budget_limit'
    ? 'danger'
    : 'warning';
}

/** Lista completa de alertas do servidor, com motivo e origem de cada um (D7). */
export function KapsoAlertsList({
  alerts,
  failed,
}: {
  alerts: PlatformAlert[] | null;
  failed: boolean;
}) {
  return (
    <section className="pa-radar" style={{ marginTop: 22 }} aria-labelledby="kapso-alerts-title">
      <div className="pa-radar-head">
        <h2 id="kapso-alerts-title">Alertas</h2>
        {alerts && !failed ? (
          <p>{`${alerts.length} ${alerts.length === 1 ? 'alerta aberto' : 'alertas abertos'}`}</p>
        ) : null}
      </div>
      {failed ? (
        <p className="ui-field-error" role="alert" style={{ margin: 0, padding: '14px 18px' }}>
          Não foi possível carregar os alertas. Tente novamente.
        </p>
      ) : alerts === null ? (
        <div style={{ padding: '6px 18px 18px' }} aria-busy="true">
          <span className="pa-sr-only">Carregando alertas…</span>
          <div className="pa-skeleton-stack">
            <span className="pa-skeleton" style={{ height: 44 }} />
            <span className="pa-skeleton" style={{ height: 44 }} />
          </div>
        </div>
      ) : alerts.length === 0 ? (
        <p className="pa-section-meta" style={{ margin: 0, padding: '14px 18px 18px' }}>
          Nenhum alerta aberto.
        </p>
      ) : (
        <div className="pa-issues">
          {alerts.map((alert) => {
            const origin = kapsoAlertOrigin(alert);
            return (
              <div className="pa-issue" data-tone={kapsoAlertTone(alert.kind)} key={alert.id}>
                <span className="pa-issue-icon" aria-hidden="true">
                  {alert.kind === 'connection_down' || alert.kind === 'connection_attention' ? (
                    <KapsoGlyph name="whatsapp" />
                  ) : (
                    <Icon name="alert" />
                  )}
                </span>
                <div className="pa-issue-copy">
                  <strong>{kapsoAlertKindLabel(alert.kind)}</strong>
                  <span>{alert.message}</span>
                  {alert.reason ? (
                    <span data-testid="platform-alert-reason">
                      {alert.reason.title}
                      {alert.reason.step ? ` · ${alert.reason.step}` : ''}
                    </span>
                  ) : null}
                  {origin ? <span data-testid="platform-alert-origin">{origin}</span> : null}
                  <span>
                    {`Mês ${formatPeriod(alert.period)} · Criado em ${formatKapsoDate(alert.createdAt)}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * Página Contas Kapso: carrega contas e alertas das rotas atuais da plataforma
 * e avisa o esqueleto de quantas contas estão livres para a reserva.
 */
export function KapsoPage({ onBadgeChange }: { onBadgeChange?: (count: number) => void }) {
  const [accounts, setAccounts] = useState<PlatformKapsoAccount[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [alerts, setAlerts] = useState<PlatformAlert[] | null>(null);
  const [alertsFailed, setAlertsFailed] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [releaseTarget, setReleaseTarget] = useState<PlatformKapsoAccount | null>(null);
  const [releasing, setReleasing] = useState(false);
  const [releaseError, setReleaseError] = useState('');
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const badgeCallbackRef = useRef(onBadgeChange);
  badgeCallbackRef.current = onBadgeChange;

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (accountsLoaded && !loadError) {
      badgeCallbackRef.current?.(countAvailableKapsoAccounts(accounts));
    }
  }, [accounts, accountsLoaded, loadError]);

  async function refreshAccounts() {
    try {
      const response = await apiFetch(KAPSO_ACCOUNTS_PATH);
      if (!response.ok) {
        setLoadError(
          await readKapsoError(
            response,
            'Não foi possível carregar as contas Kapso. Tente novamente.',
          ),
        );
        return;
      }
      setAccounts((await response.json()) as PlatformKapsoAccount[]);
      setLoadError('');
      setAccountsLoaded(true);
    } catch {
      setLoadError('Não foi possível carregar as contas Kapso. Verifique sua conexão.');
    }
  }

  async function refreshAlerts() {
    try {
      const response = await apiFetch(KAPSO_ALERTS_PATH);
      if (!response.ok) throw new Error('platform_alerts_failed');
      const body = (await response.json()) as { alerts: PlatformAlert[] };
      setAlerts(body.alerts);
      setAlertsFailed(false);
    } catch {
      setAlertsFailed(true);
    }
  }

  useEffect(() => {
    void refreshAccounts();
    void refreshAlerts();
    // Só na montagem: recargas passam pelas ações e pelo botão de tentar de novo.
  }, []);

  function showToast(text: string) {
    setToast({ id: Date.now(), text });
  }

  async function createAccount(label: string, apiKey: string): Promise<CreateKapsoAccountOutcome> {
    const request = buildCreateKapsoAccountRequest(label, apiKey);
    try {
      const response = await apiFetch(request.url, request.init);
      if (!response.ok) {
        return {
          ok: false,
          error: await readKapsoError(
            response,
            'Não foi possível cadastrar a conta. Tente novamente.',
          ),
        };
      }
      const account = (await response.json()) as PlatformKapsoAccount;
      await refreshAccounts();
      await refreshAlerts();
      return { ok: true, account };
    } catch {
      return {
        ok: false,
        error: 'Não foi possível cadastrar a conta. Verifique sua conexão e tente novamente.',
      };
    }
  }

  async function disableAccount(account: PlatformKapsoAccount) {
    const request = buildDisableKapsoAccountRequest(account.id);
    setBusyAccountId(account.id);
    setActionError('');
    try {
      const response = await apiFetch(request.url, request.init);
      if (!response.ok) {
        setActionError(await readKapsoError(response, 'Não foi possível desativar a conta.'));
        return;
      }
      showToast(`Conta "${account.label}" desativada.`);
      await refreshAccounts();
      await refreshAlerts();
    } catch {
      setActionError('Não foi possível desativar a conta. Verifique sua conexão.');
    } finally {
      setBusyAccountId(null);
    }
  }

  async function confirmRelease() {
    if (!releaseTarget) return;
    const account = releaseTarget;
    const request = buildReleaseKapsoAccountRequest(account.id);
    setReleasing(true);
    setReleaseError('');
    try {
      const response = await apiFetch(request.url, request.init);
      if (!response.ok) {
        setReleaseError(await readKapsoError(response, 'Não foi possível liberar a conta.'));
        return;
      }
      setReleaseTarget(null);
      showToast(`Conta "${account.label}" liberada e disponível na reserva.`);
      await refreshAccounts();
      await refreshAlerts();
    } catch {
      setReleaseError('Não foi possível liberar a conta. Verifique sua conexão.');
    } finally {
      setReleasing(false);
    }
  }

  function retryAccounts() {
    setAccountsLoaded(false);
    setLoadError('');
    void refreshAccounts();
  }

  const loadingAccounts = !accountsLoaded && !loadError;

  return (
    <div className="pa-page" data-enter>
      <div className="pa-page-head pa-head-pull">
        <div className="pa-page-actions" style={{ marginLeft: 'auto' }}>
          <Button
            variant="primary"
            disabled={loadingAccounts || !!loadError}
            onClick={() => setAddOpen(true)}
          >
            <Icon name="plus" />
            Adicionar conta
          </Button>
        </div>
      </div>

      {actionError ? (
        <p className="ui-field-error" role="alert" style={{ margin: '0 0 16px' }}>
          {actionError}
        </p>
      ) : null}

      {loadingAccounts ? (
        <div aria-busy="true">
          <span className="pa-sr-only">Carregando contas Kapso…</span>
          <div className="pa-surface" style={{ marginBottom: 20, padding: 24 }}>
            <div className="pa-skeleton-stack">
              <span className="pa-skeleton" style={{ height: 120 }} />
            </div>
          </div>
          <div className="pa-table" style={{ padding: 18 }}>
            <div className="pa-skeleton-stack">
              <span className="pa-skeleton" style={{ height: 52 }} />
              <span className="pa-skeleton" style={{ height: 52 }} />
              <span className="pa-skeleton" style={{ height: 52 }} />
            </div>
          </div>
        </div>
      ) : loadError ? (
        <div className="pa-state-card" data-tone="error" role="alert">
          <span className="pa-state-icon" aria-hidden="true">
            <Icon name="alert" />
          </span>
          <h2 className="pa-state-title">Não foi possível carregar as contas Kapso</h2>
          <p className="pa-state-description">{loadError}</p>
          <div className="pa-state-actions">
            <Button variant="primary" onClick={retryAccounts}>
              Tentar de novo
            </Button>
          </div>
        </div>
      ) : (
        <>
          <KapsoReserveSummary accounts={accounts} onAdd={() => setAddOpen(true)} />
          <KapsoAccountsTable
            accounts={accounts}
            busyAccountId={busyAccountId}
            onRelease={setReleaseTarget}
            onDisable={(account) => void disableAccount(account)}
          />
        </>
      )}

      <KapsoAlertsTimeline alerts={alerts} />
      <KapsoAlertsList alerts={alerts} failed={alertsFailed} />

      {addOpen ? (
        <AddKapsoAccountModal
          accounts={accounts}
          onClose={() => setAddOpen(false)}
          onCreate={createAccount}
        />
      ) : null}
      {releaseTarget ? (
        <ReleaseKapsoAccountModal
          account={releaseTarget}
          busy={releasing}
          error={releaseError}
          onClose={() => {
            if (releasing) return;
            setReleaseTarget(null);
            setReleaseError('');
          }}
          onConfirm={() => void confirmRelease()}
        />
      ) : null}
      {toast ? (
        <div className="pa-toast-region" aria-live="polite">
          <div className="pa-toast" data-tone="success" key={toast.id} role="status">
            {toast.text}
          </div>
        </div>
      ) : null}
    </div>
  );
}
