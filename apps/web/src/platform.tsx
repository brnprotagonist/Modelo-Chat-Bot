import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import { CriarEmpresaModal } from './platform-empresa-criar.js';
import { EmpresaModais, type EmpresaModaisState } from './platform-empresa-modais.js';
import { EMPRESAS_PAGE_META, EmpresasPage, fetchPlatformTenants } from './platform-empresas.js';
import {
  FALHAS_PAGE_META,
  FalhasPage,
  badgeCountForFalhas,
  tenantsNeedingCheck,
} from './platform-falhas.js';
import {
  KAPSO_ACCOUNTS_PATH,
  KAPSO_PAGE_META,
  KapsoPage,
  countAvailableKapsoAccounts,
} from './platform-kapso.js';
import {
  AiBudgetNotice,
  ORCAMENTO_PAGE_META,
  OrcamentoPage,
  aiBudgetBadgeCount,
  loadAiBudget,
} from './platform-orcamento.js';
import { PlatformShell } from './platform-shell.js';
import type {
  PlatformAiBudgetSummary,
  PlatformKapsoAccount,
  PlatformNavBadge,
  PlatformPageKey,
  PlatformTenant,
  PlatformUser,
} from './platform-types.js';
import { panelHref } from './panel-base.js';
import { myAccountHash } from './profile-menu.js';

/** Mantido: o teste de isenção e quem importava do legado seguem importando daqui. */
export { billingExemptionView } from './platform-empresas.js';

/**
 * Administração da Pulso sobre o esqueleto novo: quatro páginas trocadas por
 * estado (sem hash novo, como o painel), selos vindos de cada página, o
 * aviso de orçamento lido à parte e os modais de empresa ligados às ações
 * da página Empresas. A assinatura é a mesma que `app.tsx` já montava.
 */

/** Título e subtítulo de cada página, para o cabeçalho do esqueleto. */
export const PLATFORM_PAGE_META: Record<PlatformPageKey, { title: string; subtitle: string }> = {
  empresas: EMPRESAS_PAGE_META,
  kapso: KAPSO_PAGE_META,
  falhas: FALHAS_PAGE_META,
  orcamento: ORCAMENTO_PAGE_META,
};

/** Título e subtítulo da página aberta no esqueleto. */
export function platformPageMeta(page: PlatformPageKey): { title: string; subtitle: string } {
  return PLATFORM_PAGE_META[page];
}

/**
 * Selo de uma página a partir da contagem que ela reporta: empresas com o
 * total que precisa de atenção em selo neutro, reserva Kapso sempre visível
 * (vermelha vazia, âmbar com uma), falhas em vermelho e orçamento com `!`
 * em âmbar. Contagem inválida ou zero (fora a Kapso) não mostra selo.
 */
export function platformNavBadge(page: PlatformPageKey, count: number): PlatformNavBadge | null {
  if (!Number.isFinite(count) || count < 0) return null;
  const total = Math.floor(count);
  switch (page) {
    case 'empresas':
      return total > 0 ? { label: String(total), title: 'Empresas que precisam de atenção' } : null;
    case 'kapso':
      return {
        label: String(total),
        ...(total === 0 ? { tone: 'danger' as const } : {}),
        ...(total === 1 ? { tone: 'warning' as const } : {}),
        title: 'Contas disponíveis',
      };
    case 'falhas':
      return total > 0 ? { label: String(total), tone: 'danger' } : null;
    case 'orcamento':
      return total > 0 ? { label: '!', tone: 'warning' } : null;
  }
}

/**
 * Leitura da reserva para o selo e para o aviso do radar, antes de a página
 * Contas Kapso ser aberta. Falha devolve `null`: sem número, sem selo e sem
 * aviso — a administração continua de pé (como o orçamento no legado).
 */
export async function loadKapsoFreeCount(): Promise<number | null> {
  try {
    const response = await apiFetch(KAPSO_ACCOUNTS_PATH);
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    return Array.isArray(body) ? countAvailableKapsoAccounts(body as PlatformKapsoAccount[]) : null;
  } catch {
    return null;
  }
}

