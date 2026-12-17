import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  PlatformPageKey,
  PlatformShellProps,
  PlatformUser,
} from './platform-types.js';
import './platform.css';

/**
 * Esqueleto da administração da Pulso: barra lateral recolhível, cabeçalho
 * com o menu do perfil e navegação inferior no celular. As classes vêm de
 * `platform.css`, sempre sob `.platform-admin`; a navegação é por estado
 * (`onNavigate`), sem hash novo, como no painel da empresa.
 */

/** Chave da preferência "menu recolhido" no navegador. */
export const PLATFORM_SIDEBAR_STORAGE_KEY = 'pulso.platform.sidebar';

export type PlatformSidebarState = 'expanded' | 'collapsed';

type SidebarStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultSidebarStorage(): SidebarStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Lê o estado do menu; qualquer falha mantém o menu aberto. */
export function readPlatformSidebarState(
  storage?: SidebarStorage | null,
): PlatformSidebarState {
  const store = storage ?? defaultSidebarStorage();
  if (!store) return 'expanded';
  try {
    return store.getItem(PLATFORM_SIDEBAR_STORAGE_KEY) === 'collapsed'
      ? 'collapsed'
      : 'expanded';
  } catch {
    return 'expanded';
  }
}

/** Grava o estado do menu, para a próxima visita abrir igual. */
export function savePlatformSidebarState(
  state: PlatformSidebarState,
  storage?: SidebarStorage | null,
): void {
  const store = storage ?? defaultSidebarStorage();
  if (!store) return;
  try {
    store.setItem(PLATFORM_SIDEBAR_STORAGE_KEY, state);
  } catch {
    // Navegador sem armazenamento (modo privado restrito): o menu só não lembra.
  }
}

/** Iniciais do avatar: primeira letra do primeiro e do último nome. */
export function platformInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Nome que o cabeçalho mostra: o nome da conta ou, sem ele, o e-mail. */
export function platformDisplayName(user: PlatformUser): string {
  const name = user.name?.trim();
  return name ? name : user.email;
}

/** Subtítulo do perfil: o e-mail de quem tem nome; sem nome, a função. */
function platformProfileSubtitle(user: PlatformUser): string {
  return user.name?.trim() ? user.email : 'Suporte';
}

export type PlatformNavItem = {
  key: PlatformPageKey;
  label: string;
  /** Primeira palavra do rótulo, como na barra inferior do celular. */
  shortLabel: string;
  icon: PlatformShellIconName;
};

/** Os quatro itens da navegação, na ordem do desenho. */
export const platformNavItems: readonly PlatformNavItem[] = [
  { key: 'empresas', label: 'Empresas', shortLabel: 'Empresas', icon: 'building' },
  { key: 'kapso', label: 'Contas Kapso', shortLabel: 'Contas', icon: 'whatsapp' },
  { key: 'falhas', label: 'Conexões com falha', shortLabel: 'Conexões', icon: 'alert' },
  { key: 'orcamento', label: 'Orçamento de IA', shortLabel: 'Orçamento', icon: 'money' },
];

type PlatformShellIconName =
  | 'building'
  | 'whatsapp'
  | 'alert'
  | 'money'
  | 'shield'
  | 'chevL'
  | 'chevD'
  | 'user'
  | 'logout';

/** Traços do mesmo conjunto do desenho, para o esqueleto da administração. */
const shellIcons: Record<PlatformShellIconName, ReactNode> = {
  building: (
    <>
      <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
      <path d="M16 9h2a2 2 0 0 1 2 2v10" />
      <path d="M8 7h4M8 11h4M8 15h4M2 21h20" />
    </>
  ),
  whatsapp: (
    <>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
      <path d="M9 9.2c0 3.2 2.6 5.8 5.8 5.8l1-1.6-2-1-1 1a3.6 3.6 0 0 1-2.2-2.2l1-1-1-2Z" />
    </>
  ),
  alert: (
    <>
      <path d="M12 3 2 21h20Z" />
      <path d="M12 10v5M12 18h.01" />
    </>
  ),
  money: (
    <>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  shield: <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z" />,
  chevL: <path d="m15 18-6-6 6-6" />,
  chevD: <path d="m6 9 6 6 6-6" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  logout: (
    <>
      <path d="M15 4h4v16h-4" />
      <path d="M10 8l-4 4 4 4M6 12h10" />
    </>
  ),
};

/** Ícone decorativo do esqueleto; o texto ao lado dá o sentido. */
function ShellIcon({ name }: { name: PlatformShellIconName }) {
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
      {shellIcons[name]}
    </svg>
  );
}

