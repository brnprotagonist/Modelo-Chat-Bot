import { useEffect, useState } from 'react';
import { apiFetch, type WhatsAppConnectionReason } from './api.js';
import './alerts.css';

type PlatformAlert = {
  id: string;
  kind: string;
  period: string;
  message: string;
  createdAt: string;
  tenantName: string | null;
  /** Só os 4 últimos dígitos; o número completo nunca chega ao painel. */
  phoneLast4: string | null;
  kapsoAccountLabel: string | null;
  reason?: WhatsAppConnectionReason | null;
};

/** Empresa, número e conta como aparecem em "Contas Kapso". */
function alertOrigin(alert: PlatformAlert) {
  const parts: string[] = [];
  if (alert.tenantName) parts.push(`Empresa: ${alert.tenantName}`);
  if (alert.phoneLast4) parts.push(`Número: final ${alert.phoneLast4}`);
  if (alert.kapsoAccountLabel) parts.push(`Conta: ${alert.kapsoAccountLabel}`);
  return parts.join(' · ');
}

const kindLabels: Record<string, string> = {
  account_message_limit: 'Conta com 1.600 mensagens',
  connection_attention: 'WhatsApp com atenção',
  connection_down: 'WhatsApp desconectado',
  reserve_low: 'Reserva com 1 conta',
  reserve_empty: 'Reserva vazia',
};

function formatPeriod(period: string) {
  const [year, month] = period.split('-');
  return month ? `${month}/${year}` : period;
}

export function PlatformAlerts() {
  const [alerts, setAlerts] = useState<PlatformAlert[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch('/api/platform/alerts')
      .then(async (response) => {
        if (!response.ok) throw new Error('platform_alerts_failed');
        const body = (await response.json()) as { alerts: PlatformAlert[] };
        if (active) setAlerts(body.alerts);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="platform-alerts" aria-labelledby="platform-alerts-title">
      <h2 id="platform-alerts-title">Alertas</h2>
      {failed ? (
        <p className="error" role="alert">
          Não foi possível carregar os alertas. Tente novamente.
        </p>
      ) : alerts === null ? (
        <p className="empty-state">Carregando alertas…</p>
      ) : alerts.length === 0 ? (
        <p className="empty-state">Nenhum alerta aberto.</p>
      ) : (
        <ul>
          {alerts.map((alert) => {
            const origin = alertOrigin(alert);
            return (
              <li key={alert.id}>
                <strong>{kindLabels[alert.kind] ?? 'Alerta'}</strong>
                <span>{alert.message}</span>
                {alert.reason ? (
                  <span data-testid="platform-alert-reason">
                    {alert.reason.title}
                    {alert.reason.step ? ` · ${alert.reason.step}` : ''}
                  </span>
                ) : null}
                {origin ? <small data-testid="platform-alert-origin">{origin}</small> : null}
                <small>
                  Mês {formatPeriod(alert.period)} · Criado em{' '}
                  {new Date(alert.createdAt).toLocaleDateString('pt-BR')}
                </small>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
