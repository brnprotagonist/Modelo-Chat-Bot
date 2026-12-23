import { useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import { KAPSO_ALERTS_PATH, KapsoAlertsList } from './platform-kapso.js';
import type {
  PlatformAiBudgets,
  PlatformAiBudgetTenant,
  PlatformAiCapUpdated,
  PlatformAlert,
  PlatformAlertsResponse,
  PlatformTenant,
} from './platform-types.js';

/**
 * Página "Orçamento de IA" da administração: o gasto do mês de cada empresa
 * contra o seu teto mensal em US$ (1 US$ = 1 000 000 micro-US$), ordenado por
 * quem está mais perto do teto, com o total da plataforma no topo e a edição
 * do teto na própria linha e do teto padrão de empresas novas. No teto, a IA
 * da empresa pausa até o mês virar ou o teto subir; campo vazio é sem teto.
 */

export const ORCAMENTO_PAGE_META = {
  title: 'Orçamento de IA',
  subtitle:
    'Quanto cada empresa pode gastar com a IA neste mês. No teto, a IA da empresa pausa até o mês virar ou o teto subir.',
} as const;

/* ---------- dinheiro e percentual (a única tradução micro-US$ → tela) ---------- */

/** `US$ 1,23`: sempre duas casas, separador de milhar em pt-BR. */
export function formatUsdMicroUsd(microUsd: number): string {
  return `US$ ${(microUsd / 1_000_000).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Valor do campo de edição, sem o prefixo: `10,00` para US$ 10. */
export function usdInputValue(microUsd: number): string {
  return (microUsd / 1_000_000).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export type ParsedUsdInput = { ok: true; capMicroUsd: number | null } | { ok: false };

/**
 * Lê o que a pessoa digitou (`12,34`, `12.34` ou `1.234,56`): vazio é sem teto
 * (`null`), válido vira micro-US$ arredondado; o resto é inválido.
 */
export function parseUsdInput(text: string): ParsedUsdInput {
  const cleaned = text.trim().replace(/^US\$\s*/i, '');
  if (cleaned === '') return { ok: true, capMicroUsd: null };
  const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned;
  if (!/^\d+(\.\d+)?$/.test(normalized)) return { ok: false };
  const microUsd = Math.round(Number(normalized) * 1_000_000);
  if (!Number.isSafeInteger(microUsd) || microUsd < 0) return { ok: false };
  return { ok: true, capMicroUsd: microUsd };
}

/** Percentual do teto já gasto, com uma casa; sem teto é `null`, teto 0 é 100. */
export function aiBudgetPercent(spentMicroUsd: number, capMicroUsd: number | null): number | null {
  if (capMicroUsd === null) return null;
  if (capMicroUsd === 0) return 100;
  return Math.round((spentMicroUsd / capMicroUsd) * 1000) / 10;
}

export type AiBudgetTone = 'normal' | 'warning' | 'danger' | 'none';

/** Tom da linha: normal abaixo de 80%, warning a partir de 80%, danger no teto. */
export function aiBudgetTone(percent: number | null): AiBudgetTone {
  if (percent === null) return 'none';
  if (percent >= 100) return 'danger';
  if (percent >= 80) return 'warning';
  return 'normal';
}

/** A API devolve o percentual arredondado a uma casa; aqui é só o formato. */
export function percentText(percent: number): string {
  return `${percent.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}%`;
}

/** Empresas em 80% ou mais do teto (com teto), para o selo da navegação e a atenção. */
export function countAiCapAttention(tenants: readonly PlatformTenant[]): number {
  return tenants.filter((tenant) => {
    const ai = tenant.ai;
    if (!ai || ai.capMicroUsd === null) return false;
    if (ai.capMicroUsd === 0) return true;
    return ai.spentMicroUsd * 5 >= ai.capMicroUsd * 4;
  }).length;
}

/* ---------- chamadas reais da administração ---------- */

/** GET /api/platform/ai-budgets: total, teto padrão e linhas por empresa. */
export async function loadPlatformAiBudgets(): Promise<PlatformAiBudgets | null> {
  try {
    const response = await apiFetch('/api/platform/ai-budgets');
    if (!response.ok) return null;
    return (await response.json()) as PlatformAiBudgets;
  } catch {
    return null;
  }
}

/** Avisos do crédito do provedor de IA entre os alertas abertos; `null` se a leitura falhar. */
export async function loadPlatformAiCreditAlerts(): Promise<PlatformAlert[] | null> {
  try {
    const response = await apiFetch(KAPSO_ALERTS_PATH);
    if (!response.ok) return null;
    const { alerts } = (await response.json()) as PlatformAlertsResponse;
    return alerts.filter(
      (alert) => alert.kind === 'ai_budget_warn80' || alert.kind === 'ai_budget_limit',
    );
  } catch {
    return null;
  }
}

export type SavePlatformAiCapResult =
  | ({ status: 'ok' } & PlatformAiCapUpdated)
  | { status: 'conflict' }
  | { status: 'invalid' }
  | { status: 'error' };

/** POST /api/platform/tenants/:tenantId/ai-cap com `{ capMicroUsd, revision }`. */
export async function setPlatformTenantAiCap(
  tenantId: string,
  capMicroUsd: number | null,
  revision: number,
): Promise<SavePlatformAiCapResult> {
  let response: Response;
  try {
    response = await apiFetch(`/api/platform/tenants/${tenantId}/ai-cap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ capMicroUsd, revision }),
    });
  } catch {
    return { status: 'error' };
  }
  if (response.ok) {
    const updated = (await response.json().catch(() => null)) as PlatformAiCapUpdated | null;
    if (updated && typeof updated.capRevision === 'number') return { status: 'ok', ...updated };
    return { status: 'error' };
  }
  if (response.status === 409) return { status: 'conflict' };
  if (response.status === 400) return { status: 'invalid' };
  return { status: 'error' };
}

