import { apiFetch } from './api.js';
import { panelBasePath } from './panel-base.js';

export const notificationsHash = '#notificacoes';

export type PushSetupStatus =
  | 'subscribed'
  | 'default'
  | 'denied'
  | 'unsupported'
  | 'server_disabled'
  | 'ios_install_required'
  | 'error';

export type PushSetupResult = {
  status: PushSetupStatus;
  message?: string;
};

export type PushServerConfig = { enabled: boolean; publicKey: string | null };

export type PushPlatform =
  'ios-safari' | 'ios-chrome' | 'ios-other-browser' | 'ios-standalone' | 'android' | 'desktop';

/**
 * Aparelho e navegador num valor só, sem o dono escolher nada. iPadOS 13+ em
 * Safari se anuncia como Mac: `maxTouchPoints > 1` com UA de Macintosh é iOS.
 */
export function detectPushPlatform(
  userAgent: string,
  maxTouchPoints: number,
  standalone: boolean,
): PushPlatform {
  const ios =
    /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  if (ios) {
    if (standalone) return 'ios-standalone';
    if (/CriOS/i.test(userAgent)) return 'ios-chrome';
    if (/EdgiOS|FxiOS/i.test(userAgent)) return 'ios-other-browser';
    return 'ios-safari';
  }
  if (/Android/i.test(userAgent)) return 'android';
  return 'desktop';
}

export function isStandaloneDisplay(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}

export function currentPushPlatform(): PushPlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  return detectPushPlatform(
    navigator.userAgent,
    navigator.maxTouchPoints ?? 0,
    isStandaloneDisplay(),
  );
}

/**
 * O iOS só entrega Web Push para o painel aberto pelo ícone depois de
 * "Adicionar à Tela de Início". Em aba comum, o passo a passo guiado vale
 * mais que um botão que nunca vai funcionar.
 */
export function requiresIosInstall(): boolean {
  const platform = currentPushPlatform();
  return platform === 'ios-safari' || platform === 'ios-chrome' || platform === 'ios-other-browser';
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function loadPushServerConfig(): Promise<PushServerConfig> {
  const response = await apiFetch('/api/push/public-key');
  if (!response.ok) throw new Error('push_config_failed');
  const body = (await response.json()) as { enabled?: unknown; publicKey?: unknown };
  return {
    enabled: body.enabled === true,
    publicKey: typeof body.publicKey === 'string' && body.publicKey ? body.publicKey : null,
  };
}

/** Chave VAPID em base64url vira o Uint8Array que o `pushManager` exige. */
export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(normalized);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const base = panelBasePath();
    return await navigator.serviceWorker.register(`${base}/sw.js`, {
      scope: `${base}/`,
    });
  } catch {
    return null;
  }
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function notificationState(): Promise<'subscribed' | 'default' | 'denied'> {
  if (!pushSupported()) return 'default';
  if (Notification.permission === 'denied') return 'denied';
  return (await currentSubscription()) ? 'subscribed' : 'default';
}

export async function enablePushNotifications(): Promise<PushSetupResult> {
  if (requiresIosInstall()) return { status: 'ios_install_required' };
  if (!pushSupported()) return { status: 'unsupported' };
  // O pedido de permissão sai já no toque, antes de qualquer rede: o Safari do
  // iPhone e alguns Androids só mostram o aviso dentro do gesto do usuário.
  const permissionRequest = Promise.resolve(Notification.requestPermission()).catch(
    () => 'denied' as const,
  );
  let config: PushServerConfig;
  try {
    config = await loadPushServerConfig();
  } catch {
    return { status: 'error', message: 'Não foi possível ler a configuração do servidor.' };
  }
  if (!config.enabled || !config.publicKey) return { status: 'server_disabled' };

  const permission = await permissionRequest;
  if (permission !== 'granted') return { status: 'denied' };

  const registration = await registerServiceWorker();
  if (!registration) return { status: 'unsupported' };
  const ready = await navigator.serviceWorker.ready;
  const subscription =
    (await ready.pushManager.getSubscription()) ??
    (await ready.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.publicKey),
    }));

  const body = subscription.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  if (!body.endpoint || !body.keys?.p256dh || !body.keys.auth) return { status: 'unsupported' };

  const response = await apiFetch('/api/push/subscriptions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      endpoint: body.endpoint,
      keys: { p256dh: body.keys.p256dh, auth: body.keys.auth },
    }),
  });
  if (response.status === 403)
    return {
      status: 'error',
      message: 'Sua conta não tem permissão para atender clientes nesta empresa.',
    };
  if (!response.ok) return { status: 'error', message: 'Não foi possível ativar neste aparelho.' };
  return { status: 'subscribed' };
}

export async function disablePushNotifications(): Promise<PushSetupResult> {
  const subscription = await currentSubscription();
  if (!subscription) return { status: 'default' };
  const response = await apiFetch('/api/push/subscriptions', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  if (!response.ok && response.status !== 403)
    return { status: 'error', message: 'Não foi possível desativar neste aparelho.' };
  await subscription.unsubscribe().catch(() => undefined);
  return { status: 'default' };
}
