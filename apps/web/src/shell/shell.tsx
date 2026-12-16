import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { FirstSteps, firstStepsIncomplete, getLoadedFirstStepsProgress } from '../first-steps.js';
import { notificationsHash } from '../notifications-client.js';
import { panelHref } from '../panel-base.js';
import { ProfileMenu } from '../profile-menu.js';
import { inputModality } from '../ui/popup.js';
import { tourReplayEvent } from '../tour.js';
import {
  ATTENDANCE_SUBITEMS,
  MOBILE_BAR_PAGES,
  isPageActive,
  navItemsFor,
  readMenuState,
  saveMenuState,
  type MenuState,
  type PanelPage,
} from './navigation.js';
import './shell.css';

/** Os traços são os mesmos do design (`ICON` em docs/design/claude-design-20261210). */
const icons: Record<PanelPage, ReactNode> = {
  hoje: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20h14V9.5" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  conversas: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />,
  pendencias: (
    <>
      <path d="M12 3 2 21h20Z" />
      <path d="M12 10v5M12 18h.01" />
    </>
  ),
  crm: (
    <>
      <rect x="3" y="4" width="5" height="16" rx="1.5" />
      <rect x="10" y="4" width="5" height="10" rx="1.5" />
      <rect x="17" y="4" width="4" height="13" rx="1.5" />
    </>
  ),
  assistente: (
    <>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z" />
      <path d="M19 15l.7 1.8L21.5 18l-1.8.7L19 20.5l-.7-1.8-1.8-.7 1.8-.7Z" />
    </>
  ),
  perfil: (
    <>
      <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
      <path d="M16 9h2a2 2 0 0 1 2 2v10" />
      <path d="M8 7h4M8 11h4M8 15h4M2 21h20" />
    </>
  ),
};

export function NavIcon({ page, size = 19 }: { page: PanelPage; size?: number }) {
  return (
    <svg
      className="app-nav-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {icons[page]}
    </svg>
  );
}

function navTo(
  event: MouseEvent<HTMLAnchorElement>,
  page: PanelPage,
  onNavigate: (p: PanelPage) => void,
) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  onNavigate(page);
}

export type WhatsAppFooterStatus = {
  tone: 'success' | 'warning' | 'danger' | 'neutral';
  text: string;
};

/**
 * Menu lateral do computador. Recolhido mostra só os ícones; o estado é
 * salvo no navegador por `AppShell`.
 */
