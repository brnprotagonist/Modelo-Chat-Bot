import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import { PlatformAiBudgetBanner, type AiBudgetSummary } from './platform-ai-budget.js';
import { PlatformKapsoAccounts } from './platform-kapso-accounts.js';
import { PlatformConnectionFailures } from './platform-connection-failures.js';
import { ProfileMenu } from './profile-menu.js';
import { useConfirm } from './ui/index.js';

type InvitationDelivery = { mode: 'email' } | { mode: 'manual'; url: string };

type PlatformTenant = {
  id: string;
  slug: string;
  name: string;
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
  billingExempt: boolean;
  billingExemptChangedAt: string | null;
  whatsappConnected: boolean;
  owner: { email: string; displayName: string | null } | null;
  pendingOwnerInvite: {
    id: string;
    email: string;
    expiresAt: string;
    deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  } | null;
  activePlaybookVersion: string | null;
};

/** Rótulos da isenção de cobrança no cartão da empresa. */
export function billingExemptionView(exempt: boolean) {
  return exempt
    ? { state: 'Teste grátis sem prazo', action: 'Remover isenção', nextExempt: false }
    : { state: 'Cobrança normal', action: 'Isentar de cobrança', nextExempt: true };
}

export function PlatformPage({
  user,
  onEnterSupport,
  onSignOut,
}: {
  user: { name: string | null; email: string };
  onEnterSupport: (tenantId: string) => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [aiBudget, setAiBudget] = useState<AiBudgetSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [statusBusyTenantId, setStatusBusyTenantId] = useState<string | null>(null);
  const [exemptionBusyTenantId, setExemptionBusyTenantId] = useState<string | null>(null);
  const [supportBusyTenantId, setSupportBusyTenantId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manualInviteUrl, setManualInviteUrl] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [view, setView] = useState<'tenants' | 'kapso' | 'failures'>('tenants');
  const confirm = useConfirm();

  async function refresh() {
    try {
      const response = await apiFetch('/api/platform/tenants');
      if (!response.ok) throw new Error('platform_tenants_failed');
      setTenants((await response.json()) as PlatformTenant[]);
      setError('');
    } catch {
      setError('Não foi possível carregar as empresas.');
    } finally {
      setLoading(false);
    }
  }

  /** Leitura separada: uma falha no orçamento não esconde as empresas. */
  async function refreshAiBudget() {
    try {
      const response = await apiFetch('/api/platform/ai-budget');
      if (!response.ok) {
        setAiBudget(null);
        return;
      }
      setAiBudget((await response.json()) as AiBudgetSummary);
    } catch {
      setAiBudget(null);
    }
  }

  useEffect(() => {
    void refresh();
    void refreshAiBudget();
  }, []);

  async function createTenant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSubmitting(true);
    setError('');
    setNotice('');
    setManualInviteUrl('');
    try {
      const response = await apiFetch('/api/platform/tenants', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: String(form.get('name') ?? '').trim(),
          ownerName: String(form.get('ownerName') ?? '').trim(),
          ownerEmail: String(form.get('ownerEmail') ?? '').trim(),
        }),
      });
      if (!response.ok) {
        setError('Não foi possível criar a empresa.');
        return;
      }
      const created = (await response.json()) as { delivery: InvitationDelivery };
      formElement.reset();
      setShowCreate(false);
      if (created.delivery.mode === 'manual') {
        setManualInviteUrl(created.delivery.url);
        setNotice('Empresa criada. Copie o link abaixo e envie ao proprietário.');
      } else {
        setNotice('Empresa criada e convite do proprietário enviado.');
      }
      await refresh();
    } catch {
      setError('Não foi possível criar a empresa. Verifique sua conexão e tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  async function resend(invitationId: string) {
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`/api/platform/invitations/${invitationId}/resend`, {
        method: 'POST',
      });
      if (!response.ok) {
        setError('Não foi possível renovar o convite.');
        return;
      }
      const renewed = (await response.json()) as { delivery: InvitationDelivery };
      if (renewed.delivery.mode === 'manual') {
        setManualInviteUrl(renewed.delivery.url);
        setNotice('Novo link gerado. O link anterior não é mais válido.');
      } else {
        setManualInviteUrl('');
        setNotice('Convite reenviado.');
      }
      await refresh();
    } catch {
      setError('Não foi possível renovar o convite. Verifique sua conexão e tente novamente.');
    }
  }

  async function revoke(invitationId: string) {
    setError('');
    setNotice('');
    setManualInviteUrl('');
    try {
      const response = await apiFetch(`/api/platform/invitations/${invitationId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        setError('Não foi possível revogar o convite.');
        return;
      }
      setNotice('Convite revogado.');
      await refresh();
    } catch {
      setError('Não foi possível revogar o convite. Verifique sua conexão e tente novamente.');
    }
  }

  async function setOperationalStatus(tenant: PlatformTenant) {
    const nextStatus = tenant.operationalStatus === 'ACTIVE' ? 'suspend' : 'reactivate';
    setStatusBusyTenantId(tenant.id);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`/api/platform/tenants/${tenant.id}/${nextStatus}`, {
        method: 'POST',
      });
      if (!response.ok) {
        setError(
          tenant.operationalStatus === 'ACTIVE'
            ? 'Não foi possível suspender a empresa.'
            : 'Não foi possível reativar a empresa.',
        );
        return;
      }
      setNotice(
        tenant.operationalStatus === 'ACTIVE'
          ? `${tenant.name} foi suspensa.`
          : `${tenant.name} foi reativada.`,
      );
      await refresh();
    } catch {
      setError(
        tenant.operationalStatus === 'ACTIVE'
          ? 'Não foi possível suspender a empresa. Verifique sua conexão.'
          : 'Não foi possível reativar a empresa. Verifique sua conexão.',
      );
    } finally {
      setStatusBusyTenantId(null);
    }
  }

  async function setBillingExemption(tenant: PlatformTenant) {
    const view = billingExemptionView(tenant.billingExempt);
    const confirmed = await confirm({
      title: tenant.billingExempt ? 'Remover a isenção?' : 'Isentar de cobrança?',
      text: tenant.billingExempt
        ? `${tenant.name} volta a depender do teste grátis e da assinatura para a IA responder.`
        : `${tenant.name} fica com teste grátis sem prazo: a IA continua respondendo mesmo sem assinatura.`,
      confirmLabel: view.action,
      ...(tenant.billingExempt ? { tone: 'danger' as const } : {}),
    });
    if (!confirmed) return;
    setExemptionBusyTenantId(tenant.id);
    setError('');
    setNotice('');
    setManualInviteUrl('');
    try {
      const response = await apiFetch(`/api/platform/tenants/${tenant.id}/billing-exemption`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ exempt: view.nextExempt }),
      });
      if (!response.ok) {
        setError(
          view.nextExempt
            ? 'Não foi possível isentar a empresa de cobrança.'
            : 'Não foi possível remover a isenção de cobrança.',
        );
        return;
      }
      setNotice(
        view.nextExempt
          ? `${tenant.name} está isenta de cobrança.`
          : `${tenant.name} não está mais isenta de cobrança.`,
      );
      await refresh();
    } catch {
      setError(
        view.nextExempt
          ? 'Não foi possível isentar a empresa de cobrança. Verifique sua conexão.'
          : 'Não foi possível remover a isenção de cobrança. Verifique sua conexão.',
      );
    } finally {
      setExemptionBusyTenantId(null);
    }
  }

  async function enterSupport(tenantId: string) {
    if (supportBusyTenantId !== null) return;
    setSupportBusyTenantId(tenantId);
    setError('');
    setNotice('');
    try {
      await onEnterSupport(tenantId);
    } catch {
      setError('Não foi possível acessar o painel desta empresa. Tente novamente.');
    } finally {
      setSupportBusyTenantId(null);
    }
  }

  return (
    <main className="platform-page">
      <header className="platform-header">
        <div>
          <img
            className="brand-logo brand-logo-header"
            src="/pulso-wordmark-light.svg"
            alt="Pulso"
          />
          <span>Administração</span>
        </div>
        <ProfileMenu user={user} role="Administrador da Pulso" onSignOut={onSignOut} />
      </header>

      <section className="platform-content">
        <nav className="platform-tabs" aria-label="Áreas da administração">
          <button
            type="button"
            aria-current={view === 'tenants' ? 'page' : undefined}
            onClick={() => setView('tenants')}
          >
            Empresas
          </button>
          <button
            type="button"
            aria-current={view === 'kapso' ? 'page' : undefined}
            onClick={() => setView('kapso')}
          >
            Contas Kapso
          </button>
          <button
            type="button"
            aria-current={view === 'failures' ? 'page' : undefined}
            onClick={() => setView('failures')}
          >
            Conexões com falha
          </button>
        </nav>

        {view === 'tenants' ? (
          <>
            <PlatformAiBudgetBanner summary={aiBudget} />
            <div className="platform-title-row">
              <div>
                <span className="eyebrow">Pulso</span>
                <h1>Empresas</h1>
                <p>Contas de clientes, proprietários e acesso de suporte.</p>
              </div>
              <button type="button" onClick={() => setShowCreate((current) => !current)}>
                {showCreate ? 'Cancelar' : 'Criar empresa'}
              </button>
            </div>

            {showCreate ? (
              <form className="platform-create-form" onSubmit={createTenant}>
                <label>
                  Nome da empresa
                  <input name="name" required maxLength={160} />
                </label>
                <label>
                  Nome do proprietário
                  <input name="ownerName" required maxLength={160} />
                </label>
                <label>
                  E-mail do proprietário
                  <input name="ownerEmail" type="email" required maxLength={320} />
                </label>
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Criando…' : 'Criar empresa e gerar convite'}
                </button>
              </form>
            ) : null}

            {error ? (
              <p className="error platform-feedback" role="alert">
                {error}
              </p>
            ) : null}
            {notice ? (
              <p className="platform-feedback" role="status">
                {notice}
              </p>
            ) : null}
            {manualInviteUrl ? (
              <div className="manual-invite-link">
                <label>
                  Link do convite
                  <input value={manualInviteUrl} readOnly />
                </label>
                <button
                  className="secondary"
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(manualInviteUrl)}
                >
                  Copiar link
                </button>
              </div>
            ) : null}

            {loading ? (
              <p className="empty-state">Carregando empresas…</p>
            ) : tenants.length === 0 ? (
              <p className="empty-state">Nenhuma empresa cadastrada.</p>
            ) : (
              <div className="platform-tenant-list">
                {tenants.map((tenant) => (
                  <article className="platform-tenant-card" key={tenant.id}>
                    <div className="platform-tenant-main">
                      <div>
                        <h2>{tenant.name}</h2>
                        <span
                          className={`status-chip ${tenant.operationalStatus === 'ACTIVE' ? 'success' : 'danger'}`}
                        >
                          {tenant.operationalStatus === 'ACTIVE' ? 'Ativa' : 'Suspensa'}
                        </span>
                        {tenant.billingExempt ? (
                          <span className="status-chip success">Isenção de cobrança</span>
                        ) : null}
                      </div>
                      <dl className="platform-tenant-data">
                        <div>
                          <dt>Proprietário</dt>
                          <dd>
                            {tenant.owner
                              ? (tenant.owner.displayName ?? tenant.owner.email)
                              : tenant.pendingOwnerInvite
                                ? `Convite pendente · ${tenant.pendingOwnerInvite.email}`
                                : 'Sem proprietário ativo'}
                          </dd>
                        </div>
                        <div>
                          <dt>WhatsApp</dt>
                          <dd>
                            {tenant.whatsappConnected
                              ? 'Número cadastrado · verificar conexão'
                              : 'Não configurado'}
                          </dd>
                        </div>
                        <div>
                          <dt>Informações da empresa</dt>
                          <dd>{tenant.activePlaybookVersion ?? 'Não publicado'}</dd>
                        </div>
                        <div>
                          <dt>Cobrança</dt>
                          <dd>{billingExemptionView(tenant.billingExempt).state}</dd>
                        </div>
                      </dl>
                    </div>
                    <div className="platform-tenant-actions">
                      {tenant.pendingOwnerInvite ? (
                        <>
                          <button
                            className="secondary"
                            type="button"
                            onClick={() => void resend(tenant.pendingOwnerInvite!.id)}
                          >
                            Renovar convite
                          </button>
                          <button
                            className="secondary danger"
                            type="button"
                            onClick={() => void revoke(tenant.pendingOwnerInvite!.id)}
                          >
                            Revogar convite
                          </button>
                        </>
                      ) : null}
                      <button
                        className={
                          tenant.operationalStatus === 'ACTIVE' ? 'secondary danger' : 'secondary'
                        }
                        type="button"
                        disabled={statusBusyTenantId === tenant.id}
                        aria-label={`${tenant.operationalStatus === 'ACTIVE' ? 'Suspender' : 'Reativar'} empresa ${tenant.name}`}
                        onClick={() => void setOperationalStatus(tenant)}
                      >
                        {statusBusyTenantId === tenant.id
                          ? 'Salvando…'
                          : tenant.operationalStatus === 'ACTIVE'
                            ? 'Suspender empresa'
                            : 'Reativar empresa'}
                      </button>
                      <button
                        className="secondary"
                        type="button"
                        disabled={exemptionBusyTenantId === tenant.id}
                        aria-label={`${billingExemptionView(tenant.billingExempt).action} empresa ${tenant.name}`}
                        onClick={() => void setBillingExemption(tenant)}
                      >
                        {exemptionBusyTenantId === tenant.id
                          ? 'Salvando…'
                          : billingExemptionView(tenant.billingExempt).action}
                      </button>
                      <button
                        type="button"
                        disabled={supportBusyTenantId !== null}
                        aria-label={`Acessar painel ${tenant.name}`}
                        onClick={() => void enterSupport(tenant.id)}
                      >
                        {supportBusyTenantId === tenant.id ? 'Abrindo…' : 'Acessar painel'}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        ) : view === 'kapso' ? (
          <PlatformKapsoAccounts />
        ) : (
          <PlatformConnectionFailures />
        )}
      </section>
    </main>
  );
}
