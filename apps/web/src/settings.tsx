import { type FormEvent, useEffect, useState } from 'react';
import { AiUsageCard } from './ai-usage.js';
import { apiFetch } from './api.js';
import { AssistantCatalog } from './assistant-catalog.js';
import {
  CompanyDataTab,
  type ProfileTabId,
  ProfileTabList,
  tabFromLocation,
  WhatsAppTab,
} from './company-profile-tabs.js';
import { usePanelResource } from './panel-resource.js';
import { SubscriptionPanel } from './subscription-panel.js';

type TeamPermission =
  | 'ASSUMIR_CHAT'
  | 'APROVAR_PAGAMENTOS'
  | 'VISUALIZAR_ORCAMENTOS'
  | 'APROVAR_REJEITAR_ORCAMENTOS'
  | 'GERENCIAR_EQUIPE';

type PixKeyType = 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';

type PaymentMethod = {
  id: string;
  method: 'PIX';
  label: string;
  pixKeyType: PixKeyType;
  pixKey: string;
  recipientName: string;
  isDefault: boolean;
};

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
  canManagePaymentMethods: boolean;
  canEditPaymentNotIdentifiedText: boolean;
  canRequestPlaybookChange: boolean;
  viewerPermissions: TeamPermission[];
  whatsapp: { connected: boolean; integrationCount: number };
  paymentMethods: PaymentMethod[];
  paymentNotIdentifiedText: string;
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

const pixKeyTypeLabels: Record<PixKeyType, string> = {
  CPF: 'CPF',
  CNPJ: 'CNPJ',
  EMAIL: 'E-mail',
  PHONE: 'Telefone',
  RANDOM: 'Chave aleatória',
};

async function loadSettings(signal?: AbortSignal): Promise<SettingsView> {
  const response = await apiFetch('/api/settings', signal ? { signal } : {});
  if (!response.ok) throw new Error('settings_failed');
  return response.json() as Promise<SettingsView>;
}

