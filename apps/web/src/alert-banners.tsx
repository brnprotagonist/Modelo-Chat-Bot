import { useEffect, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import './alerts.css';

type TenantAlert = {
  id: string;
  kind: string;
  message: string;
  actionUrl: string | null;
};

type BannerStyle = {
  tone: 'warning' | 'danger';
  action?: { label: string; newTab?: boolean };
};

const bannerStyles: Record<string, BannerStyle> = {
  connection_down: { tone: 'danger', action: { label: 'Reconectar' } },
  number_message_limit: {
    tone: 'warning',
    action: { label: 'Cadastrar cartão na Meta', newTab: true },
  },
  account_message_limit_reached: { tone: 'danger' },
};

export function AlertBanners() {
  const [alerts, setAlerts] = useState<TenantAlert[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const generation = getSessionGeneration();
    apiFetch('/api/alerts', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { alerts: TenantAlert[] };
        if (controller.signal.aborted || generation !== getSessionGeneration()) return;
        setAlerts(body.alerts);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const banners = alerts.filter((alert) => bannerStyles[alert.kind]);
  if (banners.length === 0) return null;

  return (
    <div className="alert-banners" data-testid="alert-banners">
      {banners.map((alert) => {
        const { tone, action } = bannerStyles[alert.kind]!;
        return (
          <div
            className={`subscription-alert ${tone}`}
            role="status"
            data-alert-kind={alert.kind}
            key={alert.id}
          >
            <span>{alert.message}</span>
            {action && alert.actionUrl ? (
              <a
                href={alert.actionUrl}
                {...(action.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {action.label}
              </a>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