export function SideMenu({
  page,
  crmEnabled,
  menuState,
  onToggleMenu,
  onNavigate,
  companyName,
  whatsappStatus,
  pendencyCount,
}: {
  page: PanelPage;
  crmEnabled: boolean;
  menuState: MenuState;
  onToggleMenu: () => void;
  onNavigate: (page: PanelPage) => void;
  companyName: string;
  whatsappStatus: WhatsAppFooterStatus | null;
  pendencyCount: number;
}) {
  const items = navItemsFor(crmEnabled);
  const initials =
    companyName
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '—';
  const [statusLabel, ...statusDetail] = whatsappStatus ? whatsappStatus.text.split(' · ') : [];
  return (
    <aside
      className="app-sidebar"
      id="app-sidebar"
      data-menu={menuState}
      aria-label="Menu do painel"
    >
      <div className="app-sidebar-top">
        <a
          className="app-sidebar-brand"
          href="#hoje"
          aria-label={`Pulso · ${companyName}`}
          onClick={(event) => navTo(event, 'hoje', onNavigate)}
        >
          <img
            className="brand-logo brand-logo-sidebar"
            src="/pulso-wordmark-light.svg"
            alt="Pulso"
          />
          <img
            className="brand-mark app-sidebar-mark"
            src="/pulso-mark.svg"
            alt=""
            aria-hidden="true"
          />
        </a>
        <button
          className="app-sidebar-collapse"
          type="button"
          aria-expanded={menuState === 'expanded'}
          aria-controls="app-sidebar"
          title={menuState === 'expanded' ? 'Recolher menu' : 'Expandir menu'}
          onClick={onToggleMenu}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span className="sr-only">
            {menuState === 'expanded' ? 'Recolher menu' : 'Expandir menu'}
          </span>
        </button>
      </div>

      <div className="app-sidebar-company" title={companyName}>
        <span className="app-sidebar-company-avatar" aria-hidden="true">
          {initials}
        </span>
        <span className="app-sidebar-company-name">
          <strong>{companyName}</strong>
        </span>
      </div>

      <nav className="app-nav" aria-label="Navegação principal">
        {items.map((item) => {
          const active = isPageActive(page, item.page);
          return (
            <div className="app-nav-entry" key={item.page}>
              <a
                className={active ? 'app-nav-item active' : 'app-nav-item'}
                href={`#${item.page}`}
                aria-current={active ? 'page' : undefined}
                title={item.label}
                onClick={(event) => navTo(event, item.page, onNavigate)}
              >
                <NavIcon page={item.page} />
                <span className="app-nav-label">{item.label}</span>
                {/* O contador é o mesmo da Hoje e da aba Pendências. O número é
                    desenhado do atributo no CSS, dentro de um `aria-hidden`,
                    para não entrar no texto nem no nome acessível do link: ele
                    continua se chamando "Atendimento". */}
                {item.page === 'conversas' && pendencyCount > 0 ? (
                  <span
                    className="app-nav-badge"
                    aria-hidden="true"
                    data-badge={pendencyCount}
                    data-testid="nav-pendency-count"
                  />
                ) : null}
              </a>
              {item.page === 'conversas' ? (
                <div className="app-nav-sub">
                  {ATTENDANCE_SUBITEMS.map((sub) => {
                    const subActive = page === sub.page;
                    return (
                      <a
                        key={sub.page}
                        className="app-nav-item"
                        href={`#${sub.page}`}
                        aria-current={subActive ? 'page' : undefined}
                        onClick={(event) => navTo(event, sub.page, onNavigate)}
                      >
                        <span className="app-nav-label">{sub.label}</span>
                        {sub.page === 'pendencias' && pendencyCount > 0 ? (
                          <span
                            className="count-badge"
                            data-tone="soft"
                            aria-hidden="true"
                            data-badge={pendencyCount}
                          />
                        ) : null}
                      </a>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>

      <div className="app-sidebar-steps" data-slot="primeiros-passos">
        <FirstSteps variant="sidebar" />
      </div>

      {whatsappStatus ? (
        <div
          className="app-sidebar-status"
          data-tone={whatsappStatus.tone}
          data-testid="whatsapp-footer"
        >
          <span
            className={whatsappStatus.tone === 'success' ? 'app-status-pulse' : 'app-status-dot'}
            aria-hidden="true"
          />
          <span className="app-sidebar-status-copy">
            <strong>{statusLabel}</strong>
            {statusDetail.length ? statusDetail.join(' · ') : null}
          </span>
        </div>
      ) : null}
    </aside>
  );
}

export function AppHeader({
  companyName,
  headerActions,
  user,
  userRole,
  pendencyCount,
  onSignOut,
  onResolvePending,
}: {
  companyName: string;
  headerActions?: ReactNode;
  user: { name: string | null; email: string };
  userRole?: string;
  pendencyCount: number;
  onSignOut: () => Promise<void>;
  onResolvePending: () => void;
}) {
  return (
    <header className="app-header">
      <div className="company-heading">
        <img className="brand-mark company-mark" src="/pulso-mark.svg" alt="" aria-hidden="true" />
        <h1 title={companyName}>{companyName}</h1>
      </div>
      <div className="header-actions">
        {headerActions}
        {pendencyCount > 0 ? (
          <button
            className="waiting-pill"
            type="button"
            onClick={onResolvePending}
            aria-label={`${pendencyCount} ${pendencyCount === 1 ? 'cliente esperando' : 'clientes esperando'} você. Resolver`}
          >
            <span className="attn-dot" aria-hidden="true" />
            <span>
              <span className="tnum">{pendencyCount}</span>{' '}
              <span className="long">
                {pendencyCount === 1 ? 'cliente esperando' : 'clientes esperando'}
              </span>
              <span className="mobile-only"> esperando</span>
            </span>
            <span className="go">
              Resolver
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14m-6-6 6 6-6 6" />
              </svg>
            </span>
          </button>
        ) : null}
        <ProfileMenu user={user} role={userRole} companyName={companyName} onSignOut={onSignOut} />
      </div>
    </header>
  );
}

/**
 * Barra inferior do celular. `Mais` abre a folha com as páginas que não
 * cabem na barra; todas as páginas ficam a um toque.
 */
export function MobileNavigation({
  page,
  crmEnabled,
  onNavigate,
  onSignOut,
  pendencyCount,
}: {
  page: PanelPage;
  crmEnabled: boolean;
  onNavigate: (page: PanelPage) => void;
  onSignOut: () => Promise<void>;
  pendencyCount: number;
}) {
  const sheetLabelId = useId();
  const sheetRef = useRef<HTMLElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  // No celular a lista dos Primeiros passos só existe como cartão na Hoje;
  // a folha "Mais" aponta para lá enquanto o tutorial não termina. O estado
  // vem do progresso que o painel já carregou — nada de uma segunda leitura.
  const [showFirstSteps, setShowFirstSteps] = useState(false);
  useEffect(() => {
    if (moreOpen) setShowFirstSteps(firstStepsIncomplete(getLoadedFirstStepsProgress()));
  }, [moreOpen]);
  const barItems = useMemo(
    () => navItemsFor(crmEnabled).filter((item) => MOBILE_BAR_PAGES.includes(item.page)),
    [crmEnabled],
  );

  useEffect(() => {
    if (!moreOpen) return;
    // Teclado entra pelo primeiro item (com anel); toque abre sem anel.
    if (inputModality() === 'keyboard') {
      sheetRef.current?.querySelector<HTMLElement>('.mobile-more-item')?.focus();
    } else {
      sheetRef.current?.focus();
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMoreOpen(false);
        moreButtonRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = sheetRef.current?.querySelectorAll<HTMLElement>('a, button');
      if (!items?.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const inside = sheetRef.current?.contains(document.activeElement) ?? false;
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const closeMore = () => {
    setMoreOpen(false);
    moreButtonRef.current?.focus();
  };

  const go = (next: PanelPage) => {
    setMoreOpen(false);
    onNavigate(next);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.app-main')?.focus();
    });
  };

  const openTour = () => {
    setMoreOpen(false);
    window.dispatchEvent(new Event(tourReplayEvent));
  };

  const leaveAccount = () => {
    setSignOutError('');
    setSigningOut(true);
    void onSignOut()
      .then(() => setMoreOpen(false))
      .catch(() => setSignOutError('Não foi possível sair. Tente novamente.'))
      .finally(() => setSigningOut(false));
  };

  const barActive = barItems.some((item) => isPageActive(page, item.page));

  return (
    <>
      <nav className="mobile-navigation" aria-label="Navegação mobile">
        {barItems.map((item) => (
          <a
            key={item.page}
            className={isPageActive(page, item.page) ? 'mobile-nav-item active' : 'mobile-nav-item'}
            href={`#${item.page}`}
            aria-current={isPageActive(page, item.page) ? 'page' : undefined}
            onClick={(event) => navTo(event, item.page, onNavigate)}
          >
            <NavIcon page={item.page} size={22} />
            <span>{item.short ?? item.label}</span>
            {item.page === 'conversas' && pendencyCount > 0 ? (
              <span className="mobile-nav-badge" aria-hidden="true" data-badge={pendencyCount} />
            ) : null}
          </a>
        ))}
        <button
          ref={moreButtonRef}
          className={moreOpen || !barActive ? 'mobile-nav-item active' : 'mobile-nav-item'}
          type="button"
          aria-expanded={moreOpen}
          aria-controls={sheetLabelId}
          aria-current={!barActive ? 'page' : undefined}
          onClick={() => setMoreOpen((current) => !current)}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="4" y="4" width="6" height="6" rx="1.5" />
            <rect x="14" y="4" width="6" height="6" rx="1.5" />
            <rect x="4" y="14" width="6" height="6" rx="1.5" />
            <rect x="14" y="14" width="6" height="6" rx="1.5" />
          </svg>
          <span>Mais</span>
        </button>
      </nav>
      {moreOpen ? (
        <div className="mobile-more-backdrop" onClick={closeMore}>
          <section
            ref={sheetRef}
            className="mobile-more"
            id={sheetLabelId}
            role="dialog"
            tabIndex={-1}
            aria-label="Mais opções"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="mobile-more-head">
              <h2>Mais</h2>
              <button
                className="mobile-more-close"
                type="button"
                aria-label="Fechar"
                onClick={closeMore}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
                <span className="sr-only">Fechar</span>
              </button>
            </header>
            <div className="mobile-more-list">
              {showFirstSteps ? (
                <a
                  className={
                    isPageActive(page, 'hoje') ? 'mobile-more-item active' : 'mobile-more-item'
                  }
                  href="#hoje"
                  aria-current={isPageActive(page, 'hoje') ? 'page' : undefined}
                  data-testid="mobile-more-first-steps"
                  onClick={(event) => navTo(event, 'hoje', go)}
                >
                  <svg
                    width="19"
                    height="19"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m3.5 6 1.6 1.6L8 4.7" />
                    <path d="M11 6h10M11 12h10M11 18h10" />
                    <path d="m3.5 12 1.6 1.6L8 10.7M3.5 18l1.6 1.6L8 16.7" />
                  </svg>
                  <span>Primeiros passos</span>
                </a>
              ) : null}
              <a
                className={
                  isPageActive(page, 'perfil') ? 'mobile-more-item active' : 'mobile-more-item'
                }
                href="#perfil"
                aria-current={isPageActive(page, 'perfil') ? 'page' : undefined}
                onClick={(event) => navTo(event, 'perfil', go)}
              >
                <NavIcon page="perfil" size={19} />
                <span>Perfil da empresa</span>
              </a>
              {/* Aba Integrações do Perfil: no celular o dono conecta o Google
                  Agenda direto da folha "Mais" (#519). */}
              <a
                className="mobile-more-item"
                href={panelHref('/#perfil/integracoes')}
                onClick={closeMore}
              >
                <svg
                  width="19"
                  height="19"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
                  <path d="M14 4v4M8 10v4M16 16v4" />
                </svg>
                <span>Integrações</span>
              </a>
              <a className="mobile-more-item" href={notificationsHash} onClick={closeMore}>
                <svg
                  width="19"
                  height="19"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4Z" />
                  <path d="M10 21h4" />
                </svg>
                <span>Ativar notificações</span>
              </a>
              <button className="mobile-more-item" type="button" onClick={openTour}>
                <svg
                  width="19"
                  height="19"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.9.6-1.5 1.1-1.5 2.2v.3" />
                  <path d="M12 17h.01" />
                </svg>
                <span>Fazer o tour</span>
              </button>
              <button
                className="mobile-more-item"
                type="button"
                disabled={signingOut}
                onClick={leaveAccount}
              >
                <svg
                  width="19"
                  height="19"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 4h4v16h-4" />
                  <path d="M11 8l-4 4 4 4M7 12h9" />
                </svg>
                <span>{signingOut ? 'Saindo…' : 'Sair'}</span>
              </button>
              {signOutError ? (
                <p className="mobile-more-error" role="alert">
                  {signOutError}
                </p>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}

/**
 * Estrutura do painel da empresa: menu lateral recolhível, cabeçalho curto,
 * conteúdo na largura toda e barra inferior no celular.
 */
export function AppShell({
  page,
  onNavigate,
  companyName,
  crmEnabled,
  whatsappStatus,
  headerActions,
  banners,
  user,
  userRole,
  onSignOut,
  pendencyCount = 0,
  children,
}: {
  page: PanelPage;
  onNavigate: (page: PanelPage) => void;
  companyName: string;
  crmEnabled: boolean;
  whatsappStatus: WhatsAppFooterStatus | null;
  headerActions?: ReactNode;
  banners?: ReactNode;
  user: { name: string | null; email: string };
  userRole?: string;
  onSignOut: () => Promise<void>;
  /** Pendências abertas na lista acionável; alimenta o selo e a pílula do topo. */
  pendencyCount?: number;
  children: ReactNode;
}) {
  const [menuState, setMenuState] = useState<MenuState>(readMenuState);

  useEffect(() => {
    saveMenuState(menuState);
  }, [menuState]);

  return (
    <div className="app-shell" data-menu={menuState}>
      <SideMenu
        page={page}
        crmEnabled={crmEnabled}
        menuState={menuState}
        onToggleMenu={() =>
          setMenuState((current) => (current === 'expanded' ? 'collapsed' : 'expanded'))
        }
        onNavigate={onNavigate}
        companyName={companyName}
        whatsappStatus={whatsappStatus}
        pendencyCount={pendencyCount}
      />
      <main className="app-main" id={page} tabIndex={-1}>
        <div className="app-main-inner">
          <div className="app-banners">{banners}</div>
          <AppHeader
            companyName={companyName}
            headerActions={headerActions}
            user={user}
            userRole={userRole}
            pendencyCount={pendencyCount}
            onSignOut={onSignOut}
            onResolvePending={() => onNavigate('pendencias')}
          />
          {children}
        </div>
      </main>
      <MobileNavigation
        page={page}
        crmEnabled={crmEnabled}
        onNavigate={onNavigate}
        onSignOut={onSignOut}
        pendencyCount={pendencyCount}
      />
    </div>
  );
}
