import { useEffect, useRef, useState } from 'react';
import { apiFetch } from './api.js';
import type {
  PlatformConnectionFailure,
  PlatformTenant,
  PlatformWhatsAppState,
} from './platform-types.js';
import { Button } from './ui/index.js';

export type { PlatformConnectionFailure } from './platform-types.js';

/**
 * Página "Conexões com falha" (desenho novo, híbrida — decisão D1 do
 * R1-map): no topo, as empresas cujo WhatsApp precisa de verificação
 * (`whatsappState` attention|disconnected de GET /api/platform/tenants),
 * com Verificar pela rota real de checagem e Avisar proprietário por
 * `mailto:` (D2, sem endpoint de e-mail); embaixo, os registros reais de
 * falha de conexão que a página legada mostrava, com os mesmos textos e a
 * mesma API, para o diagnóstico não se perder. O selo da navegação soma
 * as empresas a verificar com os registros abertos.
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
function FalhasIcon({ name }: { name: 'whatsapp' | 'refresh' | 'check' | 'alert' }) {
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
                    <ul
                      style={{
                        margin: '6px 0 0',
                        padding: 0,
                        listStyle: 'none',
                        display: 'grid',
                        gap: 4,
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                        fontSize: 12.5,
                        overflowWrap: 'anywhere',
                      }}
                    >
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

/** Assunto do aviso (mailto, D2): o texto do desenho, sem campo editável. */
export function ownerNoticeSubject(tenant: Pick<PlatformTenant, 'name'>): string {
  return `WhatsApp da ${tenant.name} precisa de verificação`;
}

/** Corpo do aviso, o texto do desenho para o caso "verificar conexão". */
export function ownerNoticeBody(tenant: PlatformTenant): string {
  const ownerName = tenant.owner?.displayName?.trim();
  const greeting = ownerName ? `Olá, ${ownerName}!` : 'Olá!';
  return (
    `${greeting} Aqui é o suporte da Pulso. Identificamos que a conexão do WhatsApp da ` +
    `${tenant.name} precisa ser verificada. Abra o painel em Perfil da empresa > WhatsApp ` +
    'e reconecte o número, se pedir.'
  );
}

/** Link `mailto:` para o proprietário; `null` quando não há e-mail conhecido. */
export function buildOwnerMailto(tenant: PlatformTenant): string | null {
  const email = ownerNoticeEmail(tenant);
  if (!email) return null;
  const subject = encodeURIComponent(ownerNoticeSubject(tenant));
  const body = encodeURIComponent(ownerNoticeBody(tenant));
  return `mailto:${email}?subject=${subject}&body=${body}`;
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
};

/** Linhas das empresas a verificar, no padrão `pa-issue` do desenho. */
export function WhatsAppCheckList({
  tenants,
  checkingIds = [],
  checkedAtById = {},
  onCheck,
}: WhatsAppCheckListProps) {
  return (
    <div className="pa-radar" style={{ overflow: 'hidden' }}>
      <div className="pa-issues">
        {tenants.map((tenant, index) => {
          const checking = checkingIds.includes(tenant.id);
          const mailto = buildOwnerMailto(tenant);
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
              {mailto ? (
                <a className="ui-button" data-variant="ghost" data-size="sm" href={mailto}>
                  Avisar proprietário
                </a>
              ) : (
                <Button variant="ghost" size="sm" disabled>
                  Avisar proprietário
                </Button>
              )}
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
    </div>
  );
}
