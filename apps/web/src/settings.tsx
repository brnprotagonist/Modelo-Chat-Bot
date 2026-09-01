import { type FormEvent, useEffect, useState } from 'react';

const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';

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
  const response = await fetch(`${apiBase}/api/settings`, { credentials: 'include' });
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

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const email = String(form.get('email') ?? '').trim();
    if (!email) return;
    setError('');
    setNotice('');
    const response = await fetch(`${apiBase}/api/settings/team`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(
        body?.error === 'member_identity_not_found'
          ? 'Esse e-mail ainda não tem uma conta administrativa cadastrada.'
          : body?.error === 'already_member'
            ? 'Esse integrante já está na equipe.'
            : 'Não foi possível adicionar o integrante.',
      );
      return;
    }
    formElement.reset();
    setNotice('Integrante adicionado.');
    await refresh();
  }

  async function savePermissions(member: TeamMember, form: HTMLFormElement) {
    const data = new FormData(form);
    const selected = permissions.filter((permission) => data.get(permission) === 'on');
    setError('');
    setNotice('');
    const response = await fetch(
      `${apiBase}/api/settings/team/${encodeURIComponent(member.authSubject)}/permissions`,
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
  }

  async function revokeMember(member: TeamMember) {
    setError('');
    setNotice('');
    const response = await fetch(
      `${apiBase}/api/settings/team/${encodeURIComponent(member.authSubject)}`,
      { method: 'DELETE', credentials: 'include' },
    );
    if (!response.ok) {
      setError('Não foi possível revogar o acesso.');
      return;
    }
    setNotice(`Acesso de ${member.displayName ?? member.email} revogado.`);
    await refresh();
  }

  async function requestPlaybookChange() {
    setError('');
    setNotice('');
    const response = await fetch(`${apiBase}/api/settings/playbook/change-request`, {
      method: 'POST',
      credentials: 'include',
    });
    if (!response.ok) {
      setError('Não foi possível registrar o pedido de alteração.');
      return;
    }
    setNotice('Pedido de alteração do Playbook registrado.');
    await refresh();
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
                <form className="add-member-form" onSubmit={addMember}>
                  <label>
                    E-mail da conta administrativa
                    <input name="email" type="email" required />
                  </label>
                  <button type="submit">Adicionar integrante</button>
                </form>
              ) : null}
            </div>

            {!settings.canManageTeam ? (
              <p className="empty-state">Você não tem permissão para gerenciar a equipe.</p>
            ) : (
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
            )}
          </section>
        </>
      )}
    </section>
  );
}
