import { type FormEvent } from 'react';
import { apiFetch } from '../api.js';
import { formatDate } from '../format-date.js';
import { Badge, Button, EmptyState, Field, Section } from '../ui/index.js';
import {
  type InvitationDelivery,
  type PendingInvitation,
  type ProfileFeedback,
  type SettingsView,
  type TeamMember,
  type TeamPermission,
} from './shared.js';

const permissionLabels: Record<TeamPermission, string> = {
  ASSUMIR_CHAT: 'Assumir chat',
  APROVAR_PAGAMENTOS: 'Aprovar pagamentos',
  VISUALIZAR_ORCAMENTOS: 'Visualizar orçamentos',
  APROVAR_REJEITAR_ORCAMENTOS: 'Aprovar ou rejeitar orçamentos',
  GERENCIAR_EQUIPE: 'Gerenciar equipe',
};

const permissions = Object.keys(permissionLabels) as TeamPermission[];

/** Aba Equipe: convites, acessos e permissões de quem atende. */
export function EquipeTab(props: {
  view: SettingsView;
  ownerEmail: string;
  manualInviteUrl: string;
  setManualInviteUrl: (url: string) => void;
  feedback: ProfileFeedback;
}) {
  const { view, feedback, manualInviteUrl, setManualInviteUrl } = props;

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const email = String(form.get('email') ?? '').trim();
    const selected = permissions.filter((permission) => form.get(permission) === 'on');
    if (!email) return;
    feedback.setError('');
    feedback.setNotice('');
    setManualInviteUrl('');
    try {
      const response = await apiFetch('/api/settings/invitations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, permissions: selected }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        feedback.setError(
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
        feedback.setNotice(`Convite criado para ${email}. Copie o link e envie manualmente.`);
      } else {
        feedback.setNotice('Convite enviado.');
      }
      await feedback.reload();
    } catch {
      feedback.setError(
        'Não foi possível gerar o convite. Verifique sua conexão e tente novamente.',
      );
    }
  }

  async function resendInvitation(invitation: PendingInvitation) {
    feedback.setError('');
    feedback.setNotice('');
    try {
      const response = await apiFetch(`/api/settings/invitations/${invitation.id}/resend`, {
        method: 'POST',
      });
      if (!response.ok) {
        feedback.setError('Não foi possível renovar o convite.');
        return;
      }
      const renewed = (await response.json()) as { delivery: InvitationDelivery };
      if (renewed.delivery.mode === 'manual') {
        setManualInviteUrl(renewed.delivery.url);
        feedback.setNotice(
          `Novo link gerado para ${invitation.email}. O anterior não é mais válido.`,
        );
      } else {
        setManualInviteUrl('');
        feedback.setNotice(`Convite para ${invitation.email} reenviado.`);
      }
      await feedback.reload();
    } catch {
      feedback.setError(
        'Não foi possível renovar o convite. Verifique sua conexão e tente novamente.',
      );
    }
  }

  async function revokeInvitation(invitation: PendingInvitation) {
    feedback.setError('');
    feedback.setNotice('');
    setManualInviteUrl('');
    try {
      const response = await apiFetch(`/api/settings/invitations/${invitation.id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        feedback.setError('Não foi possível revogar o convite.');
        return;
      }
      feedback.setNotice(`Convite para ${invitation.email} revogado.`);
      await feedback.reload();
    } catch {
      feedback.setError(
        'Não foi possível revogar o convite. Verifique sua conexão e tente novamente.',
      );
    }
  }

  async function savePermissions(member: TeamMember, form: HTMLFormElement) {
    const data = new FormData(form);
    const selected = permissions.filter((permission) => data.get(permission) === 'on');
    feedback.setError('');
    feedback.setNotice('');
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
        feedback.setError('Não foi possível salvar as permissões.');
        return;
      }
      feedback.setNotice(`Permissões de ${member.displayName ?? member.email} atualizadas.`);
      await feedback.reload();
    } catch {
      feedback.setError(
        'Não foi possível salvar as permissões. Verifique sua conexão e tente novamente.',
      );
    }
  }

  async function revokeMember(member: TeamMember) {
    feedback.setError('');
    feedback.setNotice('');
    try {
      const response = await apiFetch(
        `/api/settings/team/${encodeURIComponent(member.authSubject)}`,
        { method: 'DELETE', credentials: 'include' },
      );
      if (!response.ok) {
        feedback.setError('Não foi possível revogar o acesso.');
        return;
      }
      feedback.setNotice(`Acesso de ${member.displayName ?? member.email} revogado.`);
      await feedback.reload();
    } catch {
      feedback.setError(
        'Não foi possível revogar o acesso. Verifique sua conexão e tente novamente.',
      );
    }
  }

  return (
    <Section
      title="Acessos e permissões"
      meta={`${view.team.length} ${view.team.length === 1 ? 'integrante' : 'integrantes'}`}
    >
      {view.canManageTeam ? (
        <form className="team-invite-form profile-form" onSubmit={inviteMember}>
          <Field
            label="E-mail do integrante"
            id="invite-email"
            control={(fieldProps) => (
              <input {...fieldProps} name="email" type="email" autoComplete="email" required />
            )}
          />
          <fieldset className="profile-fieldset profile-permissions">
            <legend>Permissões ao aceitar</legend>
            {permissions.map((permission) => (
              <label key={permission}>
                <input name={permission} type="checkbox" />
                {permissionLabels[permission]}
              </label>
            ))}
          </fieldset>
          <Button variant="primary" type="submit">
            Gerar convite
          </Button>
        </form>
      ) : (
        <EmptyState
          title="Você não tem permissão para gerenciar a equipe."
          description="Peça ao proprietário para conceder a permissão Gerenciar equipe."
          action={
            <a
              className="ui-button"
              data-variant="soft"
              href={`mailto:${props.ownerEmail}?subject=${encodeURIComponent('Permissão de equipe no Pulso')}`}
            >
              Falar com o proprietário
            </a>
          }
        />
      )}

      {view.canManageTeam ? (
        <>
          {manualInviteUrl ? (
            <div className="manual-invite-link profile-invite-link">
              <label>
                Link do convite
                <input value={manualInviteUrl} readOnly />
              </label>
              <Button
                variant="soft"
                onClick={() => void navigator.clipboard.writeText(manualInviteUrl)}
              >
                Copiar link
              </Button>
            </div>
          ) : null}

          <div className="profile-subsection">
            <h3 className="profile-subtitle">Convites pendentes</h3>
            {view.pendingInvites.length ? (
              <div className="pending-invites">
                <div className="pending-invite-list">
                  {view.pendingInvites.map((invitation) => (
                    <article className="pending-invite" key={invitation.id}>
                      <div className="pending-invite-heading">
                        <div>
                          <strong>{invitation.email}</strong>
                          <span>Expira em {formatDate(invitation.expiresAt)}</span>
                        </div>
                        <Badge tone="info">
                          {invitation.deliveryStatus === 'SENT'
                            ? 'Enviado'
                            : invitation.deliveryStatus === 'FAILED'
                              ? 'Falha no envio'
                              : 'Aguardando aceite'}
                        </Badge>
                      </div>
                      <div
                        className="pending-invite-permissions"
                        aria-label="Permissões do convite"
                      >
                        {invitation.permissions.length ? (
                          invitation.permissions.map((permission) => (
                            <Badge key={permission} tone="neutral">
                              {permissionLabels[permission]}
                            </Badge>
                          ))
                        ) : (
                          <Badge tone="neutral">Sem permissões sensíveis</Badge>
                        )}
                      </div>
                      <div className="team-actions profile-actions">
                        <Button
                          variant="soft"
                          size="sm"
                          onClick={() => void resendInvitation(invitation)}
                        >
                          Renovar convite
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void revokeInvitation(invitation)}
                        >
                          Revogar convite
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            ) : (
              <p className="profile-hint">Nenhum convite pendente.</p>
            )}
          </div>

          <div className="profile-subsection">
            <h3 className="profile-subtitle">Equipe</h3>
            <div className="team-list profile-list">
              {view.team.map((member) =>
                member.role === 'OWNER' ? (
                  <article className="team-member profile-list-item" key={member.authSubject}>
                    <div className="profile-list-copy">
                      <strong>{member.displayName ?? member.email}</strong>
                      <span>{member.email}</span>
                    </div>
                    <span className="owner-badge">Proprietário · acesso total</span>
                  </article>
                ) : (
                  <form
                    className="team-member permission-form profile-list-item"
                    key={member.authSubject}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void savePermissions(member, event.currentTarget);
                    }}
                  >
                    <div className="team-member-identity profile-list-copy">
                      <strong>{member.displayName ?? member.email}</strong>
                      <span>{member.email}</span>
                    </div>
                    <fieldset className="profile-fieldset profile-permissions">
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
                    <div className="team-actions profile-actions">
                      <Button variant="primary" type="submit">
                        Salvar permissões
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void revokeMember(member)}>
                        Revogar acesso
                      </Button>
                    </div>
                  </form>
                ),
              )}
            </div>
          </div>
        </>
      ) : null}
    </Section>
  );
}
