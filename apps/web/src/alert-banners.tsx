import { useEffect, useState } from 'react';
import { apiFetch, getSessionGeneration, loadSetupProgress, type SetupProgress } from './api.js';
import './alerts.css';

type TenantAlert = {
  id: string;
  kind: string;
  message: string;
  actionUrl: string | null;
};

type TrialBilling = {
  subscription: { status: string } | null;
  trial?: { expired?: boolean };
};

type TrialProgress = SetupProgress & {
  facts: SetupProgress['facts'] & {
    trial: { expired: boolean };
  };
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
  const [trialExpired, setTrialExpired] = useState(false);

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
    apiFetch('/api/billing/subscription', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('billing_unavailable');
        const body = (await response.json()) as TrialBilling;
        if (controller.signal.aborted || generation !== getSessionGeneration()) return;
        const paid =
          body.subscription?.status === 'active' || body.subscription?.status === 'pending';
        setTrialExpired(body.trial?.expired === true && !paid);
      })
      .catch(async () => {
        // Sem a rota de assinatura, o progresso do assistente traz o teste grátis.
        if (controller.signal.aborted) return;
        const progress = (await loadSetupProgress().catch(() => null)) as TrialProgress | null;
        if (controller.signal.aborted || generation !== getSessionGeneration()) return;
        setTrialExpired(
          progress?.facts.trial?.expired === true && !progress.facts.subscriptionAllowsAi,
        );
      });
    return () => controller.abort();
  }, []);

  const banners = alerts.filter((alert) => bannerStyles[alert.kind]);
  if (banners.length === 0 && !trialExpired) return null;

  return (
    <div className="alert-banners" data-testid="alert-banners">
      {trialExpired ? (
        <div className="subscription-alert danger" role="status" data-alert-kind="trial_expired">
          <span>Seu teste grátis acabou e a IA está pausada.</span>
          <a href="#perfil/assinatura">Ver assinatura</a>
        </div>
      ) : null}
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
