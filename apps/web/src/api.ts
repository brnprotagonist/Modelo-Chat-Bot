const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';
const supportKey = 'pulso-support-tenant';

export function getSupportTenantId() {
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

export function apiFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const supportTenantId = getSupportTenantId();
  if (supportTenantId && carriesTenantContext(path)) {
    headers.set('x-pulso-support-tenant', supportTenantId);
  }
  return fetch(`${apiBase}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });
}
