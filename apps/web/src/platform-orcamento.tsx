import { useEffect, useRef, useState } from 'react';
import { apiFetch } from './api.js';
import type { PlatformAiBudgetLevel, PlatformAiBudgetSummary } from './platform-types.js';

/**
 * Página "Orçamento de IA" da administração, somente leitura (decisão D3):
 * limite, gasto, percentual e nível são os que o GET /api/platform/ai-budget
 * devolve hoje (valores em US$, níveis fixos de 50% e 80%), sem modal de
 * edição. O arquivo exporta também o aviso (`AiBudgetNotice`) que a página
 * Empresas mostra no topo, portado do banner legado.
 */

export type AiBudgetLevel = PlatformAiBudgetLevel;
export type AiBudgetSummary = PlatformAiBudgetSummary;

const usd = (value: number) =>
  `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A API já devolve o percentual arredondado a uma casa; aqui é só o formato. */
const percentText = (percent: number) =>
  `${percent.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}%`;

/**
 * Faixa de orçamento de IA no topo da administração da plataforma. Sem
 * orçamento configurado o painel não inventa número: diz que não há orçamento.
 */
export function aiBudgetNotice(summary: PlatformAiBudgetSummary): {
  tone: 'quiet' | 'attention' | 'danger';
  text: string;
} {
  if (summary.budgetUsd === null) {
    return { tone: 'quiet', text: 'Orçamento de IA não configurado' };
  }
  const numbers = `${usd(summary.spentUsd)} de ${usd(summary.budgetUsd)}`;
  if (summary.level === 'warn80') {
    return {
      tone: 'danger',
      text: `Gasto de IA passou de 80% do orçamento do mês (${numbers})`,
    };
  }
  if (summary.level === 'warn50') {
    return {
      tone: 'attention',
      text: `Gasto de IA passou de 50% do orçamento do mês (${numbers})`,
    };
  }
  return { tone: 'quiet', text: `Gasto de IA no mês: ${numbers}` };
}

/**
 * Cartão de aviso de orçamento no topo da página Empresas, no estilo do
 * desenho (`.pa-notice`): sem leitura nenhuma (summary `null`) não mostra
 * faixa; sem orçamento configurado o cartão é âmbar, com título, descrição
 * e o botão "Ver orçamento" (orçamento é somente leitura). Configurado, o
 * texto legado fica no mesmo cartão, com a cor do tom: âmbar em warn50,
 * vermelho em warn80 e neutro dentro do limite. `role="status"` na atenção
 * e `role="alert"` no perigo, como no banner legado. O botão só aparece
 * quando quem monta passa `onOpenBudget` (a página Orçamento não o passa).
 */
export function AiBudgetNotice({
  summary,
  onOpenBudget,
}: {
  summary: PlatformAiBudgetSummary | null;
  onOpenBudget?: () => void;
}) {
  if (!summary) return null;
  const notice = aiBudgetNotice(summary);
  const unconfigured = summary.budgetUsd === null;
  const tone = unconfigured ? 'attention' : notice.tone;
  return (
    <div
      className="pa-notice pa-budget-prev"
      data-tone={tone}
      role={notice.tone === 'danger' ? 'alert' : notice.tone === 'attention' ? 'status' : undefined}
    >
      <span className="pa-notice-icon" aria-hidden="true">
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
      </span>
      <div className="pa-notice-copy">
        {unconfigured ? (
          <>
            <strong>Orçamento de IA não configurado</strong>
            <span>Sem um limite mensal, o gasto com a IA das empresas não tem teto nem aviso.</span>
          </>
        ) : (
          <strong>{notice.text}</strong>
        )}
      </div>
      {onOpenBudget ? (
        <button
          type="button"
          className="ui-button pa-notice-action"
          data-variant="primary"
          data-size="sm"
          onClick={() => onOpenBudget()}
        >
          Ver orçamento
        </button>
      ) : null}
    </div>
  );
}

/**
 * Leitura separada do orçamento, na mesma rota que o painel legado chamava:
 * uma falha devolve `null` e não derruba o resto da administração — quem
 * chama decide se mostra a faixa (Empresas) ou o erro com nova tentativa
 * (esta página, que distingue a falha do "não configurado" pelo estado).
 */
export async function loadAiBudget(): Promise<PlatformAiBudgetSummary | null> {
  try {
    const response = await apiFetch('/api/platform/ai-budget');
    if (!response.ok) return null;
    return (await response.json()) as PlatformAiBudgetSummary;
  } catch {
    return null;
  }
}

/** Selo da navegação: 1 sem orçamento configurado ou com gasto em aviso, senão 0. */
export function aiBudgetBadgeCount(summary: PlatformAiBudgetSummary | null): number {
  if (!summary) return 0;
  return summary.budgetUsd === null || summary.level === 'warn50' || summary.level === 'warn80'
    ? 1
    : 0;
}

/** Título e subtítulo que o esqueleto mostra no cabeçalho desta página. */
export const ORCAMENTO_PAGE_META = {
  title: 'Orçamento de IA',
  subtitle: 'Quanto a plataforma pode gastar com a IA por mês, e o que acontece perto do limite.',
} as const;

const levelCopy: Record<PlatformAiBudgetLevel, { strong: string; dot: string }> = {
  ok: { strong: 'Dentro do limite', dot: '#1f9d7a' },
  warn50: { strong: 'Acima de 50%', dot: '#e3a744' },
  warn80: { strong: 'Acima de 80%', dot: '#e5484d' },
};

export type OrcamentoPageContentProps = {
  summary: PlatformAiBudgetSummary | null;
  /** Leitura em andamento: mostra o carregando em vez do erro. */
  loading?: boolean;
  /** Nova tentativa da leitura; sem ela, o estado de erro não tem botão. */
  onRetry?: () => void;
};

/**
 * Conteúdo da página, sem buscar nada: com resumo, os três cartões do desenho
 * (limite, gasto e nível, nos valores que a API devolve); sem orçamento
 * configurado, o cartão de estado; sem leitura, o erro ou o carregando.
 */
export function OrcamentoPageContent({ summary, loading, onRetry }: OrcamentoPageContentProps) {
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

  if (!summary) {
    return (
      <div className="pa-state-card" data-tone="error" role="alert">
        <span className="pa-state-icon" aria-hidden="true">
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
        </span>
        <h2 className="pa-state-title">Não foi possível carregar o orçamento de IA</h2>
        {onRetry ? (
          <div className="pa-state-actions">
            <button
              type="button"
              className="ui-button"
              data-variant="primary"
              data-size="sm"
              onClick={() => onRetry()}
            >
              Tentar de novo
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (summary.budgetUsd === null) {
    return (
      <div className="pa-state-card">
        <svg className="pa-illus" viewBox="0 0 140 96" aria-hidden="true">
          <rect
            x="34"
            y="22"
            width="72"
            height="50"
            rx="10"
            fill="#efeafb"
            stroke="#6e58a8"
            strokeWidth="4"
          />
          <circle cx="70" cy="47" r="10" fill="none" stroke="#6e58a8" strokeWidth="4" />
          <path d="M110 20l6-6M116 28h8" stroke="#e3a744" strokeWidth="4" strokeLinecap="round" />
        </svg>
        <h2 className="pa-state-title">Orçamento de IA não configurado</h2>
        <p className="pa-state-description">
          Sem um limite mensal, o gasto com a IA das empresas não tem teto nem aviso.
        </p>
      </div>
    );
  }

  const level = levelCopy[summary.level];
  return (
    <div className="pa-page">
      <div className="pa-health" data-cols="3">
        <div className="pa-hm" data-static>
          <span>
            <i style={{ background: '#6e58a8' }} />
            Limite mensal
          </span>
          <strong>{usd(summary.budgetUsd)}</strong>
          <small>para todas as empresas</small>
        </div>
        <div className="pa-hm" data-static>
          <span>
            <i style={{ background: '#e3a744' }} />
            Gasto no mês
          </span>
          <strong>{usd(summary.spentUsd)}</strong>
          <small>
            {summary.percent === null ? 'Sem dado' : `${percentText(summary.percent)} do limite`}
          </small>
        </div>
        <div className="pa-hm" data-static>
          <span>
            <i style={{ background: level.dot }} />
            Nível do gasto
          </span>
          <strong data-size="sm">{level.strong}</strong>
          <small>avisos em 50% e 80% do limite</small>
        </div>
      </div>
      <AiBudgetNotice summary={summary} />
    </div>
  );
}

export type OrcamentoPageProps = {
  /** Avisa o esqueleto: 1 quando o nível é warn50/warn80, 0 nos demais casos. */
  onBadgeChange?: (count: number) => void;
  /**
   * Resumo já lido por quem monta a página; sem ele, a página lê o próprio
   * orçamento em GET /api/platform/ai-budget.
   */
  summary?: PlatformAiBudgetSummary | null;
};

/**
 * Página Orçamento de IA (somente conteúdo; o cabeçalho é do esqueleto).
 * Lê o orçamento quando nenhum resumo vem pronto e reporta o selo da
 * navegação uma vez por mudança de nível.
 */
export function OrcamentoPage({ onBadgeChange, summary: summaryProp }: OrcamentoPageProps) {
  const [ownSummary, setOwnSummary] = useState<PlatformAiBudgetSummary | null>(null);
  const [phase, setPhase] = useState<'loading' | 'failed' | 'loaded'>('loading');
  const [attempt, setAttempt] = useState(0);
  const fetchingOwn = summaryProp === undefined;

  useEffect(() => {
    if (!fetchingOwn) return;
    let active = true;
    setPhase('loading');
    void loadAiBudget().then((loaded) => {
      if (!active) return;
      if (loaded) {
        setOwnSummary(loaded);
        setPhase('loaded');
      } else {
        setPhase('failed');
      }
    });
    return () => {
      active = false;
    };
  }, [attempt, fetchingOwn]);

  const summary = fetchingOwn ? ownSummary : summaryProp;
  const loading = fetchingOwn && phase === 'loading';
  const badgeCount = aiBudgetBadgeCount(summary);
  const reportedRef = useRef<number | null>(null);

  useEffect(() => {
    if (loading || reportedRef.current === badgeCount) return;
    reportedRef.current = badgeCount;
    onBadgeChange?.(badgeCount);
  }, [badgeCount, loading, onBadgeChange]);

  return (
    <OrcamentoPageContent
      summary={summary}
      loading={loading}
      onRetry={fetchingOwn ? () => setAttempt((value) => value + 1) : undefined}
    />
  );
}
