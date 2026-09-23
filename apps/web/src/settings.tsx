import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from './api.js';

export type ThemePreference = 'light' | 'dark' | 'system';

type TeamPermission =
  | 'ASSUMIR_CHAT'
  | 'APROVAR_PAGAMENTOS'
  | 'VISUALIZAR_ORCAMENTOS'
  | 'APROVAR_REJEITAR_ORCAMENTOS'
  | 'GERENCIAR_EQUIPE';

type TeamMember = {
  authSubject: string;
  email: string;
  displayName: string | null;
  role: 'OWNER' | 'MEMBER';
  permissions: TeamPermission[];
};

type InvitationDelivery = { mode: 'email' } | { mode: 'manual'; url: string };

type PendingInvitation = {
  id: string;
  email: string;
  inviteeName: string | null;
  role: 'MEMBER';
  permissions: TeamPermission[];
  status: 'PENDING';
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  expiresAt: string;
};

type SettingsView = {
  canManageTeam: boolean;
  canRequestPlaybookChange: boolean;
  viewerPermissions: TeamPermission[];
  whatsapp: { connected: boolean; integrationCount: number };
  retention: {
    rawMediaDaysAfterOpportunityClose: number;
    messagesDaysAfterOpportunityClose: number;
    commercialMemoryMonthsAfterLastActivity: number;
    technicalLogsDays: number;
    criticalAuditMonths: number;
  };
  playbook: {
    version: string;
    publishedAt: string;
    sources: string[];
    lastChangeRequestAt: string | null;
  } | null;
  team: TeamMember[];
  pendingInvites: PendingInvitation[];
};

const permissionLabels: Record<TeamPermission, string> = {
  ASSUMIR_CHAT: 'Assumir chat',
  APROVAR_PAGAMENTOS: 'Aprovar pagamentos',
  VISUALIZAR_ORCAMENTOS: 'Visualizar orçamentos',
  APROVAR_REJEITAR_ORCAMENTOS: 'Aprovar ou rejeitar orçamentos',
  GERENCIAR_EQUIPE: 'Gerenciar equipe',
};

const permissions = Object.keys(permissionLabels) as TeamPermission[];

async function loadSettings(): Promise<SettingsView> {
  const response = await apiFetch('/api/settings');
  if (!response.ok) throw new Error('settings_failed');
  return response.json() as Promise<SettingsView>;
}

