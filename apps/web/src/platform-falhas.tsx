import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
} from 'react';
import { apiFetch, readApiError } from './api.js';
import type {
  PlatformConnectionFailure,
  PlatformOwnerNoticeSent,
  PlatformTenant,
  PlatformWhatsAppState,
} from './platform-types.js';
import { Button, Field } from './ui/index.js';
import { cycleFocus, focusableItems } from './ui/popup.js';

export type { PlatformConnectionFailure } from './platform-types.js';

/**
 * Página "Conexões com falha" (desenho novo, híbrida — decisão D1 do
 * R1-map): no topo, as empresas cujo WhatsApp precisa de verificação
 * (`whatsappState` attention|disconnected de GET /api/platform/tenants),
 * com Verificar pela rota real de checagem e Avisar proprietário pelo
 * modal que envia o e-mail pela Pulso (POST .../owner-notice); embaixo, os
 * registros reais de falha de conexão que a página legada mostrava, com os
 * mesmos textos e a mesma API, para o diagnóstico não se perder. O selo da
 * navegação soma as empresas a verificar com os registros abertos.
 */
export const FALHAS_PAGE_META = {
  title: 'Conexões com falha',
  subtitle:
    'Números cadastrados que precisam de verificação. Enquanto não conectam, a IA dessas empresas não responde.',
} as const;

/* ------------------------------------------------------------------ */
/* Registros reais de falha de conexão (portado da página legada)      */
/* ------------------------------------------------------------------ */

const reasonLabels: Record<string, string> = {
  portfolio_limit: 'Limite de portfólios na Meta',
  number_registered: 'Número ligado a outra API ou provedor',
  restricted_account: 'Conta ou portfólio restrito',
};

export const connectionFailureUnknownReason = 'Não informado';

/** Motivo em uma linha; o servidor decide, o painel só traduz. */
export function connectionFailureReasonLabel(reason: string | null): string {
  return (reason && reasonLabels[reason]) || connectionFailureUnknownReason;
}

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** `20/11/2026 18:42`, no fuso de quem está vendo a administração. */
export function formatConnectionFailureDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Data não informada';
  return dateTimeFormatter.format(date).replace(',', '');
}

/** Parâmetros como linhas `chave: valor`, em ordem estável e só texto. */
export function connectionFailureParamLines(params: Record<string, string>): string[] {
  return Object.keys(params)
    .sort()
    .map((key) => `${key}: ${params[key]}`);
}

/** Ícones de traço do desenho, no mesmo conjunto do esqueleto. */
function FalhasIcon({ name }: { name: 'whatsapp' | 'refresh' | 'check' | 'alert' | 'send' | 'x' }) {
  const paths = {
    whatsapp: (
      <>
        <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
        <path d="M9 9.2c0 3.2 2.6 5.8 5.8 5.8l1-1.6-2-1-1 1a3.6 3.6 0 0 1-2.2-2.2l1-1-1-2Z" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 11a8 8 0 1 0-2.3 5.7" />
        <path d="M20 4v7h-7" />
      </>
    ),
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    alert: (
      <>
        <path d="M12 3 2 21h20Z" />
        <path d="M12 10v5M12 18h.01" />
      </>
    ),
    send: (
      <>
        <path d="M22 2 11 13" />
        <path d="M22 2l-7 20-4-9-9-4 20-7Z" />
      </>
    ),
    x: <path d="M18 6 6 18M6 6l12 12" />,
  } as const;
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
      {paths[name]}
    </svg>
  );
}