export type SavePlatformAiDefaultCapResult =
  { status: 'ok'; defaultCapMicroUsd: number } | { status: 'invalid' } | { status: 'error' };

/** POST /api/platform/ai-default-cap com `{ capMicroUsd }`; não muda empresas existentes. */
export async function setPlatformDefaultAiCap(
  capMicroUsd: number,
): Promise<SavePlatformAiDefaultCapResult> {
  let response: Response;
  try {
    response = await apiFetch('/api/platform/ai-default-cap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ capMicroUsd }),
    });
  } catch {
    return { status: 'error' };
  }
  if (response.ok) {
    const updated = (await response.json().catch(() => null)) as {
      defaultCapMicroUsd?: unknown;
    } | null;
    return typeof updated?.defaultCapMicroUsd === 'number'
      ? { status: 'ok', defaultCapMicroUsd: updated.defaultCapMicroUsd }
      : { status: 'error' };
  }
  if (response.status === 400) return { status: 'invalid' };
  return { status: 'error' };
}

/* ---------- conteúdo (sem hooks: o controlador guarda o estado) ---------- */

export const AI_CAP_CONFLICT_MESSAGE =
  'O teto mudou enquanto você editava. Confira e salve de novo.';

export type OrcamentoPageContentProps = {
  budgets: PlatformAiBudgets | null;
  /** Avisos do crédito do provedor; `null` quando a leitura falhou. */
  creditAlerts?: PlatformAlert[] | null;
  /** Leitura em andamento: mostra o carregando em vez do erro. */
  loading?: boolean;
  /** Nova tentativa da leitura; sem ela, o estado de erro não tem botão. */
  onRetry?: () => void;
  /** Empresa em edição inline do teto; `null`/ausente = nenhuma linha editando. */
  editingTenantId?: string | null;
  capDraft?: string;
  capError?: string;
  /** Teto padrão em edição inline no cartão do topo. */
  defaultCapEditing?: boolean;
  defaultCapDraft?: string;
  defaultCapError?: string;
  /** Chave da edição em salvamento (`cap:<tenantId>` ou `default-cap`); `null` = nada salvando. */
  busy?: string | null;
  onEditCapStart?: (tenant: PlatformAiBudgetTenant) => void;
  onCapDraftChange?: (value: string) => void;
  onCapCancel?: () => void;
  onCapSaved?: (updated: PlatformAiCapUpdated) => void;
  /** 409: a leitura nova chegou; o controlador troca a linha e mantém a edição. */
  onCapConflict?: (fresh: PlatformAiBudgets) => void;
  onCapError?: (message: string) => void;
  onDefaultCapEditStart?: () => void;
  onDefaultCapDraftChange?: (value: string) => void;
  onDefaultCapCancel?: () => void;
  onDefaultCapSaved?: (defaultCapMicroUsd: number) => void;
  onDefaultCapError?: (message: string) => void;
  onSetBusy?: (key: string | null) => void;
};

function BudgetIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