/**
 * Contagem de Conexões com falha para o selo desde a abertura: empresas a
 * verificar mais registros de falha. Qualquer falha devolve `null` (sem selo)
 * e nunca derruba a página aberta.
 */
export async function loadFalhasBadgeCount(): Promise<number | null> {
  try {
    const [response, tenants] = await Promise.all([
      apiFetch('/api/platform/whatsapp-connection-failures'),
      fetchPlatformTenants(),
    ]);
    if (!response.ok) return null;
    const body = (await response.json()) as { failures?: unknown };
    if (!Array.isArray(body.failures)) return null;
    return badgeCountForFalhas(tenantsNeedingCheck(tenants).length, body.failures.length);
  } catch {
    return null;
  }
}

/** Contagem do selo de Orçamento de IA; sem leitura do orçamento, `null`. */
export async function loadOrcamentoBadgeCount(): Promise<number | null> {
  const summary = await loadAiBudget();
  return summary ? aiBudgetBadgeCount(summary) : null;
}

/** Texto sob "Plataforma no ar" na barra lateral; sem empresas, nada a dizer. */
export function platformStatusText(tenants: readonly PlatformTenant[]): string | undefined {
  if (tenants.length === 0) return undefined;
  const active = tenants.filter((tenant) => tenant.operationalStatus === 'ACTIVE').length;
  return `${active} de ${tenants.length} empresas ativas`;
}

