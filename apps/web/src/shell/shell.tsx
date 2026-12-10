import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { FirstSteps } from '../first-steps.js';
import { ProfileMenu } from '../profile-menu.js';
import {
  MOBILE_BAR_PAGES,
  isPageActive,
  navItemsFor,
  readMenuState,
  saveMenuState,
  type MenuState,
  type PanelPage,
} from './navigation.js';
import './shell.css';

const icons: Record<PanelPage, ReactNode> = {
  hoje: <path d="M4 11.5 12 4l8 7.5M6 10v9h12v-9M10 19v-5h4v5" />,
  conversas: <path d="M4 5h16v11H9l-5 4V5Zm4 4h8M8 12h5" />,
  pendencias: <path d="M12 4a5 5 0 0 0-5 5v4l-2 3h14l-2-3V9a5 5 0 0 0-5-5Zm-2 14a2 2 0 0 0 4 0" />,
  crm: <path d="M4 6h16M7 6v13m5-13v8m5-8v11M4 19h16" />,
  assistente: (
    <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Zm6 11 .8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14Z" />
  ),
  perfil: <path d="M4 20V7l8-3 8 3v13M9 20v-5h6v5M8 9h2m4 0h2" />,
};

function NavIcon({ page }: { page: PanelPage }) {
  return (
    <svg
      className="app-nav-icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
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
  const initials = companyName.trim().slice(0, 2).toUpperCase();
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
            strokeWidth="1.7"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m14 7-5 5 5 5" />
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
        <span className="app-sidebar-company-name">{companyName}</span>
      </div>

      <nav className="app-nav" aria-label="Navegação principal">
        {items.map((item) => {
          const active = isPageActive(page, item.page);
          return (
            <a
              key={item.page}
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
          <span className="status-dot" aria-hidden="true" />
          <span className="app-sidebar-status-copy">{whatsappStatus.text}</span>
        </div>
      ) : null}
    </aside>
  );
}

export function AppHeader({
  companyName,
  page,
  headerActions,
  user,
  onSignOut,
  onOpenProfile,
}: {
  companyName: string;
  page: PanelPage;
  headerActions?: ReactNode;
  user: { name: string | null; email: string };
  onSignOut: () => Promise<void>;
  onOpenProfile: () => void;
}) {
  return (
    <header className="app-header">
      <div className="company-heading">
        <img className="brand-mark company-mark" src="/pulso-mark.svg" alt="" aria-hidden="true" />
        <h1 title={companyName}>{companyName}</h1>
        <button
          className="icon-button secondary company-settings"
          type="button"
          aria-label="Perfil da empresa"
          title="Perfil da empresa"
          aria-pressed={page === 'perfil'}
          onClick={onOpenProfile}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <path d="m9 3-.6 2.5-2 .9L4 5.7 2 9l1.8 1.8v2.4L2 15l2 3.3 2.4-.7 2 .9L9 21h4l.6-2.5 2-.9 2.4.7 2-3.3-1.8-1.8v-2.4L20 9l-2-3.3-2.4.7-2-.9L13 3Z" />
            <circle cx="11" cy="12" r="3" />
          </svg>
        </button>
      </div>
      <div className="user-menu">
        {headerActions}
        <ProfileMenu user={user} onSignOut={onSignOut} />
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
  pendencyCount,
}: {
  page: PanelPage;
  crmEnabled: boolean;
  onNavigate: (page: PanelPage) => void;
  pendencyCount: number;
}) {
  const sheetLabelId = useId();
  const sheetRef = useRef<HTMLElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const restItems = useMemo(
    () => navItemsFor(crmEnabled).filter((item) => !MOBILE_BAR_PAGES.includes(item.page)),
    [crmEnabled],
  );
  const barItems = useMemo(
    () => navItemsFor(crmEnabled).filter((item) => MOBILE_BAR_PAGES.includes(item.page)),
    [crmEnabled],
  );

  useEffect(() => {
    if (!moreOpen) return;
    sheetRef.current?.querySelector<HTMLElement>('a, button')?.focus();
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
            <NavIcon page={item.page} />
            <span>{item.label}</span>
            {item.page === 'conversas' && pendencyCount > 0 ? (
              <span className="mobile-nav-badge" aria-hidden="true" data-badge={pendencyCount} />
            ) : null}
          </a>
        ))}
        <button
          ref={moreButtonRef}
          className={
            moreOpen || !barItems.some((item) => isPageActive(page, item.page))
              ? 'mobile-nav-item active'
              : 'mobile-nav-item'
          }
          type="button"
          aria-expanded={moreOpen}
          aria-controls={sheetLabelId}
          aria-current={
            !barItems.some((item) => isPageActive(page, item.page)) ? 'page' : undefined
          }
          onClick={() => setMoreOpen((current) => !current)}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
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
            aria-label="Mais opções"
            aria-modal="true"
            onClick={(event) => event.stopPropagation()}
          >
            {restItems.map((item) => (
              <a
                key={item.page}
                className={
                  isPageActive(page, item.page) ? 'mobile-more-item active' : 'mobile-more-item'
                }
                href={`#${item.page}`}
                aria-current={isPageActive(page, item.page) ? 'page' : undefined}
                onClick={(event) => navTo(event, item.page, go)}
              >
                <NavIcon page={item.page} />
                <span>{item.label}</span>
              </a>
            ))}
            <button className="secondary mobile-more-close" type="button" onClick={closeMore}>
              Fechar
            </button>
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
  onSignOut: () => Promise<void>;
  /** Pendências abertas na lista acionável; alimenta o selo do Atendimento. */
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
            page={page}
            headerActions={headerActions}
            user={user}
            onSignOut={onSignOut}
            onOpenProfile={() => onNavigate('perfil')}
          />
          {children}
        </div>
      </main>
      <MobileNavigation
        page={page}
        crmEnabled={crmEnabled}
        onNavigate={onNavigate}
        pendencyCount={pendencyCount}
      />
    </div>
  );
}