/**
 * Popover do perfil (D8): só "Minha conta" e "Sair da conta". Componente sem
 * estado próprio; quem abre, fecha e devolve o foco é o `PlatformShell`.
 */
export function PlatformProfilePopover({
  user,
  onOpenMyAccount,
  onSignOut,
  onKeyDown,
}: {
  user: PlatformUser;
  onOpenMyAccount: () => void;
  onSignOut: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      className="pa-popover"
      id="pa-profile-menu"
      role="menu"
      aria-label="Conta"
      style={{ top: 'calc(100% + 8px)', right: 0 }}
      onKeyDown={onKeyDown}
    >
      <div className="pa-popover-head">
        <strong>{platformDisplayName(user)}</strong>
        <span>{platformProfileSubtitle(user)}</span>
      </div>
      <button
        type="button"
        role="menuitem"
        className="pa-popover-item"
        onClick={() => onOpenMyAccount()}
      >
        <ShellIcon name="user" />
        Minha conta
      </button>
      <button
        type="button"
        role="menuitem"
        className="pa-popover-item"
        data-tone="danger"
        onClick={() => onSignOut()}
      >
        <ShellIcon name="logout" />
        Sair da conta
      </button>
    </div>
  );
}

export function PlatformShell({
  page,
  onNavigate,
  badges,
  user,
  onOpenMyAccount,
  onSignOut,
  title,
  subtitle,
  actions,
  statusText,
  children,
}: PlatformShellProps) {
  const [menuState, setMenuState] = useState<PlatformSidebarState>(() =>
    readPlatformSidebarState(),
  );
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const displayName = platformDisplayName(user);
  const expanded = menuState === 'expanded';

  function toggleMenu() {
    const next = expanded ? 'collapsed' : 'expanded';
    setMenuState(next);
    savePlatformSidebarState(next);
  }

  /** Os itens são links como no painel, mas quem navega é o estado da página. */
  function handleNavigate(event: React.MouseEvent, key: PlatformPageKey) {
    event.preventDefault();
    onNavigate(key);
  }

  function closeProfile() {
    setProfileOpen(false);
  }

  function handleOpenMyAccount() {
    closeProfile();
    onOpenMyAccount();
  }

  function handleSignOut() {
    closeProfile();
    void Promise.resolve()
      .then(() => onSignOut())
      .catch(() => undefined);
  }

  /** Seta move o foco entre os itens do menu aberto, como num menu nativo. */
  function handleProfileKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    const items = Array.from(
      profileRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown')
      next = current < 0 ? 0 : (current + 1) % items.length;
    else next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  useEffect(() => {
    if (!profileOpen) return;
    // Abrir o menu leva o foco ao primeiro item; Esc fecha e devolve o foco.
    profileRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setProfileOpen(false);
      triggerRef.current?.focus();
    };
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!profileRef.current?.contains(event.target as Node)) setProfileOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      document.removeEventListener('mousedown', closeOnOutsideClick);
    };
  }, [profileOpen]);

  return (
    <div className="platform-admin pa-shell" data-menu={menuState}>
      <a className="pa-skip-link" href="#pa-main">
        Pular para o conteúdo
      </a>

      <aside className="pa-sidebar" aria-label="Menu principal">
        <div className="pa-sidebar-top">
          <a
            className="pa-sidebar-brand"
            href="#empresas"
            aria-label="Pulso, Administração"
            onClick={(event) => handleNavigate(event, 'empresas')}
          >
            <img
              className="pa-wordmark"
              src="/pulso-wordmark-light.svg"
              alt="Pulso"
              width={92}
              height={15}
            />
            <img
              className="pa-brand-mark"
              src="/pulso-mark.svg"
              alt=""
              width={30}
              height={30}
            />
          </a>
          <button
            type="button"
            className="pa-icon-button pa-sidebar-collapse"
            aria-label={expanded ? 'Recolher o menu' : 'Abrir o menu'}
            aria-expanded={expanded}
            onClick={toggleMenu}
          >
            <ShellIcon name="chevL" />
          </button>
        </div>

        <div className="pa-sidebar-company" title="Administração">
          <span className="pa-company-avatar" aria-hidden="true">
            <ShellIcon name="shield" />
          </span>
          <span className="pa-sidebar-company-name">
            <strong>Administração</strong>
            <span>Equipe Pulso</span>
          </span>
        </div>

        <nav className="pa-nav" aria-label="Páginas">
          {platformNavItems.map((item) => {
            const badge = badges?.[item.key];
            return (
              <a
                key={item.key}
                className="pa-nav-item"
                href={`#${item.key}`}
                title={item.label}
                aria-current={page === item.key ? 'page' : undefined}
                onClick={(event) => handleNavigate(event, item.key)}
              >
                <ShellIcon name={item.icon} />
                <span className="pa-nav-label">{item.label}</span>
                {badge ? (
                  <span className="pa-nav-count" data-tone={badge.tone} title={badge.title}>
                    {badge.label}
                  </span>
                ) : null}
              </a>
            );
          })}
        </nav>

        <div className="pa-sidebar-status">
          <span className="pa-live-pulse" aria-hidden="true" />
          <div className="pa-sidebar-status-copy">
            <strong>Plataforma no ar</strong>
            {statusText ? statusText : null}
          </div>
        </div>
      </aside>

      <div className="pa-main">
        <div className="pa-main-inner">
          <header className="pa-header">
            <div className="pa-company-heading">
              <img
                className="pa-brand-mark"
                src="/pulso-mark.svg"
                alt=""
                width={28}
                height={28}
              />
              <strong className="pa-heading-name">Pulso</strong>
              <span className="pa-admin-badge">
                <ShellIcon name="shield" />
                Administração
              </span>
            </div>
            <div className="pa-header-actions">
              <div ref={profileRef} style={{ position: 'relative' }}>
                <button
                  ref={triggerRef}
                  type="button"
                  className="pa-profile-trigger"
                  aria-haspopup="menu"
                  aria-expanded={profileOpen}
                  aria-controls="pa-profile-menu"
                  aria-label="Menu do perfil"
                  onClick={() => setProfileOpen((current) => !current)}
                >
                  <span className="pa-avatar" aria-hidden="true">
                    {platformInitials(displayName)}
                  </span>
                  <span className="pa-profile-identity">
                    <strong>{displayName}</strong>
                    <span>{platformProfileSubtitle(user)}</span>
                  </span>
                  <span className="pa-desktop-only" aria-hidden="true">
                    <ShellIcon name="chevD" />
                  </span>
                </button>
                {profileOpen ? (
                  <PlatformProfilePopover
                    user={user}
                    onOpenMyAccount={handleOpenMyAccount}
                    onSignOut={handleSignOut}
                    onKeyDown={handleProfileKeyDown}
                  />
                ) : null}
              </div>
            </div>
          </header>

          <main id="pa-main" tabIndex={-1}>
            <div className="pa-page-head">
              <div className="pa-page-copy">
                <h1 className="pa-page-title">{title}</h1>
                {subtitle ? <p className="pa-page-description">{subtitle}</p> : null}
              </div>
              {actions ? <div className="pa-page-actions">{actions}</div> : null}
            </div>
            {children}
          </main>
        </div>
      </div>

      <nav className="pa-mobile-navigation" aria-label="Navegação">
        {platformNavItems.map((item) => {
          const badge = badges?.[item.key];
          return (
            <a
              key={item.key}
              className="pa-mobile-nav-item"
              href={`#${item.key}`}
              title={item.label}
              aria-current={page === item.key ? 'page' : undefined}
              onClick={(event) => handleNavigate(event, item.key)}
            >
              <ShellIcon name={item.icon} />
              <span>{item.shortLabel}</span>
              {item.key === 'falhas' && badge ? (
                <span className="pa-mobile-nav-badge">{badge.label}</span>
              ) : null}
            </a>
          );
        })}
      </nav>
    </div>
  );
}