export function SettingsPage(props: {
  tenantId: string;
  isOwner: boolean;
  ownerName: string | null;
  ownerEmail: string;
}) {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manualInviteUrl, setManualInviteUrl] = useState('');
  const [tab, setTabState] = useState<ProfileTabId>(tabFromLocation);
  useEffect(() => {
    const sync = () => {
      if (window.location.hash.startsWith('#perfil/')) setTabState(tabFromLocation());
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const setTab = (next: ProfileTabId) => {
    setError('');
    setNotice('');
    setTabState(next);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}#perfil/${next}`,
    );
  };

  const settingsResource = usePanelResource<SettingsView>({
    key: () => `settings:${props.tenantId}`,
    load: (signal) => loadSettings(signal),
    classifyError: () => ({ message: 'Não foi possível carregar as configurações.' }),
    onData: setSettings,
    onError: (message) => setError(message ?? ''),
  });

  async function persistPaymentMethods(methods: PaymentMethod[], successMessage: string) {
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/settings/payment-methods', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          methods: methods.map(({ label, pixKeyType, pixKey, recipientName, isDefault }) => ({
            label,
            pixKeyType,
            pixKey,
            recipientName,
            isDefault,
          })),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(
          body?.error === 'invalid_pix_key'
            ? 'A chave PIX não corresponde ao tipo selecionado.'
            : body?.error === 'duplicate_pix_key'
              ? 'Essa chave PIX já está cadastrada.'
              : body?.error === 'missing_permission'
                ? 'Somente o proprietário pode alterar as chaves de pagamento.'
                : 'Não foi possível salvar as chaves de pagamento.',
        );
        return false;
      }
      setNotice(successMessage);
      await settingsResource.reload();
      return true;
    } catch {
      setError('Não foi possível salvar as chaves de pagamento. Verifique sua conexão.');
      return false;
    }
  }

  async function addPaymentMethod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const label = String(form.get('label') ?? '').trim();
    const recipientName = String(form.get('recipientName') ?? '').trim();
    const pixKeyType = String(form.get('pixKeyType') ?? '') as PixKeyType;
    const pixKey = String(form.get('pixKey') ?? '').trim();
    if (!label || !recipientName || !pixKey || !pixKeyTypeLabels[pixKeyType]) return;
    const shouldBeDefault = settings.paymentMethods.length === 0 || form.get('isDefault') === 'on';
    const next = [
      ...settings.paymentMethods.map((method) => ({
        ...method,
        isDefault: shouldBeDefault ? false : method.isDefault,
      })),
      {
        id: `new-${Date.now()}`,
        method: 'PIX' as const,
        label,
        pixKeyType,
        pixKey,
        recipientName,
        isDefault: shouldBeDefault,
      },
    ];
    if (await persistPaymentMethods(next, 'Chave PIX adicionada.')) formElement.reset();
  }

  async function makeDefaultPaymentMethod(id: string) {
    if (!settings) return;
    await persistPaymentMethods(
      settings.paymentMethods.map((method) => ({ ...method, isDefault: method.id === id })),
      'Chave PIX padrão atualizada.',
    );
  }

  async function removePaymentMethod(id: string) {
    if (!settings) return;
    const remaining = settings.paymentMethods.filter((method) => method.id !== id);
    if (remaining.length > 0 && !remaining.some((method) => method.isDefault)) {
      remaining[0] = { ...remaining[0]!, isDefault: true };
    }
    await persistPaymentMethods(remaining, 'Chave PIX removida.');
  }

  async function savePaymentNotIdentifiedText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = String(new FormData(event.currentTarget).get('message') ?? '').trim();
    if (!message) return;
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/settings/payment-not-identified-text', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      if (!response.ok) {
        setError(
          response.status === 403
            ? 'Seu acesso não permite alterar o texto de pagamento.'
            : 'Não foi possível salvar o texto.',
        );
        return;
      }
      setNotice('Texto de Pagamento não identificado salvo.');
      await settingsResource.reload();
    } catch {
      setError('Não foi possível salvar o texto. Verifique sua conexão.');
    }
  }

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
      await settingsResource.reload();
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
      await settingsResource.reload();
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
      await settingsResource.reload();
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
      await settingsResource.reload();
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
      await settingsResource.reload();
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
      setNotice('Solicitação de alteração enviada.');
      await settingsResource.reload();
    } catch {
      setError('Não foi possível registrar o pedido. Verifique sua conexão e tente novamente.');
    }
  }

  return (
    <section className="settings-page" aria-label="Perfil da empresa">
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

      <ProfileTabList active={tab} onSelect={setTab} />
      <div className="profile-tab-panel" role="tabpanel" aria-labelledby={`profile-tab-${tab}`}>
        {tab === 'dados' ? (
          <CompanyDataTab />
        ) : tab === 'whatsapp' ? (
          <WhatsAppTab />
        ) : tab === 'produtos' ? (
          <AssistantCatalog />
        ) : tab === 'assinatura' ? (
          props.isOwner ? (
            <SubscriptionPanel
              defaultCustomer={{ name: props.ownerName ?? '', email: props.ownerEmail }}
            />
          ) : (
            <p className="empty-state">Somente o proprietário gerencia a assinatura.</p>
          )
        ) : !settings ? (
          <p className="empty-state">Carregando o perfil da empresa…</p>
        ) : tab === 'assistente' ? (
          <>
            <section className="settings-card" aria-labelledby="assistant-tab-title">
              <span className="eyebrow">Meu Assistente</span>
              <h2 id="assistant-tab-title">Versão publicada</h2>
              {settings.playbook ? (
                <>
                  <p>
                    Versão <strong>{settings.playbook.version}</strong>, publicada em{' '}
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
                <p>Nenhuma versão publicada ainda.</p>
              )}
              <a className="profile-assistant-link" href="#assistente">
                Abrir Meu Assistente
              </a>
            </section>
            <AiUsageCard key={props.tenantId} expectedTenantId={props.tenantId} />
          </>
        ) : tab === 'pagamento' ? (
          <>
            <section className="settings-card" aria-labelledby="payment-methods-title">
              <div className="settings-section-heading">
                <div>
                  <span className="eyebrow">Pagamento</span>
                  <h2 id="payment-methods-title">Chaves Pix</h2>
                  <p>
                    A IA usa somente a chave padrão quando as regras de atendimento autorizarem a
                    cobrança via Pix.
                  </p>
                </div>
              </div>
              {settings.canManagePaymentMethods ? (
                <>
                  <form className="team-invite-form" onSubmit={addPaymentMethod}>
                    <label>
                      Rótulo
                      <input
                        name="label"
                        placeholder="Ex.: Pix principal"
                        maxLength={80}
                        required
                      />
                    </label>
                    <label>
                      Favorecido
                      <input
                        name="recipientName"
                        placeholder="Nome que o cliente verá"
                        maxLength={160}
                        required
                      />
                    </label>
                    <label>
                      Tipo da chave
                      <select name="pixKeyType" defaultValue="PHONE">
                        {(Object.keys(pixKeyTypeLabels) as PixKeyType[]).map((type) => (
                          <option key={type} value={type}>
                            {pixKeyTypeLabels[type]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Chave PIX
                      <input name="pixKey" placeholder="Digite a chave" maxLength={320} required />
                    </label>
                    {settings.paymentMethods.length > 0 ? (
                      <label>
                        <input name="isDefault" type="checkbox" /> Usar como chave padrão
                      </label>
                    ) : null}
                    <button type="submit">Adicionar chave</button>
                  </form>

                  <div className="team-list">
                    {settings.paymentMethods.length === 0 ? (
                      <p className="empty-state compact-empty">
                        Nenhuma chave PIX cadastrada. A IA não enviará dados de pagamento até uma
                        chave ser configurada.
                      </p>
                    ) : (
                      settings.paymentMethods.map((method) => (
                        <article className="team-member" key={method.id}>
                          <div>
                            <strong>
                              {method.label} {method.isDefault ? '• Padrão' : ''}
                            </strong>
                            <span>
                              {pixKeyTypeLabels[method.pixKeyType]}: {method.pixKey}
                            </span>
                            <span>Favorecido: {method.recipientName}</span>
                          </div>
                          <div className="team-actions">
                            {!method.isDefault ? (
                              <button
                                type="button"
                                onClick={() => void makeDefaultPaymentMethod(method.id)}
                              >
                                Usar como padrão
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => void removePaymentMethod(method.id)}
                            >
                              Remover
                            </button>
                          </div>
                        </article>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <p>Somente o proprietário pode alterar as chaves de pagamento.</p>
              )}
            </section>

            <section className="settings-card" aria-labelledby="payment-text-title">
              <div className="settings-section-heading">
                <div>
                  <span className="eyebrow">Pagamento</span>
                  <h2 id="payment-text-title">Texto de Pagamento não identificado</h2>
                  <p>
                    Texto pronto que o card do CRM abre para revisão antes de avisar o cliente que o
                    comprovante não foi identificado.
                  </p>
                </div>
              </div>
              {settings.canEditPaymentNotIdentifiedText ? (
                <form className="team-invite-form" onSubmit={savePaymentNotIdentifiedText}>
                  <label>
                    Mensagem padrão
                    <textarea
                      name="message"
                      rows={3}
                      maxLength={2_000}
                      defaultValue={settings.paymentNotIdentifiedText}
                      required
                    />
                  </label>
                  <button type="submit">Salvar texto</button>
                </form>
              ) : (
                <p>{settings.paymentNotIdentifiedText}</p>
              )}
            </section>
          </>
        ) : tab === 'privacidade' ? (
          <section className="settings-card retention-settings" aria-labelledby="retention-title">
            <div>
              <span className="eyebrow">Privacidade</span>
              <h2 id="retention-title">Política de retenção</h2>
            </div>
            <dl className="retention-grid">
              <div>
                <dt>Mídia bruta</dt>
                <dd>
                  {settings.retention.rawMediaDaysAfterOpportunityClose} dias após o encerramento da
                  negociação
                </dd>
              </div>
              <div>
                <dt>Mensagens e transcrições</dt>
                <dd>
                  {settings.retention.messagesDaysAfterOpportunityClose} dias após o encerramento da
                  negociação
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
        ) : (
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
        )}
      </div>
    </section>
  );
}
