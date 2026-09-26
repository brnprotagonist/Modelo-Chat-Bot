const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';
const supportKey = 'pulso-support-tenant';
export const sessionExpiredEvent = 'pulso:session-expired';

let sessionGeneration = 0;

export function getSessionGeneration() {
  return sessionGeneration;
}

export function advanceSessionGeneration() {
  sessionGeneration += 1;
  return sessionGeneration;
}

type ApiRequestContext = {
  supportTenantId?: string | null;
};

function getSupportTenantId() {
  return window.sessionStorage.getItem(supportKey);
}

export function setSupportTenantId(value: string | null) {
  if (value) window.sessionStorage.setItem(supportKey, value);
  else window.sessionStorage.removeItem(supportKey);
}

function carriesTenantContext(path: string) {
  return (
    path.startsWith('/api/') &&
    !path.startsWith('/api/auth/') &&
    !path.startsWith('/api/platform/') &&
    !path.startsWith('/api/invitations/')
  );
}

function requiresAuthenticatedSession(path: string) {
  return (
    path.startsWith('/api/') &&
    !path.startsWith('/api/auth/') &&
    !path.startsWith('/api/invitations/')
  );
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  context: ApiRequestContext = {},
) {
  const requestGeneration = getSessionGeneration();
  const headers = new Headers(init.headers);
  const supportTenantId =
    context.supportTenantId === undefined ? getSupportTenantId() : context.supportTenantId;
  if (supportTenantId && carriesTenantContext(path)) {
    headers.set('x-pulso-support-tenant', supportTenantId);
  } else if (context.supportTenantId === null) {
    headers.delete('x-pulso-support-tenant');
  }
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers,
    credentials: 'include',
    cache: init.cache ?? 'no-store',
  });
  if (response.status === 401 && requiresAuthenticatedSession(path)) {
    window.dispatchEvent(
      new CustomEvent(sessionExpiredEvent, { detail: { generation: requestGeneration } }),
    );
  }
  return response;
}

export async function fetchProtectedMedia(path: string, signal?: AbortSignal) {
  const response = await apiFetch(path, signal ? { signal } : {});
  if (!response.ok) throw new Error('media_fetch_failed');
  return response.blob();
}
