import { useEffect, useState } from 'react';
import {
  apiFetch,
  getSessionGeneration,
  loadSetupProgress,
  type SetupProgress,
  type WhatsAppConnectionReason,
} from './api.js';
import { loadBillingCapability, subscriptionUpdatedEvent } from './subscription-panel.js';
import './alerts.css';

export type TenantAlert = {
  id: string;
  kind: string;
  message: string;
  actionUrl: string | null;
  /** Só os avisos de conexão trazem o motivo e o passo. */
  reason?: WhatsAppConnectionReason | null;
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

export const bannerStyles: Record<string, BannerStyle> = {
  connection_down: { tone: 'danger', action: { label: 'Reconectar' } },
  connection_attention: { tone: 'warning' },
  number_message_limit: {
    tone: 'warning',
    action: { label: 'Cadastrar cartão na Meta', newTab: true },
  },
  account_message_limit_reached: { tone: 'danger' },
  ai_budget_limit: { tone: 'danger' },
};

export function AlertBanners() {
  const [alerts, setAlerts] = useState<TenantAlert[]>([]);
  const [trialExpired, setTrialExpired] = useState(false);
  const [billingEnabled, setBillingEnabled] = useState<boolean | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  /**
   * O aviso do teste grátis não pode ficar preso na primeira carga: ele é
   * relido no foco da aba e depois de qualquer ação de cobrança (achado 6).
   */
  useEffect(() => {
    const controller = new AbortController();
    const generation = getSessionGeneration();
    let active = true;
    let inFlight = false;
    const stale = () =>
      !active || controller.signal.aborted || generation !== getSessionGeneration();

    const loadAlerts = () => {
      apiFetch('/api/alerts', { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error('alerts_unavailable');
          const body = (await response.json()) as { alerts: TenantAlert[] };
          if (stale()) return;
          setAlerts(body.alerts);
        })
        .catch(() => {
          if (stale()) return;
          setLoadFailed(true);
        });
    };

    const loadTrial = () => {
      if (inFlight) return;
      inFlight = true;
      setLoadFailed(false);
      void (async () => {
        const enabled = await loadBillingCapability();
        if (stale()) return;
        setBillingEnabled(enabled);
        if (enabled) {
          try {
            const response = await apiFetch('/api/billing/subscription', {
              signal: controller.signal,
            });
            if (!response.ok) throw new Error('billing_unavailable');
            const body = (await response.json()) as TrialBilling;
            if (stale()) return;
            const paid =
              body.subscription?.status === 'active' || body.subscription?.status === 'pending';
            setTrialExpired(body.trial?.expired === true && !paid);
            return;
          } catch {
            if (stale()) return;
          }
        }
        // Sem cobrança ligada, o progresso do assistente traz o teste grátis.
        let progress: TrialProgress | null;
        try {
          progress = (await loadSetupProgress()) as TrialProgress | null;
        } catch {
          progress = null;
        }
        if (stale()) return;
        if (!progress) {
          // Sem nenhuma das duas fontes não dá para saber se o teste acabou.
          setLoadFailed(true);
          return;
        }
        setTrialExpired(
          progress.facts.trial?.expired === true && !progress.facts.subscriptionAllowsAi,
        );
      })().finally(() => {
        inFlight = false;
      });
    };

    const revalidate = () => loadTrial();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') revalidate();
    };

    loadAlerts();
    loadTrial();
    window.addEventListener('focus', revalidate);
    window.addEventListener(subscriptionUpdatedEvent, revalidate);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener('focus', revalidate);
      window.removeEventListener(subscriptionUpdatedEvent, revalidate);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [attempt]);

  return (
    <AlertBannersView
      alerts={alerts}
      trialExpired={trialExpired}
      billingEnabled={billingEnabled}
      loadFailed={loadFailed}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

export function AlertBannersView({
  alerts,
  trialExpired,
  billingEnabled,
  loadFailed,
  onRetry,
}: {
  alerts: TenantAlert[];
  trialExpired: boolean;
  billingEnabled: boolean | null;
  loadFailed: boolean;
  onRetry: () => void;
}) {
  const banners = alerts.filter((alert) => bannerStyles[alert.kind]);
  if (banners.length === 0 && !trialExpired && !loadFailed) return null;

  return (
    <div className="alert-banners" data-testid="alert-banners">
      {loadFailed ? (
        <div className="subscription-alert danger" role="alert" data-testid="alert-banners-error">
          <span>Não foi possível carregar os avisos da empresa.</span>
          <button className="secondary" type="button" onClick={onRetry}>
            Tentar de novo
          </button>
        </div>
      ) : null}
      {trialExpired ? (
        <div className="subscription-alert danger" role="status" data-alert-kind="trial_expired">
          <span>Seu teste grátis acabou e a IA está pausada.</span>
          {billingEnabled === false ? (
            <span className="alert-reason-step">Pagamento em breve · cobrança indisponível</span>
          ) : null}
          <a href="#perfil/assinatura">Ver assinatura</a>
        </div>
      ) : null}
      {banners.map((alert) => {
        const { tone, action } = bannerStyles[alert.kind]!;
        const reason = alert.reason ?? null;
        return (
          <div
            className={`subscription-alert ${tone}`}
            role="status"
            data-alert-kind={alert.kind}
            key={alert.id}
          >
            {reason ? (
              <>
                <span>{reason.title || alert.message}</span>
                {reason.step ? <span className="alert-reason-step">{reason.step}</span> : null}
              </>
            ) : (
              <span>{alert.message}</span>
            )}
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
