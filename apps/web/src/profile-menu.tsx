import { useEffect, useRef, useState } from 'react';
import { apiFetch } from './api.js';
import { firstStepsReopenEvent } from './first-steps.js';
import { notificationsHash } from './notifications-client.js';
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

export function ProfileMenu({
  user,
  role,
  onSignOut,
}: {
  user: { name: string | null; email: string };
  role?: string;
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
          {role ? <span>{role}</span> : null}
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
          <p className="profile-menu-email">{user.email}</p>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            autoFocus
            onClick={() => {
              window.dispatchEvent(new Event(firstStepsReopenEvent));
              setOpen(false);
              if (window.location.hash !== '#hoje') window.location.hash = '#hoje';
            }}
          >
            Primeiros passos
          </button>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              window.location.hash = myAccountHash;
              setOpen(false);
            }}
          >
            Minha conta
          </button>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            onClick={() => {
              window.location.hash = notificationsHash;
              setOpen(false);
            }}
          >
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
            Rever o tour
          </button>
          <span className="profile-menu-sep" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="profile-menu-item"
            disabled={signingOut}
            onClick={() => void signOut()}
          >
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