export function PlatformPage({
  user,
  onEnterSupport,
  onSignOut,
}: {
  user: PlatformUser;
  onEnterSupport: (tenantId: string) => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [page, setPage] = useState<PlatformPageKey>('empresas');
  const [badgeCounts, setBadgeCounts] = useState<Partial<Record<PlatformPageKey, number>>>({});
  const [kapsoFreeCount, setKapsoFreeCount] = useState<number | null>(null);
  const [aiSummary, setAiSummary] = useState<PlatformAiBudgetSummary | null>(null);
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [modalState, setModalState] = useState<EmpresaModaisState | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // A lista daqui alimenta os modais (aviso de nome repetido) e o rodapé da
  // barra lateral; a página Empresas carrega a sua e mostra o próprio erro.
  const refreshTenants = useCallback(async () => {
    try {
      setTenants(await fetchPlatformTenants());
    } catch {
      // Sem a lista, os modais seguem sem o aviso de nome repetido.
    }
  }, []);

  useEffect(() => {
    void refreshTenants();
  }, [refreshTenants]);

  // Leitura separada: uma falha no orçamento não derruba a administração.
  useEffect(() => {
    let active = true;
    void loadAiBudget().then((summary) => {
      if (active) setAiSummary(summary);
    });
    return () => {
      active = false;
    };
  }, []);

  // A reserva Kapso alimenta o selo e o radar de Empresas desde a abertura.
  useEffect(() => {
    let active = true;
    void loadKapsoFreeCount().then((count) => {
      if (!active || count === null) return;
      setKapsoFreeCount(count);
      setBadgeCounts((current) => ({ ...current, kapso: count }));
    });
    return () => {
      active = false;
    };
  }, []);

  // Selos de Falhas e Orçamento também nascem na abertura, sem esperar a
  // visita à página; erro de contagem só esconde o selo, nunca quebra a tela.
  useEffect(() => {
    let active = true;
    void loadFalhasBadgeCount().then((count) => {
      if (active && count !== null) {
        setBadgeCounts((current) => ({ ...current, falhas: count }));
      }
    });
    void loadOrcamentoBadgeCount().then((count) => {
      if (active && count !== null) {
        setBadgeCounts((current) => ({ ...current, orcamento: count }));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  /** Depois de uma mudança nos modais ou na criação, as duas listas recarregam. */
  const handleChanged = useCallback(() => {
    setReloadKey((current) => current + 1);
    void refreshTenants();
  }, [refreshTenants]);

  /** Guarda a contagem de uma página; um selo com problema nunca quebra a tela. */
  const recordBadge = useCallback((target: PlatformPageKey, count: number) => {
    if (!Number.isFinite(count)) return;
    setBadgeCounts((current) =>
      current[target] === count ? current : { ...current, [target]: count },
    );
    if (target === 'kapso') setKapsoFreeCount(count);
  }, []);

  const onEmpresasBadge = useCallback(
    (count: number) => recordBadge('empresas', count),
    [recordBadge],
  );
  const onKapsoBadge = useCallback((count: number) => recordBadge('kapso', count), [recordBadge]);
  const onFalhasBadge = useCallback((count: number) => recordBadge('falhas', count), [recordBadge]);
  const onOrcamentoBadge = useCallback(
    (count: number) => recordBadge('orcamento', count),
    [recordBadge],
  );

  /** "Minha conta" do esqueleto é a mesma rota própria do painel (#minha-conta). */
  const openMyAccount = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.location.assign(panelHref(`/${myAccountHash}`));
  }, []);

  const badges: Partial<Record<PlatformPageKey, PlatformNavBadge | null>> = {
    empresas:
      badgeCounts.empresas === undefined
        ? null
        : platformNavBadge('empresas', badgeCounts.empresas),
    kapso:
      kapsoFreeCount !== null
        ? platformNavBadge('kapso', kapsoFreeCount)
        : badgeCounts.kapso === undefined
          ? null
          : platformNavBadge('kapso', badgeCounts.kapso),
    falhas:
      badgeCounts.falhas === undefined ? null : platformNavBadge('falhas', badgeCounts.falhas),
    orcamento:
      badgeCounts.orcamento === undefined
        ? null
        : platformNavBadge('orcamento', badgeCounts.orcamento),
  };

  const meta = platformPageMeta(page);

  return (
    <>
      <PlatformShell
        page={page}
        onNavigate={setPage}
        badges={badges}
        user={user}
        onOpenMyAccount={openMyAccount}
        onSignOut={onSignOut}
        title={meta.title}
        subtitle={meta.subtitle}
        statusText={platformStatusText(tenants)}
      >
        {page === 'empresas' ? (
          <EmpresasPage
            onEnterSupport={onEnterSupport}
            onOpenDetails={(tenant) => setModalState({ kind: 'details', tenant })}
            onOpenCompare={(compared) => setModalState({ kind: 'compare', tenants: compared })}
            onOpenCreate={() => setCreateOpen(true)}
            onRequestSuspend={(tenant) => setModalState({ kind: 'suspend', tenant })}
            onRequestExemption={(tenant) => setModalState({ kind: 'exemption', tenant })}
            onBadgeChange={onEmpresasBadge}
            onNavigate={setPage}
            kapsoFreeCount={kapsoFreeCount}
            budgetNotice={
              <AiBudgetNotice summary={aiSummary} onOpenBudget={() => setPage('orcamento')} />
            }
            reloadKey={reloadKey}
          />
        ) : page === 'kapso' ? (
          <KapsoPage onBadgeChange={onKapsoBadge} />
        ) : page === 'falhas' ? (
          <FalhasPage onBadgeChange={onFalhasBadge} />
        ) : (
          <OrcamentoPage onBadgeChange={onOrcamentoBadge} summary={aiSummary ?? undefined} />
        )}
      </PlatformShell>

      <EmpresaModais
        state={modalState}
        onClose={() => setModalState(null)}
        onChanged={handleChanged}
        onEnterSupport={onEnterSupport}
        tenants={tenants}
        onOpenDetails={(tenant) => setModalState({ kind: 'details', tenant })}
        onOpenCompare={(compared) => setModalState({ kind: 'compare', tenants: compared })}
        onRequestSuspend={(tenant) => setModalState({ kind: 'suspend', tenant })}
        onRequestExemption={(tenant) => setModalState({ kind: 'exemption', tenant })}
      />
      <CriarEmpresaModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => handleChanged()}
        existingNames={tenants.map((tenant) => tenant.name)}
      />
    </>
  );
}
