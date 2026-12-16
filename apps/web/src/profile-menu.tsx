import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiFetch } from './api.js';
import { firstStepsReopenEvent, persistFirstStepsReopen } from './first-steps.js';
import { notificationsHash } from './notifications-client.js';
import { panelHref, panelPathname } from './panel-base.js';
import { tourReplayEvent } from './tour.js';

export const myAccountHash = '#minha-conta';

export async function signOutOfPanel() {
  const response = await apiFetch('/api/auth/sign-out', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) throw new Error('sign_out_failed');
}

/** Traços do mesmo conjunto do design, para o menu do perfil. */
const menuIcons: Record<string, ReactNode> = {
  building: (
    <>
      <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
      <path d="M16 9h2a2 2 0 0 1 2 2v10" />
      <path d="M8 7h4M8 11h4M8 15h4M2 21h20" />
    </>
  ),
  integrations: (
    <>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <path d="M14 4v4M8 10v4M16 16v4" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V4" />
      <path d="M5 4h11l-1.5 4L16 12H5" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4Z" />
      <path d="M10 21h4" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.9.6-1.5 1.1-1.5 2.2v.3" />
      <path d="M12 17h.01" />
    </>
  ),
  logout: (
    <>
      <path d="M15 4h4v16h-4" />
      <path d="M11 8l-4 4 4 4M7 12h9" />
    </>
  ),
};

function MenuIcon({ name }: { name: keyof typeof menuIcons }) {
  return (
    <svg
      className="profile-menu-icon"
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
      {menuIcons[name]}
    </svg>
  );
}

export function ProfileMenu({
  user,
  role,
  companyName,
  onSignOut,
}: {
  user: { name: string | null; email: string };
  role?: string;
  companyName?: string;
  onSignOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const displayName = user.name ?? user.email;
  const initials =
    user.name
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.slice(0, 1).toUpperCase())
      .join('') || displayName.slice(0, 1).toUpperCase();
  const subtitle = [role, companyName].filter(Boolean).join(' · ');

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  async function signOut() {
    setSigningOut(true);
    setError('');
    try {
      await onSignOut();
    } catch {
      setError('Não foi possível sair. Tente novamente.');
      setSigningOut(false);
    }
  }

  return (
    <div className="profile-menu" ref={containerRef}>
      <button
        className="profile-menu-trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Conta de ${displayName}`}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="avatar" aria-hidden="true">
          {initials}
        </span>
        <span className="profile-menu-identity">
          <strong>{displayName}</strong>
          {subtitle ? <span>{subtitle}</span> : null}
        </span>
        <span className="profile-menu-chevron desktop-only" aria-hidden="true">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {open ? (
        <div className="profile-menu-popover" role="menu" aria-label="Conta">
          <div className="profile-menu-head">
            <strong>{displayName}</strong>
            {subtitle ? <span>{subtitle}</span> : null}
          </div>
          <a
            className="profile-menu-item"
            role="menuitem"
            href={panelHref('/#perfil')}
            onClick={() => setOpen(false)}
          >
            <MenuIcon name="building" />
            Perfil da empresa
          </a>
          {/* A mesma aba do Perfil, inclusive no celular: o dono conecta o
              Google Agenda sem passar pelo computador (#519). */}
          <a
            className="profile-menu-item"
            role="menuitem"
            href={panelHref('/#perfil/integracoes')}
            onClick={() => setOpen(false)}
          >
            <MenuIcon name="integrations" />
            Integrações
          </a>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              // Rota própria do painel: de /ligar-ia ou /conectar/retorno,
              // trocar só o hash não sai da tela de configuração.
              window.location.assign(panelHref(`/${myAccountHash}`));
              setOpen(false);
            }}
          >
            <MenuIcon name="user" />
            Minha conta
          </button>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              window.location.assign(panelHref(`/${notificationsHash}`));
              setOpen(false);
            }}
          >
            <MenuIcon name="bell" />
            Ativar notificações
          </button>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new Event(tourReplayEvent));
            }}
          >
            <MenuIcon name="help" />
            Rever o tour
          </button>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              window.dispatchEvent(new Event(firstStepsReopenEvent));
              setOpen(false);
              if (panelPathname() !== '/' || window.location.hash !== '#hoje') {
                // Sair desta página recarrega o painel e o evento acima se
                // perde; o marco na sessão reabre a lista na montagem seguinte.
                if (panelPathname() !== '/') persistFirstStepsReopen();
                window.location.assign(panelHref('/#hoje'));
              }
            }}
          >
            <MenuIcon name="flag" />
            Primeiros passos
          </button>
          <span className="profile-menu-sep" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            disabled={signingOut}
            onClick={() => void signOut()}
          >
            <MenuIcon name="logout" />
            {signingOut ? 'Saindo…' : 'Sair da conta'}
          </button>
          {error ? (
            <span className="profile-menu-error" role="alert">
              {error}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