export function SettingsPage({
  theme,
  setTheme,
}: {
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
}) {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manualInviteUrl, setManualInviteUrl] = useState('');

  async function refresh() {
    try {
      setSettings(await loadSettings());
      setError('');
    } catch {
      setError('Não foi possível carregar as configurações.');
    }
  }

  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    poll();
    const interval = window.setInterval(poll, 3_000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', poll);
    };
  }, []);

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const email = String(form.get('email') ?? '').trim();
    const selected = permissions.filter((permission) => form.get(permission) === 'on');
    if (!email) return;
    setError('');
    setNotice('');
    setManualInviteUrl('');
    try {
      const response = await apiFetch('/api/settings/invitations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, permissions: selected }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(
          body?.error === 'invitation_already_pending'
            ? 'Já existe um convite pendente para esse e-mail.'
            : 'Não foi possível gerar o convite.',
        );
        return;
      }
      const created = (await response.json()) as { delivery: InvitationDelivery };
      formElement.reset();
      if (created.delivery.mode === 'manual') {
        setManualInviteUrl(created.delivery.url);
        setNotice(`Convite criado para ${email}. Copie o link e envie manualmente.`);
      } else {
        setNotice('Convite enviado.');
      }
      await refresh();
    } catch {
      setError('Não foi possível gerar o convite. Verifique sua conexão e tente novamente.');
    }
  }

  async function resendInvitation(invitation: PendingInvitation) {
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`/api/settings/invitations/${invitation.id}/resend`, {
        method: 'POST',
      });
      if (!response.ok) {
        setError('Não foi possível renovar o convite.');
        return;
      }
      const renewed = (await response.json()) as { delivery: InvitationDelivery };
      if (renewed.delivery.mode === 'manual') {
        setManualInviteUrl(renewed.delivery.url);
        setNotice(`Novo link gerado para ${invitation.email}. O anterior não é mais válido.`);
      } else {
        setManualInviteUrl('');
        setNotice(`Convite para ${invitation.email} reenviado.`);
      }
      await refresh();
    } catch {
      setError('Não foi possível renovar o convite. Verifique sua conexão e tente novamente.');
    }
  }

  async function revokeInvitation(invitation: PendingInvitation) {
    setError('');
    setNotice('');
    setManualInviteUrl('');
    try {
      const response = await apiFetch(`/api/settings/invitations/${invitation.id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        setError('Não foi possível revogar o convite.');
        return;
      }
      setNotice(`Convite para ${invitation.email} revogado.`);
      await refresh();
    } catch {
      setError('Não foi possível revogar o convite. Verifique sua conexão e tente novamente.');
    }
  }

  async function savePermissions(member: TeamMember, form: HTMLFormElement) {
    const data = new FormData(form);
    const selected = permissions.filter((permission) => data.get(permission) === 'on');
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/settings/team/${encodeURIComponent(member.authSubject)}/permissions`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ permissions: selected }),
        },
      );
      if (!response.ok) {
        setError('Não foi possível salvar as permissões.');
        return;
      }
      setNotice(`Permissões de ${member.displayName ?? member.email} atualizadas.`);
      await refresh();
    } catch {
      setError('Não foi possível salvar as permissões. Verifique sua conexão e tente novamente.');
    }
  }

  async function revokeMember(member: TeamMember) {
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/settings/team/${encodeURIComponent(member.authSubject)}`,
        { method: 'DELETE', credentials: 'include' },
      );
      if (!response.ok) {
        setError('Não foi possível revogar o acesso.');
        return;
      }
      setNotice(`Acesso de ${member.displayName ?? member.email} revogado.`);
      await refresh();
    } catch {
      setError('Não foi possível revogar o acesso. Verifique sua conexão e tente novamente.');
    }
  }

  async function requestPlaybookChange() {
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/settings/playbook/change-request', {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        setError('Não foi possível registrar o pedido de alteração.');
        return;
      }
      setNotice('Pedido de alteração do Playbook registrado.');
      await refresh();
    } catch {
      setError('Não foi possível registrar o pedido. Verifique sua conexão e tente novamente.');
    }
  }

  return (
    <section className="settings-page" aria-label="Configurações da empresa">
      <section className="settings-card">
        <div>
          <span className="eyebrow">Geral</span>
          <h2>Aparência</h2>
        </div>
        <label className="theme-field">
          Tema
          <select
            aria-label="Tema do painel"
            value={theme}
            onChange={(event) => setTheme(event.target.value as ThemePreference)}
          >
            <option value="light">Claro</option>
            <option value="dark">Escuro</option>
            <option value="system">Automático do sistema</option>
          </select>
        </label>
      </section>

      {error ? (
        <p className="error settings-feedback" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="settings-feedback" role="status">
          {notice}
        </p>
      ) : null}

      {!settings ? (
        <p className="empty-state">Carregando configurações…</p>
      ) : (
        <>
          <section className="settings-card settings-status-grid">
            <div>
              <span className="eyebrow">WhatsApp</span>
              <h2>{settings.whatsapp.connected ? 'Conectado' : 'Desconectado'}</h2>
              <p>
                {settings.whatsapp.integrationCount === 1
                  ? '1 número comercial configurado.'
                  : `${settings.whatsapp.integrationCount} números comerciais configurados.`}
              </p>
            </div>
            <div>
              <span className="eyebrow">Playbook ativo</span>
              {settings.playbook ? (
                <>
                  <h2>{settings.playbook.version}</h2>
                  <p>
                    Publicado em{' '}
                    {new Date(settings.playbook.publishedAt).toLocaleDateString('pt-BR')}.
                  </p>
                  <ul className="source-list">
                    {settings.playbook.sources.map((source) => (
                      <li key={source}>{source}</li>
                    ))}
                  </ul>
                  {settings.canRequestPlaybookChange ? (
                    <button type="button" onClick={() => void requestPlaybookChange()}>
                      Solicitar alteração
                    </button>
                  ) : null}
                  {settings.playbook.lastChangeRequestAt ? (
                    <small>
                      Último pedido em{' '}
                      {new Date(settings.playbook.lastChangeRequestAt).toLocaleString('pt-BR')}.
                    </small>
                  ) : null}
                </>
              ) : (
                <p>Nenhum Playbook ativo.</p>
              )}
            </div>
          </section>

          <section className="settings-card retention-settings" aria-labelledby="retention-title">
            <div>
              <span className="eyebrow">Privacidade</span>
              <h2 id="retention-title">Política de retenção</h2>
              <p>Prazos padrão aprovados para o MVP.</p>
            </div>
            <dl className="retention-grid">
              <div>
                <dt>Mídia bruta</dt>
                <dd>
                  {settings.retention.rawMediaDaysAfterOpportunityClose} dias após o encerramento da
                  oportunidade
                </dd>
              </div>
              <div>
                <dt>Mensagens e transcrições</dt>
                <dd>
                  {settings.retention.messagesDaysAfterOpportunityClose} dias após o encerramento da
                  oportunidade
                </dd>
              </div>
              <div>
                <dt>Memória comercial estruturada</dt>
                <dd>
                  {settings.retention.commercialMemoryMonthsAfterLastActivity} meses desde a última
                  atividade
                </dd>
              </div>
              <div>
                <dt>Logs técnicos comuns</dt>
                <dd>{settings.retention.technicalLogsDays} dias</dd>
              </div>
              <div>
                <dt>Auditoria comercial crítica</dt>
                <dd>{settings.retention.criticalAuditMonths} meses, salvo obrigação superior</dd>
              </div>
            </dl>
          </section>

          <section className="settings-card team-settings" aria-labelledby="team-title">
            <div className="settings-section-heading">
              <div>
                <span className="eyebrow">Equipe</span>
                <h2 id="team-title">Acessos e permissões</h2>
              </div>
              {settings.canManageTeam ? (
                <form className="team-invite-form" onSubmit={inviteMember}>
                  <label>
                    E-mail do integrante
                    <input name="email" type="email" autoComplete="email" required />
                  </label>
                  <fieldset>
                    <legend>Permissões ao aceitar</legend>
                    {permissions.map((permission) => (
                      <label key={permission}>
                        <input name={permission} type="checkbox" />
                        {permissionLabels[permission]}
                      </label>
                    ))}
                  </fieldset>
                  <button type="submit">Gerar convite</button>
                </form>
              ) : null}
            </div>

            {!settings.canManageTeam ? (
              <p className="empty-state">Você não tem permissão para gerenciar a equipe.</p>
            ) : (
              <>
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
                {settings.pendingInvites.length ? (
                  <section className="pending-invites" aria-labelledby="pending-invites-title">
                    <div>
                      <span className="eyebrow">Aguardando cadastro</span>
                      <h3 id="pending-invites-title">Convites pendentes</h3>
                    </div>
                    <div className="pending-invite-list">
                      {settings.pendingInvites.map((invitation) => (
                        <article className="pending-invite" key={invitation.id}>
                          <div className="pending-invite-heading">
                            <div>
                              <strong>{invitation.email}</strong>
                              <span>
                                Expira em{' '}
                                {new Date(invitation.expiresAt).toLocaleDateString('pt-BR')}
                              </span>
                            </div>
                            <span className="status-chip info">
                              {invitation.deliveryStatus === 'SENT'
                                ? 'Enviado'
                                : invitation.deliveryStatus === 'FAILED'
                                  ? 'Falha no envio'
                                  : 'Aguardando aceite'}
                            </span>
                          </div>
                          <div
                            className="pending-invite-permissions"
                            aria-label="Permissões do convite"
                          >
                            {invitation.permissions.length ? (
                              invitation.permissions.map((permission) => (
                                <span key={permission}>{permissionLabels[permission]}</span>
                              ))
                            ) : (
                              <span>Sem permissões sensíveis</span>
                            )}
                          </div>
                          <div className="team-actions">
                            <button
                              className="secondary"
                              type="button"
                              onClick={() => void resendInvitation(invitation)}
                            >
                              Renovar convite
                            </button>
                            <button
                              className="secondary danger"
                              type="button"
                              onClick={() => void revokeInvitation(invitation)}
                            >
                              Revogar convite
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                ) : null}

                <div className="team-list">
                  {settings.team.map((member) =>
                    member.role === 'OWNER' ? (
                      <article className="team-member" key={member.authSubject}>
                        <div>
                          <strong>{member.displayName ?? member.email}</strong>
                          <span>{member.email}</span>
                        </div>
                        <span className="owner-badge">Proprietário · acesso total</span>
                      </article>
                    ) : (
                      <form
                        className="team-member permission-form"
                        key={member.authSubject}
                        onSubmit={(event) => {
                          event.preventDefault();
                          void savePermissions(member, event.currentTarget);
                        }}
                      >
                        <div className="team-member-identity">
                          <strong>{member.displayName ?? member.email}</strong>
                          <span>{member.email}</span>
                        </div>
                        <fieldset>
                          <legend>Permissões</legend>
                          {permissions.map((permission) => (
                            <label key={permission}>
                              <input
                                name={permission}
                                type="checkbox"
                                defaultChecked={member.permissions.includes(permission)}
                              />
                              {permissionLabels[permission]}
                            </label>
                          ))}
                        </fieldset>
                        <div className="team-actions">
                          <button type="submit">Salvar permissões</button>
                          <button
                            className="danger secondary"
                            type="button"
                            onClick={() => void revokeMember(member)}
                          >
                            Revogar acesso
                          </button>
                        </div>
                      </form>
                    ),
                  )}
                </div>
              </>
            )}
          </section>
        </>
      )}
    </section>
  );
}