export function OrcamentoPageContent(props: OrcamentoPageContentProps) {
  const {
    budgets,
    creditAlerts = [],
    loading,
    editingTenantId,
    capDraft,
    capError,
    defaultCapEditing,
    defaultCapDraft,
    defaultCapError,
    busy,
  } = props;

  async function saveCap(tenant: PlatformAiBudgetTenant): Promise<void> {
    if (busy) return;
    const parsed = parseUsdInput(capDraft ?? '');
    if (!parsed.ok) {
      props.onCapError?.('Informe um valor válido em US$, ou deixe vazio para sem teto.');
      return;
    }
    props.onSetBusy?.(`cap:${tenant.tenantId}`);
    try {
      const result = await setPlatformTenantAiCap(
        tenant.tenantId,
        parsed.capMicroUsd,
        tenant.capRevision,
      );
      if (result.status === 'ok') {
        props.onCapSaved?.({
          tenantId: result.tenantId,
          capMicroUsd: result.capMicroUsd,
          capRevision: result.capRevision,
        });
      } else if (result.status === 'conflict') {
        const fresh = await loadPlatformAiBudgets();
        if (fresh) props.onCapConflict?.(fresh);
        else props.onCapError?.(AI_CAP_CONFLICT_MESSAGE);
      } else if (result.status === 'invalid') {
        props.onCapError?.('Não foi possível salvar o teto. Confira o valor digitado.');
      } else {
        props.onCapError?.('Não foi possível salvar o teto. Tente de novo.');
      }
    } finally {
      props.onSetBusy?.(null);
    }
  }

  async function saveDefaultCap(): Promise<void> {
    if (busy || !budgets) return;
    const parsed = parseUsdInput(defaultCapDraft ?? '');
    if (!parsed.ok || parsed.capMicroUsd === null) {
      props.onDefaultCapError?.('Informe um valor válido em US$.');
      return;
    }
    props.onSetBusy?.('default-cap');
    try {
      const result = await setPlatformDefaultAiCap(parsed.capMicroUsd);
      if (result.status === 'ok') props.onDefaultCapSaved?.(result.defaultCapMicroUsd);
      else if (result.status === 'invalid')
        props.onDefaultCapError?.(
          'Não foi possível salvar o teto padrão. Confira o valor digitado.',
        );
      else props.onDefaultCapError?.('Não foi possível salvar o teto padrão. Tente de novo.');
    } finally {
      props.onSetBusy?.(null);
    }
  }

  if (loading) {
    return (
      <div className="pa-state-card" data-flat>
        <span className="pa-spinner" aria-hidden="true" />
        <p className="pa-state-description" role="status">
          Carregando orçamento de IA…
        </p>
      </div>
    );
  }

  if (!budgets) {
    return (
      <div className="pa-state-card" data-tone="error" role="alert">
        <span className="pa-state-icon" aria-hidden="true">
          <BudgetIcon />
        </span>
        <h2 className="pa-state-title">Não foi possível carregar o orçamento de IA</h2>
        {props.onRetry ? (
          <div className="pa-state-actions">
            <button
              type="button"
              className="ui-button"
              data-variant="primary"
              data-size="sm"
              onClick={() => props.onRetry?.()}
            >
              Tentar de novo
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  const defaultBusy = busy === 'default-cap';

  return (
    <div className="pa-page">
      <div className="pa-health" data-cols="2">
        <div className="pa-hm" data-static>
          <span>
            <i style={{ background: '#6e58a8' }} />
            Gasto da plataforma no mês
          </span>
          <strong>{formatUsdMicroUsd(budgets.totalSpentMicroUsd)}</strong>
          <small>empresas juntas</small>
        </div>
        <div className="pa-hm" data-static>
          <span>
            <i style={{ background: '#e3a744' }} />
            Teto padrão para empresas novas
          </span>
          {defaultCapEditing ? (
            <>
              <span className="pa-budget-cap-edit">
                <span className="pa-budget-usd-prefix" aria-hidden="true">
                  US$
                </span>
                <input
                  className="ui-input pa-budget-cap-input"
                  aria-label="Teto padrão para empresas novas em US$"
                  name="defaultCap"
                  autoComplete="off"
                  autoFocus
                  inputMode="decimal"
                  value={defaultCapDraft ?? ''}
                  disabled={busy != null}
                  onChange={(event) => props.onDefaultCapDraftChange?.(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void saveDefaultCap();
                  }}
                />
                <button
                  type="button"
                  className="ui-button"
                  data-variant="primary"
                  data-size="sm"
                  disabled={busy != null}
                  onClick={() => void saveDefaultCap()}
                >
                  {defaultBusy ? 'Salvando…' : 'Salvar'}
                </button>
                <button
                  type="button"
                  className="ui-button"
                  data-variant="ghost"
                  data-size="sm"
                  disabled={busy != null}
                  onClick={() => props.onDefaultCapCancel?.()}
                >
                  Cancelar
                </button>
              </span>
              {defaultCapError ? (
                <small className="ui-field-error" role="alert">
                  {defaultCapError}
                </small>
              ) : null}
            </>
          ) : (
            <strong>
              {formatUsdMicroUsd(budgets.defaultCapMicroUsd)}{' '}
              <button
                type="button"
                className="ui-button"
                data-variant="soft"
                data-size="sm"
                aria-label="Alterar teto padrão para empresas novas"
                disabled={busy != null}
                onClick={() => props.onDefaultCapEditStart?.()}
              >
                Alterar
              </button>
            </strong>
          )}
          <small>Vale só para empresas criadas depois.</small>
        </div>
      </div>

      {creditAlerts === null || creditAlerts.length > 0 ? (
        <KapsoAlertsList alerts={creditAlerts} failed={creditAlerts === null} />
      ) : null}

      <div
        className="pa-table pa-budget-table"
        role="table"
        aria-label="Orçamento de IA por empresa"
      >
        <div className="pa-thead" role="row">
          <span>Empresa</span>
          <span>Gasto no mês</span>
          <span>Teto</span>
          <span>Uso do teto</span>
        </div>
        {budgets.tenants.length === 0 ? (
          <div className="pa-empty-row">
            <strong>Nenhuma empresa cadastrada.</strong>
            <span>Crie a primeira empresa para ver o gasto dela aqui.</span>
          </div>
        ) : (
          budgets.tenants.map((tenant) => {
            const tone = aiBudgetTone(tenant.percent);
            const editing = editingTenantId === tenant.tenantId;
            const rowBusy = busy === `cap:${tenant.tenantId}`;
            const usage =
              tenant.percent === null
                ? 'Sem teto'
                : tenant.percent >= 100
                  ? 'No teto'
                  : percentText(tenant.percent);
            return (
              <div
                key={tenant.tenantId}
                className="pa-trow pa-budget-row"
                role="row"
                data-tone={tone}
                data-tenant-id={tenant.tenantId}
              >
                <span className="pa-budget-name">{tenant.name}</span>
                <span className="pa-cell">{formatUsdMicroUsd(tenant.spentMicroUsd)}</span>
                <span className="pa-cell">
                  {editing ? (
                    <>
                      <span className="pa-budget-cap-edit">
                        <span className="pa-budget-usd-prefix" aria-hidden="true">
                          US$
                        </span>
                        <input
                          className="ui-input pa-budget-cap-input"
                          aria-label={`Teto de ${tenant.name} em US$`}
                          name={`cap-${tenant.tenantId}`}
                          autoComplete="off"
                          autoFocus
                          inputMode="decimal"
                          placeholder="Sem teto"
                          value={capDraft ?? ''}
                          disabled={busy != null}
                          onChange={(event) => props.onCapDraftChange?.(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') void saveCap(tenant);
                          }}
                        />
                        <button
                          type="button"
                          className="ui-button"
                          data-variant="primary"
                          data-size="sm"
                          disabled={busy != null}
                          onClick={() => void saveCap(tenant)}
                        >
                          {rowBusy ? 'Salvando…' : 'Salvar'}
                        </button>
                        <button
                          type="button"
                          className="ui-button"
                          data-variant="ghost"
                          data-size="sm"
                          disabled={busy != null}
                          onClick={() => props.onCapCancel?.()}
                        >
                          Cancelar
                        </button>
                      </span>
                      {capError ? (
                        <span className="ui-field-error" role="alert">
                          {capError}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <>
                      {tenant.capMicroUsd === null
                        ? 'Sem teto'
                        : formatUsdMicroUsd(tenant.capMicroUsd)}{' '}
                      <button
                        type="button"
                        className="ui-button pa-budget-change"
                        data-variant="soft"
                        data-size="sm"
                        aria-label={`Alterar teto de ${tenant.name}`}
                        disabled={busy != null}
                        onClick={() => props.onEditCapStart?.(tenant)}
                      >
                        Alterar
                      </button>
                    </>
                  )}
                </span>
                <span className="pa-cell pa-budget-usage">
                  <span className="pa-budget-usage-label" data-tone={tone}>
                    {usage}
                  </span>
                  <span className="pa-budget-bar" data-tone={tone} aria-hidden="true">
                    <b
                      style={{
                        width: `${tenant.percent === null ? 0 : Math.min(100, tenant.percent)}%`,
                      }}
                    />
                  </span>
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ---------- página: busca, guarda estado e liga as edições reais ---------- */

export type OrcamentoPageProps = {
  /** Orçamentos já lidos por quem monta a página; sem eles, a página lê GET /api/platform/ai-budgets. */
  budgets?: PlatformAiBudgets | null;
};

export function OrcamentoPage({ budgets: budgetsProp }: OrcamentoPageProps) {
  const [ownBudgets, setOwnBudgets] = useState<PlatformAiBudgets | null>(null);
  const [phase, setPhase] = useState<'loading' | 'failed' | 'loaded'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [editingTenantId, setEditingTenantId] = useState<string | null>(null);
  const [capDraft, setCapDraft] = useState('');
  const [capError, setCapError] = useState('');
  const [defaultCapEditing, setDefaultCapEditing] = useState(false);
  const [defaultCapDraft, setDefaultCapDraft] = useState('');
  const [defaultCapError, setDefaultCapError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [creditAlerts, setCreditAlerts] = useState<PlatformAlert[] | null>([]);
  const fetchingOwn = budgetsProp === undefined;

  useEffect(() => {
    if (!fetchingOwn) return;
    let active = true;
    setPhase('loading');
    void loadPlatformAiBudgets().then((loaded) => {
      if (!active) return;
      if (loaded) {
        setOwnBudgets(loaded);
        setPhase('loaded');
      } else {
        setPhase('failed');
      }
    });
    return () => {
      active = false;
    };
  }, [attempt, fetchingOwn]);

  useEffect(() => {
    let active = true;
    void loadPlatformAiCreditAlerts().then((loaded) => {
      if (active) setCreditAlerts(loaded);
    });
    return () => {
      active = false;
    };
  }, []);

  const budgets = fetchingOwn ? ownBudgets : budgetsProp;
  const loading = fetchingOwn && phase === 'loading';

  const startCapEdit = (tenant: PlatformAiBudgetTenant) => {
    setCapError('');
    setEditingTenantId(tenant.tenantId);
    setCapDraft(tenant.capMicroUsd === null ? '' : usdInputValue(tenant.capMicroUsd));
  };

  const handleCapSaved = (updated: PlatformAiCapUpdated) => {
    setOwnBudgets((current) =>
      current
        ? {
            ...current,
            tenants: current.tenants.map((tenant) =>
              tenant.tenantId === updated.tenantId
                ? {
                    ...tenant,
                    capMicroUsd: updated.capMicroUsd,
                    capRevision: updated.capRevision,
                    percent: aiBudgetPercent(tenant.spentMicroUsd, updated.capMicroUsd),
                  }
                : tenant,
            ),
          }
        : current,
    );
    setEditingTenantId(null);
    setCapDraft('');
    setCapError('');
  };

  const handleCapConflict = (fresh: PlatformAiBudgets) => {
    setOwnBudgets((current) => (fetchingOwn ? fresh : current));
    setCapError(AI_CAP_CONFLICT_MESSAGE);
  };

  return (
    <OrcamentoPageContent
      budgets={budgets}
      creditAlerts={creditAlerts}
      loading={loading}
      onRetry={fetchingOwn ? () => setAttempt((value) => value + 1) : undefined}
      editingTenantId={editingTenantId}
      capDraft={capDraft}
      capError={capError || undefined}
      defaultCapEditing={defaultCapEditing}
      defaultCapDraft={defaultCapDraft}
      defaultCapError={defaultCapError || undefined}
      busy={busy}
      onEditCapStart={startCapEdit}
      onCapDraftChange={(value) => {
        setCapDraft(value);
        setCapError('');
      }}
      onCapCancel={() => {
        setEditingTenantId(null);
        setCapDraft('');
        setCapError('');
      }}
      onCapSaved={handleCapSaved}
      onCapConflict={handleCapConflict}
      onCapError={setCapError}
      onDefaultCapEditStart={() => {
        setDefaultCapError('');
        setDefaultCapDraft(budgets ? usdInputValue(budgets.defaultCapMicroUsd) : '');
        setDefaultCapEditing(true);
      }}
      onDefaultCapDraftChange={(value) => {
        setDefaultCapDraft(value);
        setDefaultCapError('');
      }}
      onDefaultCapCancel={() => {
        setDefaultCapEditing(false);
        setDefaultCapDraft('');
        setDefaultCapError('');
      }}
      onDefaultCapSaved={(defaultCapMicroUsd) => {
        setOwnBudgets((current) => (current ? { ...current, defaultCapMicroUsd } : current));
        setDefaultCapEditing(false);
        setDefaultCapDraft('');
        setDefaultCapError('');
      }}
      onDefaultCapError={setDefaultCapError}
      onSetBusy={setBusy}
    />
  );
}