export function ConnectionFailureList({ failures }: { failures: PlatformConnectionFailure[] }) {
  if (failures.length === 0) {
    return (
      <div className="pa-radar">
        <div className="pa-empty-row">
          <span>Nenhuma falha de conexão registrada.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="pa-radar">
      <div className="pa-issues">
        {failures.map((failure) => {
          const known = failure.reason !== null && failure.reason in reasonLabels;
          const lines = connectionFailureParamLines(failure.params);
          return (
            <div className="pa-issue" data-tone={known ? 'danger' : undefined} key={failure.id}>
              <span className="pa-issue-icon" aria-hidden="true">
                <FalhasIcon name="whatsapp" />
              </span>
              <div className="pa-issue-copy">
                <strong>{failure.companyName}</strong>
                <span>
                  <time dateTime={failure.createdAt}>
                    {formatConnectionFailureDate(failure.createdAt)}
                  </time>
                  {' · '}
                  <span className="ui-badge" data-tone={known ? 'danger' : undefined}>
                    {connectionFailureReasonLabel(failure.reason)}
                  </span>
                </span>
                <details>
                  <summary>Ver parâmetros</summary>
                  {lines.length === 0 ? (
                    <p>Nenhum parâmetro recebido.</p>
                  ) : (
                    <ul className="pa-failure-params">
                      {lines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )}
                </details>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Empresas a verificar                                                */
/* ------------------------------------------------------------------ */

/** Resposta de POST /api/platform/tenants/:tenantId/whatsapp/check. */
export type PlatformWhatsAppCheckResult = {
  whatsappState: PlatformWhatsAppState;
  whatsappConnected: boolean;
  checkedAt: string | null;
};

/** Empresas cujo WhatsApp precisa de verificação, no padrão do desenho. */
export function tenantsNeedingCheck(tenants: readonly PlatformTenant[]): PlatformTenant[] {
  return tenants.filter(
    (tenant) => tenant.whatsappState === 'attention' || tenant.whatsappState === 'disconnected',
  );
}

/** Selo da página: empresas a verificar + registros de falha abertos. */
export function badgeCountForFalhas(checkCount: number, failureCount: number): number {
  return checkCount + failureCount;
}

/**
 * Montagem da chamada de verificação. O servidor sonda o canal na hora,
 * respeitando o cache da sonda (3 minutos), e devolve o estado atualizado.
 */
export function buildWhatsAppCheckRequest(tenantId: string): {
  path: string;
  init: RequestInit;
} {
  return {
    path: `/api/platform/tenants/${tenantId}/whatsapp/check`,
    init: { method: 'POST' },
  };
}

/** Aplica o resultado da verificação à linha da empresa. */
export function mapWhatsAppCheckResult(
  tenant: PlatformTenant,
  result: PlatformWhatsAppCheckResult,
): PlatformTenant {
  return {
    ...tenant,
    whatsappState: result.whatsappState,
    whatsappConnected: result.whatsappConnected,
  };
}

/** E-mail do proprietário; sem dono ativo, o do convite pendente. */
export function ownerNoticeEmail(tenant: PlatformTenant): string | null {
  return tenant.owner?.email ?? tenant.pendingOwnerInvite?.email ?? null;
}

/** Textos do modal Avisar proprietário (desenho), fixos num lugar só. */
export const OWNER_NOTICE_MESSAGES = {
  empty: 'Escreva a mensagem antes de enviar.',
  hint: 'Vai por e-mail para o proprietário. Ajuste o texto se quiser.',
  noRecipient: 'Esta empresa não tem proprietário com e-mail.',
  emailUnavailable: 'O envio de e-mail não está configurado.',
  sendFailed: 'Não foi possível enviar o aviso. Tente de novo.',
} as const;

/** Quem recebe o aviso, como o desenho mostra: nome do dono ou o e-mail dele (ou do convite). */
export function ownerNoticeOwnerLabel(tenant: PlatformTenant): string | null {
  const displayName = tenant.owner?.displayName?.trim();
  if (displayName) return displayName;
  return tenant.owner?.email ?? tenant.pendingOwnerInvite?.email ?? null;
}

/** Subtítulo do modal: `<proprietário> · <empresa>`. */
export function ownerNoticeSubtitle(tenant: PlatformTenant): string {
  const owner = ownerNoticeOwnerLabel(tenant);
  return owner ? `${owner} · ${tenant.name}` : tenant.name;
}

/**
 * Mensagem pré-preenchida do modal, por caso: WhatsApp não configurado
 * (`never`) ganha o texto do QR code; quem precisa de verificação
 * (`attention`/`disconnected`) ganha o de reconectar o número.
 */
export function ownerNoticeDefaultMessage(tenant: PlatformTenant): string {
  const ownerName = tenant.owner?.displayName?.trim();
  const greeting = ownerName ? `Olá, ${ownerName}!` : 'Olá!';
  if (tenant.whatsappState === 'never') {
    return (
      `${greeting} Aqui é o suporte da Pulso. O WhatsApp da ${tenant.name} ainda não está ` +
      'conectado. Abra o painel em Perfil da empresa > WhatsApp e escaneie o QR code ' +
      'para a IA começar a atender.'
    );
  }
  return (
    `${greeting} Aqui é o suporte da Pulso. Identificamos que a conexão do WhatsApp da ` +
    `${tenant.name} precisa ser verificada. Abra o painel em Perfil da empresa > WhatsApp ` +
    'e reconecte o número, se pedir.'
  );
}

/** Validação do campo Mensagem: vazia (só espaços conta como vazia) não envia. */
export function validateOwnerNoticeMessage(message: string): string | undefined {
  return message.trim() === '' ? OWNER_NOTICE_MESSAGES.empty : undefined;
}

/** Toast de sucesso: título do desenho mais quem recebe o aviso. */
export function ownerNoticeSuccessMessage(tenant: PlatformTenant): string {
  const who = ownerNoticeOwnerLabel(tenant) ?? 'O proprietário';
  return `Aviso enviado. ${who} recebe o aviso por e-mail.`;
}

/** Tradução dos erros do envio para o texto que o modal mostra. */
export function ownerNoticeSendErrorMessage(status: number, code?: string | null): string {
  if (status === 409 || code === 'owner_notice_no_recipient') {
    return OWNER_NOTICE_MESSAGES.noRecipient;
  }
  if (status === 503 || code === 'owner_notice_email_unavailable') {
    return OWNER_NOTICE_MESSAGES.emailUnavailable;
  }
  return OWNER_NOTICE_MESSAGES.sendFailed;
}

/**
 * Montagem do POST do aviso à empresa, com a mensagem aparada. O `requestId`
 * nasce quando o modal abre: repetir o envio com ele não manda o e-mail em
 * dobro.
 */
export function buildOwnerNoticeRequest(
  tenantId: string,
  message: string,
  requestId: string,
): {
  path: string;
  init: RequestInit;
} {
  return {
    path: `/api/platform/tenants/${tenantId}/owner-notice`,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: message.trim(), requestId }),
    },
  };
}

export type OwnerNoticeSendResult =
  { ok: true; sent: PlatformOwnerNoticeSent } | { ok: false; error: string };

/**
 * Envio do aviso pela Pulso: o servidor monta o assunto e responde para o
 * e-mail do administrador; aqui só o texto digitado vai no corpo.
 */
export async function sendOwnerNotice(
  tenantId: string,
  message: string,
  requestId: string,
): Promise<OwnerNoticeSendResult> {
  const validationError = validateOwnerNoticeMessage(message);
  if (validationError) return { ok: false, error: validationError };
  try {
    const request = buildOwnerNoticeRequest(tenantId, message, requestId);
    const response = await apiFetch(request.path, request.init);
    if (!response.ok) {
      const code = await readApiError(response);
      return { ok: false, error: ownerNoticeSendErrorMessage(response.status, code) };
    }
    const sent = (await response.json()) as PlatformOwnerNoticeSent;
    return { ok: true, sent };
  } catch {
    return { ok: false, error: OWNER_NOTICE_MESSAGES.sendFailed };
  }
}

/** Nome do proprietário como o desenho mostra na linha. */
function ownerDisplay(tenant: PlatformTenant): string | null {
  const displayName = tenant.owner?.displayName?.trim();
  if (displayName) return displayName;
  return tenant.owner?.email ?? null;
}

type WhatsAppCheckListProps = {
  tenants: PlatformTenant[];
  checkingIds?: readonly string[];
  checkedAtById?: Readonly<Record<string, string | null>>;
  onCheck: (tenant: PlatformTenant) => void;
  /** Abre o modal Avisar proprietário; sem ele, o botão só fica visível/desligado. */
  onNotify?: (tenant: PlatformTenant) => void;
};

/** Linhas das empresas a verificar, no padrão `pa-issue` do desenho. */
export function WhatsAppCheckList({
  tenants,
  checkingIds = [],
  checkedAtById = {},
  onCheck,
  onNotify,
}: WhatsAppCheckListProps) {
  return (
    <div className="pa-radar" style={{ overflow: 'hidden' }}>
      <div className="pa-issues">
        {tenants.map((tenant, index) => {
          const checking = checkingIds.includes(tenant.id);
          const canNotify = ownerNoticeEmail(tenant) !== null;
          const owner = ownerDisplay(tenant);
          const checkedAt = checkedAtById[tenant.id];
          const sub =
            'Número cadastrado · verificar conexão' +
            (owner ? ` · ${owner}` : '') +
            (checkedAt ? ` · verificado em ${formatConnectionFailureDate(checkedAt)}` : '');
          return (
            <div
              className="pa-issue"
              data-tone="danger"
              key={tenant.id}
              style={{ animationDelay: `${index * 60}ms` }}
            >
              <span className="pa-issue-icon" aria-hidden="true">
                <FalhasIcon name="whatsapp" />
              </span>
              <div className="pa-issue-copy">
                <strong>{tenant.name}</strong>
                <span>{sub}</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={!canNotify}
                onClick={() => onNotify?.(tenant)}
              >
                Avisar proprietário
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={checking}
                onClick={() => onCheck(tenant)}
              >
                {checking ? (
                  <>
                    <span className="pa-spinner-s" aria-hidden="true" />
                    Verificando…
                  </>
                ) : (
                  <>
                    <FalhasIcon name="refresh" />
                    Verificar
                  </>
                )}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const OWNER_NOTICE_TITLE_ID = 'pa-avisar-proprietario-title';

export type OwnerNoticeModalContentProps = {
  tenant: PlatformTenant;
  message: string;
  /** Erro de validação do campo Mensagem; substitui a dica como no `Field`. */
  error?: string;
  /** Erro do envio (servidor/rede), mostrado como alerta no corpo. */
  serverError?: string;
  submitting?: boolean;
  onMessageChange?: (value: string) => void;
  onSubmit?: () => void;
  onClose?: () => void;
  textareaRef?: Ref<HTMLTextAreaElement>;
  panelRef?: Ref<HTMLDivElement>;
  onPanelKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
};

/**
 * Miolo do modal Avisar proprietário (desenho §1.4), sem estado próprio:
 * quem guarda texto, foco e envio é `OwnerNoticeModal`.
 */
export function OwnerNoticeModalContent({
  tenant,
  message,
  error,
  serverError = '',
  submitting = false,
  onMessageChange,
  onSubmit,
  onClose,
  textareaRef,
  panelRef,
  onPanelKeyDown,
}: OwnerNoticeModalContentProps) {
  return (
    <div
      ref={panelRef}
      className="pa-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby={OWNER_NOTICE_TITLE_ID}
      tabIndex={-1}
      onKeyDown={onPanelKeyDown}
    >
      <div className="pa-modal-glow" aria-hidden="true" />
      <div className="pa-modal-head">
        <span className="pa-modal-icon" aria-hidden="true">
          <FalhasIcon name="send" />
        </span>
        <div className="pa-modal-titles">
          <h2 id={OWNER_NOTICE_TITLE_ID}>Avisar proprietário</h2>
          <p>{ownerNoticeSubtitle(tenant)}</p>
        </div>
        <button
          type="button"
          className="pa-icon-button pa-modal-close"
          aria-label="Fechar"
          disabled={submitting}
          onClick={() => onClose?.()}
        >
          <FalhasIcon name="x" />
        </button>
      </div>
      <div className="pa-modal-body">
        <Field
          label="Mensagem"
          hint={OWNER_NOTICE_MESSAGES.hint}
          error={error}
          control={(controlProps) => (
            <textarea
              {...controlProps}
              ref={textareaRef}
              name="ownerNoticeMessage"
              rows={6}
              maxLength={2000}
              value={message}
              disabled={submitting}
              onChange={(event) => onMessageChange?.(event.target.value)}
            />
          )}
        />
        {serverError ? (
          <p className="ui-field-error" role="alert">
            {serverError}
          </p>
        ) : null}
      </div>
      <div className="pa-modal-foot">
        <Button variant="ghost" type="button" disabled={submitting} onClick={() => onClose?.()}>
          Cancelar
        </Button>
        <Button variant="primary" type="button" disabled={submitting} onClick={() => onSubmit?.()}>
          {submitting ? 'Enviando…' : 'Enviar aviso'}
        </Button>
      </div>
    </div>
  );
}

export type OwnerNoticeModalProps = {
  tenant: PlatformTenant;
  onClose: () => void;
  /** Chamado uma vez, logo que o envio responde com sucesso. */
  onSent?: (tenant: PlatformTenant) => void;
};

/**
 * Camada do modal: nasce com a mensagem pré-preenchida do caso, foca o
 * campo ao abrir, prende o Tab, fecha com Esc ou no fundo (nunca durante
 * o envio) e devolve o foco a quem abriu. Em ≤880px as classes
 * `.pa-layer`/`.pa-modal` o viram folha inferior, como os demais modais.
 */
export function OwnerNoticeModal({ tenant, onClose, onSent }: OwnerNoticeModalProps) {
  // Um requestId por abertura do modal: o clique repetido (ou a nova
  // tentativa após uma falha) reusa o mesmo id, e o servidor responde o
  // primeiro resultado sem reenviar.
  const [requestId] = useState(() => crypto.randomUUID());
  const [message, setMessage] = useState(() => ownerNoticeDefaultMessage(tenant));
  const [error, setError] = useState<string | undefined>(undefined);
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;

  /** Devolve o foco ao botão que abriu o modal, uma única vez. */
  function restoreOpenerFocus() {
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) opener.focus();
  }

  function handleClose() {
    if (submittingRef.current) return;
    restoreOpenerFocus();
    closeRef.current();
  }

  // Na abertura, guarda quem chamou e foca a Mensagem; Esc fecha fora do envio.
  useEffect(() => {
    openerRef.current = document.activeElement as HTMLElement | null;
    textareaRef.current?.focus();
    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || submittingRef.current) return;
      restoreOpenerFocus();
      closeRef.current();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      restoreOpenerFocus();
    };
  }, []);

  function handlePanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab' || !panelRef.current) return;
    const items = focusableItems(panelRef.current);
    const next = cycleFocus(items, document.activeElement as HTMLElement | null, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  function handleMessageChange(value: string) {
    setMessage(value);
    setError(undefined);
    setServerError('');
  }

  async function handleSubmit() {
    if (submittingRef.current) return;
    const validationError = validateOwnerNoticeMessage(message);
    if (validationError) {
      setError(validationError);
      textareaRef.current?.focus();
      return;
    }
    setError(undefined);
    setServerError('');
    setSubmitting(true);
    try {
      const result = await sendOwnerNotice(tenant.id, message, requestId);
      if (!result.ok) {
        // O modal fica aberto com o texto digitado para tentar de novo.
        setServerError(result.error);
        return;
      }
      setSubmitting(false);
      onSent?.(tenant);
      restoreOpenerFocus();
      closeRef.current();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="platform-admin pa-layer">
      <div
        className="pa-layer-backdrop"
        aria-hidden="true"
        onClick={() => {
          if (!submittingRef.current) handleClose();
        }}
      />
      <OwnerNoticeModalContent
        tenant={tenant}
        message={message}
        error={error}
        serverError={serverError}
        submitting={submitting}
        onMessageChange={handleMessageChange}
        onSubmit={() => void handleSubmit()}
        onClose={handleClose}
        textareaRef={textareaRef}
        panelRef={panelRef}
        onPanelKeyDown={handlePanelKeyDown}
      />
    </div>
  );
}

/** Cartão de erro de carga, com nova tentativa, nos textos atuais. */
export function FalhasLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="pa-state-card" data-tone="error" role="alert">
      <span className="pa-state-icon" aria-hidden="true">
        <FalhasIcon name="alert" />
      </span>
      <p className="pa-state-description">{message}</p>
      <div className="pa-state-actions">
        <Button variant="soft" type="button" onClick={onRetry}>
          Tentar de novo
        </Button>
      </div>
    </div>
  );
}

/** Esqueleto de carregamento das listas. */
function FalhasSkeleton({ label }: { label: string }) {
  return (
    <div className="pa-skeleton-stack" aria-busy="true">
      <span className="pa-sr-only">{label}</span>
      <span className="pa-skeleton" style={{ height: 56 }} aria-hidden="true" />
      <span className="pa-skeleton" style={{ height: 56 }} aria-hidden="true" />
      <span className="pa-skeleton" style={{ height: 56 }} aria-hidden="true" />
    </div>
  );
}

/** Estado vazio do desenho quando nenhuma empresa precisa de verificação. */
function NoConnectionFailures() {
  return (
    <div className="pa-state-card" data-tone="success">
      <svg className="pa-illus" viewBox="0 0 140 96" aria-hidden="true">
        <g transform="translate(30 14) scale(1.05)">
          <path
            d="M10 8h44c12 0 19 7 19 18s-7 18-19 18H10V8Z"
            fill="#efeafb"
            stroke="#6e58a8"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <path
            d="M10 44v14l14-14"
            fill="#efeafb"
            stroke="#6e58a8"
            strokeWidth="4"
            strokeLinejoin="round"
          />
        </g>
        <path
          d="M50 44l9 9 18-19"
          fill="none"
          stroke="#147d64"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <h2 className="pa-state-title">Nenhuma conexão com falha</h2>
      <p className="pa-state-description">
        Todos os números cadastrados responderam à última verificação.
      </p>
    </div>
  );
}

type FalhasToast = { id: number; message: string; tone?: 'success' | 'danger' };

export function FalhasPage({
  onBadgeChange,
}: {
  onBadgeChange?: (count: number) => void;
} = {}) {
  const [tenants, setTenants] = useState<PlatformTenant[] | null>(null);
  const [tenantsFailed, setTenantsFailed] = useState(false);
  const [tenantsAttempt, setTenantsAttempt] = useState(0);
  const [failures, setFailures] = useState<PlatformConnectionFailure[] | null>(null);
  const [failuresFailed, setFailuresFailed] = useState(false);
  const [failuresAttempt, setFailuresAttempt] = useState(0);
  const [checkingIds, setCheckingIds] = useState<string[]>([]);
  const [checkedAtById, setCheckedAtById] = useState<Record<string, string | null>>({});
  const [noticeTenant, setNoticeTenant] = useState<PlatformTenant | null>(null);
  const [toasts, setToasts] = useState<FalhasToast[]>([]);
  const toastId = useRef(0);
  const badgeCallback = useRef(onBadgeChange);
  badgeCallback.current = onBadgeChange;

  useEffect(() => {
    let active = true;
    setTenants(null);
    setTenantsFailed(false);
    apiFetch('/api/platform/tenants')
      .then(async (response) => {
        if (!response.ok) throw new Error('platform_tenants_failed');
        const body = (await response.json()) as unknown;
        if (!active) return;
        setTenants(Array.isArray(body) ? (body as PlatformTenant[]) : []);
      })
      .catch(() => {
        if (active) setTenantsFailed(true);
      });
    return () => {
      active = false;
    };
  }, [tenantsAttempt]);

  useEffect(() => {
    let active = true;
    setFailures(null);
    setFailuresFailed(false);
    apiFetch('/api/platform/whatsapp-connection-failures')
      .then(async (response) => {
        if (!response.ok) throw new Error('platform_connection_failures_failed');
        const body = (await response.json()) as { failures?: unknown };
        if (!active) return;
        setFailures(
          Array.isArray(body.failures) ? (body.failures as PlatformConnectionFailure[]) : [],
        );
      })
      .catch(() => {
        if (active) setFailuresFailed(true);
      });
    return () => {
      active = false;
    };
  }, [failuresAttempt]);

  const toCheck = tenants === null ? [] : tenantsNeedingCheck(tenants);
  const badge = badgeCountForFalhas(toCheck.length, failures?.length ?? 0);

  useEffect(() => {
    badgeCallback.current?.(badge);
  }, [badge]);

  function showToast(message: string, tone?: FalhasToast['tone']) {
    toastId.current += 1;
    const id = toastId.current;
    setToasts((current) => [...current.slice(-2), { id, message, tone }]);
    setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 4200);
  }

  /** Verifica uma empresa na rota real e atualiza a linha com o resultado. */
  async function checkTenant(tenant: PlatformTenant) {
    setCheckingIds((current) => (current.includes(tenant.id) ? current : [...current, tenant.id]));
    try {
      const request = buildWhatsAppCheckRequest(tenant.id);
      const response = await apiFetch(request.path, request.init);
      if (!response.ok) throw new Error('platform_whatsapp_check_failed');
      const result = (await response.json()) as PlatformWhatsAppCheckResult;
      setTenants((current) =>
        current === null
          ? current
          : current.map((candidate) =>
              candidate.id === tenant.id ? mapWhatsAppCheckResult(candidate, result) : candidate,
            ),
      );
      setCheckedAtById((current) => ({ ...current, [tenant.id]: result.checkedAt }));
      if (result.whatsappState === 'connected') {
        showToast(`Conexão de ${tenant.name} verificada.`, 'success');
      } else {
        showToast(`A conexão de ${tenant.name} ainda precisa de verificação.`);
      }
    } catch {
      showToast(`Não foi possível verificar a conexão de ${tenant.name}.`, 'danger');
    } finally {
      setCheckingIds((current) => current.filter((id) => id !== tenant.id));
    }
  }

  /** Verifica as empresas em sequência, uma de cada vez. */
  async function checkAllTenants() {
    for (const tenant of toCheck) {
      await checkTenant(tenant);
    }
  }

  return (
    <div className="pa-page">
      {toasts.length > 0 ? (
        <div className="pa-toast-region" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div className="pa-toast" data-tone={toast.tone} key={toast.id}>
              {toast.tone === 'success' ? <FalhasIcon name="check" /> : null}
              <span>{toast.message}</span>
            </div>
          ))}
        </div>
      ) : null}

      <section className="pa-section" aria-label="Empresas que precisam de verificação">
        {toCheck.length > 1 ? (
          <div className="pa-section-head">
            <span className="pa-section-meta">{toCheck.length} empresas para verificar</span>
            <Button
              variant="primary"
              type="button"
              disabled={checkingIds.length > 0}
              onClick={() => void checkAllTenants()}
            >
              <FalhasIcon name="refresh" />
              Verificar todas
            </Button>
          </div>
        ) : null}

        {tenantsFailed ? (
          <FalhasLoadError
            message="Não foi possível carregar as empresas."
            onRetry={() => setTenantsAttempt((value) => value + 1)}
          />
        ) : tenants === null ? (
          <FalhasSkeleton label="Carregando empresas…" />
        ) : toCheck.length === 0 ? (
          <NoConnectionFailures />
        ) : (
          <WhatsAppCheckList
            tenants={toCheck}
            checkingIds={checkingIds}
            checkedAtById={checkedAtById}
            onCheck={(tenant) => void checkTenant(tenant)}
            onNotify={(tenant) => setNoticeTenant(tenant)}
          />
        )}
      </section>

      <section className="pa-section" aria-labelledby="falhas-registros-title">
        <div className="pa-section-head">
          <h2 className="pa-section-title" id="falhas-registros-title">
            Registros de falha de conexão
          </h2>
          {failures !== null ? (
            <span className="pa-section-meta">
              {failures.length === 1 ? '1 registro' : `${failures.length} registros`}
            </span>
          ) : null}
        </div>

        {failuresFailed ? (
          <FalhasLoadError
            message="Não foi possível carregar as falhas de conexão."
            onRetry={() => setFailuresAttempt((value) => value + 1)}
          />
        ) : failures === null ? (
          <>
            <p className="pa-section-meta">Carregando falhas de conexão…</p>
            <FalhasSkeleton label="Carregando falhas de conexão…" />
          </>
        ) : (
          <ConnectionFailureList failures={failures} />
        )}
      </section>

      {noticeTenant ? (
        <OwnerNoticeModal
          key={noticeTenant.id}
          tenant={noticeTenant}
          onClose={() => setNoticeTenant(null)}
          onSent={(tenant) => showToast(ownerNoticeSuccessMessage(tenant), 'success')}
        />
      ) : null}
    </div>
  );
}
