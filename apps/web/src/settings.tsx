import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { AiUsageCard } from './ai-usage.js';
import { apiFetch } from './api.js';
import { AssistantCatalog } from './assistant-catalog.js';
import {
  CompanyDataTab,
  IntegrationsTab,
  type ProfileTabId,
  ProfileTabSkeleton,
  profileTabs,
  tabFromLocation,
  WhatsAppTab,
} from './company-profile-tabs.js';
import { usePanelResource } from './panel-resource.js';
import { SubscriptionPanel } from './subscription-panel.js';
import { Badge, Button, EmptyState, ErrorState, Field, Page, Section, Tabs } from './ui/index.js';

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
  billingEnabled: boolean;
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

const playbookSourceLabels: Record<string, string> = {
  'catalogo-aprovado': 'Catálogo aprovado',
  'catalog:approved': 'Catálogo aprovado',
  'catalog-reference-set': 'Catálogo de referência',
  'validacao-proprietario': 'Validado pelo dono',
  'owner:validation': 'Validado pelo dono',
  playbook: 'Playbook da empresa',
};

/** Rótulo humano para a fonte do Playbook; código cru nunca chega à tela. */
export function playbookSourceLabel(source: string) {
  const key = source.trim();
  const file = key.split(/[\\/]/).pop() ?? key;
  const base = file.replace(/\.[a-z0-9]+$/i, '');
  const known = playbookSourceLabels[key.toLowerCase()] ?? playbookSourceLabels[base.toLowerCase()];
  if (known) return known;
  const words = base
    .replace(/[-_:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!words) return 'Fonte do Playbook';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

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

type PublishedAssistantProfile = {
  version: number;
  draftRevision: number;
  assistantName: string;
  publishedAt: string;
  publishedBy: string;
};

type AssistantPublicationView = {
  enabled: boolean;
  draft: {
    revision: number;
    updatedAt: string;
    assistantName: string;
  } | null;
  publishedVersion?: number;
  publishedProfile?: PublishedAssistantProfile | null;
  publishedHistory?: PublishedAssistantProfile[];
};

async function loadAssistantPublication(signal?: AbortSignal): Promise<AssistantPublicationView> {
  const response = await apiFetch('/api/settings/assistant', signal ? { signal } : {});
  if (!response.ok) throw new Error('assistant_publication_failed');
  return response.json() as Promise<AssistantPublicationView>;
}

function publicationDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR');
}

function SavedDraft({ updatedAt }: { updatedAt: string }) {
  return (
    <div className="profile-subsection">
      <div className="publication-heading">
        <h3 className="profile-subtitle">Rascunho salvo</h3>
        <Badge tone="warning">Rascunho</Badge>
      </div>
      <p className="profile-hint">
        Salvo em {publicationDate(updatedAt)}. Ainda não publicado no WhatsApp.
      </p>
    </div>
  );
}

/**
 * Lê a mesma fonte que o WhatsApp usa para atender (`assistant_profile_active`),
 * não o Playbook antigo. Recarrega ao montar a aba e quando a janela volta a ficar
 * visível, porque publicar e salvar rascunho acontecem na página Meu Assistente.
 */
function PublishedAssistantVersion(props: {
  tenantId: string;
  canRequestPlaybookChange: boolean;
  onRequestChange: () => void;
}) {
  const [view, setView] = useState<AssistantPublicationView | null>(null);
  const [error, setError] = useState('');
  const resource = usePanelResource<AssistantPublicationView>({
    key: () => `assistant-publication:${props.tenantId}`,
    load: (signal) => loadAssistantPublication(signal),
    wakeOnFocus: true,
    clearOnKeyChange: true,
    classifyError: () => ({ message: 'Não foi possível carregar a versão publicada.' }),
    onData: setView,
    onError: (message) => setError(message ?? ''),
    onClear: () => {
      setView(null);
      setError('');
    },
  });

  const activeVersion = view?.publishedVersion ?? 0;
  const history = view?.publishedHistory ?? [];
  const active =
    view?.publishedProfile ?? history.find((item) => item.version === activeVersion) ?? null;
  const previous = history.filter((item) => item.version !== activeVersion);
  const draft = view?.draft ?? null;
  const draftDiffers = Boolean(draft && (!active || draft.revision !== active.draftRevision));

  return (
    <Section title="Versão publicada">
      {error ? (
        <>
          <p className="profile-feedback" data-tone="error" role="alert">
            {error}
          </p>
          <Button variant="soft" onClick={() => void resource.reload()}>
            Tentar de novo
          </Button>
        </>
      ) : !view ? (
        <ProfileTabSkeleton rows={2} />
      ) : active ? (
        <>
          <p className="profile-text">
            <strong>Versão {activeVersion} ativa no WhatsApp.</strong>
          </p>
          <p className="profile-text">
            Versão publicada em {publicationDate(active.publishedAt)} por {active.publishedBy}.
          </p>
          {previous.length ? (
            <div className="profile-subsection">
              <h3 className="profile-subtitle">Versões anteriores</h3>
              <ul className="profile-list publication-history">
                {previous.map((item) => (
                  <li className="profile-list-item" key={item.version}>
                    <div className="profile-list-copy">
                      <strong>Versão {item.version}</strong>
                      <span>{publicationDate(item.publishedAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {draft && draftDiffers ? <SavedDraft updatedAt={draft.updatedAt} /> : null}
        </>
      ) : (
        <>
          <EmptyState
            title="Nenhuma versão publicada ainda"
            description="Depois de explicar o negócio e testar a IA, a publicação aparece aqui."
            action={
              <a className="ui-button" data-variant="soft" href="#assistente">
                Abrir Meu Assistente
              </a>
            }
          />
          {draft ? <SavedDraft updatedAt={draft.updatedAt} /> : null}
        </>
      )}
      <div className="profile-form-actions">
        {props.canRequestPlaybookChange ? (
          <Button variant="primary" onClick={props.onRequestChange}>
            Solicitar alteração
          </Button>
        ) : null}
        <a className="profile-link" href="#assistente">
          Abrir Meu Assistente
        </a>
      </div>
    </Section>
  );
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
    // Um erro de carregamento precisa sobreviver à troca de aba, senão a aba
    // nova mostra esqueleto para sempre. Erros de ação somem porque há dados.
    if (settings) {
      setError('');
      setNotice('');
    }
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

  function renderSettingsTab(content: (view: SettingsView) => ReactNode) {
    if (!settings) {
      return error ? (
        <ErrorState
          title="Não foi possível carregar o perfil da empresa."
          description="Confira sua conexão e tente de novo."
          onRetry={() => void settingsResource.reload()}
        />
      ) : (
        <ProfileTabSkeleton rows={5} />
      );
    }
    return content(settings);
  }

  const tabs = profileTabs.map((entry) => ({
    id: entry.id,
    label: entry.label,
    content:
      entry.id === 'dados' ? (
        <CompanyDataTab />
      ) : entry.id === 'whatsapp' ? (
        renderSettingsTab((view) => <WhatsAppTab whatsapp={view.whatsapp} />)
      ) : entry.id === 'integracoes' ? (
        <IntegrationsTab />
      ) : entry.id === 'produtos' ? (
        <AssistantCatalog />
      ) : entry.id === 'assinatura' ? (
        props.isOwner ? (
          renderSettingsTab((view) => (
            <SubscriptionPanel
              billingEnabled={view.billingEnabled === true}
              defaultCustomer={{ name: props.ownerName ?? '', email: props.ownerEmail }}
            />
          ))
        ) : (
          <EmptyState
            title="Somente o proprietário gerencia a assinatura."
            description="Peça ao proprietário para mudar o plano ou a forma de pagamento."
            action={
              <a
                className="ui-button"
                data-variant="soft"
                href={`mailto:${props.ownerEmail}?subject=${encodeURIComponent('Assinatura da empresa no Pulso')}`}
              >
                Falar com o proprietário
              </a>
            }
          />
        )
      ) : entry.id === 'assistente' ? (
        renderSettingsTab((view) => (
          <>
            <PublishedAssistantVersion
              key={props.tenantId}
              tenantId={props.tenantId}
              canRequestPlaybookChange={view.canRequestPlaybookChange}
              onRequestChange={() => void requestPlaybookChange()}
            />
            <AiUsageCard key={props.tenantId} expectedTenantId={props.tenantId} />
          </>
        ))
      ) : entry.id === 'pagamento' ? (
        renderSettingsTab((view) => (
          <>
            <Section
              title="Chaves Pix"
              meta={view.paymentMethods.length ? `${view.paymentMethods.length} de 5` : undefined}
            >
              <p className="profile-hint">
                A IA usa somente a chave padrão quando as regras de atendimento autorizarem a
                cobrança via Pix.
              </p>
              {view.canManagePaymentMethods ? (
                <>
                  <form className="team-invite-form profile-form" onSubmit={addPaymentMethod}>
                    <div className="profile-form-grid">
                      <Field
                        label="Rótulo"
                        id="pix-label"
                        control={(fieldProps) => (
                          <input
                            {...fieldProps}
                            name="label"
                            placeholder="Ex.: Pix principal"
                            maxLength={80}
                            required
                          />
                        )}
                      />
                      <Field
                        label="Favorecido"
                        id="pix-recipient"
                        hint="Nome que o cliente verá."
                        control={(fieldProps) => (
                          <input
                            {...fieldProps}
                            name="recipientName"
                            placeholder="Nome que o cliente verá"
                            maxLength={160}
                            required
                          />
                        )}
                      />
                      <Field
                        label="Tipo da chave"
                        id="pix-key-type"
                        control={(fieldProps) => (
                          <select {...fieldProps} name="pixKeyType" defaultValue="PHONE">
                            {(Object.keys(pixKeyTypeLabels) as PixKeyType[]).map((type) => (
                              <option key={type} value={type}>
                                {pixKeyTypeLabels[type]}
                              </option>
                            ))}
                          </select>
                        )}
                      />
                      <Field
                        label="Chave PIX"
                        id="pix-key"
                        control={(fieldProps) => (
                          <input
                            {...fieldProps}
                            name="pixKey"
                            placeholder="Digite a chave"
                            maxLength={320}
                            required
                          />
                        )}
                      />
                    </div>
                    {view.paymentMethods.length > 0 ? (
                      <label className="profile-check">
                        <input name="isDefault" type="checkbox" /> Usar como chave padrão
                      </label>
                    ) : null}
                    <Button variant="primary" type="submit">
                      Adicionar chave
                    </Button>
                  </form>

                  <div className="team-list profile-list">
                    {view.paymentMethods.length === 0 ? (
                      <EmptyState
                        title="Nenhuma chave Pix cadastrada"
                        description="A IA não envia dados de pagamento até uma chave ser configurada."
                        action={
                          <Button
                            variant="soft"
                            onClick={() => document.getElementById('pix-key')?.focus()}
                          >
                            Cadastrar chave
                          </Button>
                        }
                      />
                    ) : (
                      view.paymentMethods.map((method) => (
                        <article className="team-member profile-list-item" key={method.id}>
                          <div className="profile-list-copy">
                            <strong>
                              {method.label}{' '}
                              {method.isDefault ? <Badge tone="success">Padrão</Badge> : null}
                            </strong>
                            <span>
                              {pixKeyTypeLabels[method.pixKeyType]}: {method.pixKey}
                            </span>
                            <span>Favorecido: {method.recipientName}</span>
                          </div>
                          <div className="team-actions profile-actions">
                            {!method.isDefault ? (
                              <Button
                                variant="soft"
                                size="sm"
                                onClick={() => void makeDefaultPaymentMethod(method.id)}
                              >
                                Usar como padrão
                              </Button>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void removePaymentMethod(method.id)}
                            >
                              Remover
                            </Button>
                          </div>
                        </article>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <p className="profile-hint">
                  Somente o proprietário pode alterar as chaves de pagamento.
                </p>
              )}
            </Section>

            <Section title="Texto de Pagamento não identificado">
              <p className="profile-hint">
                Texto pronto que o card do CRM abre para revisão antes de avisar o cliente que o
                comprovante não foi identificado.
              </p>
              {view.canEditPaymentNotIdentifiedText ? (
                <form
                  className="team-invite-form profile-form"
                  onSubmit={savePaymentNotIdentifiedText}
                >
                  <Field
                    label="Mensagem padrão"
                    id="payment-not-identified-text"
                    control={(fieldProps) => (
                      <textarea
                        {...fieldProps}
                        name="message"
                        rows={3}
                        maxLength={2_000}
                        defaultValue={view.paymentNotIdentifiedText}
                        required
                      />
                    )}
                  />
                  <Button variant="primary" type="submit">
                    Salvar texto
                  </Button>
                </form>
              ) : (
                <p className="profile-text">{view.paymentNotIdentifiedText}</p>
              )}
            </Section>
          </>
        ))
      ) : entry.id === 'privacidade' ? (
        renderSettingsTab((view) => (
          <Section title="Política de retenção">
            <dl className="retention-grid">
              <div>
                <dt>Mídia bruta</dt>
                <dd>
                  {view.retention.rawMediaDaysAfterOpportunityClose} dias após o encerramento da
                  negociação
                </dd>
              </div>
              <div>
                <dt>Mensagens e transcrições</dt>
                <dd>
                  {view.retention.messagesDaysAfterOpportunityClose} dias após o encerramento da
                  negociação
                </dd>
              </div>
              <div>
                <dt>Memória comercial estruturada</dt>
                <dd>
                  {view.retention.commercialMemoryMonthsAfterLastActivity} meses desde a última
                  atividade
                </dd>
              </div>
              <div>
                <dt>Logs técnicos comuns</dt>
                <dd>{view.retention.technicalLogsDays} dias</dd>
              </div>
              <div>
                <dt>Auditoria comercial crítica</dt>
                <dd>{view.retention.criticalAuditMonths} meses, salvo obrigação superior</dd>
              </div>
            </dl>
          </Section>
        ))
      ) : (
        renderSettingsTab((view) => (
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
                    <input
                      {...fieldProps}
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                    />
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
                                <span>
                                  Expira em{' '}
                                  {new Date(invitation.expiresAt).toLocaleDateString('pt-BR')}
                                </span>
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
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void revokeMember(member)}
                          >
                            Revogar acesso
                          </Button>
                        </div>
                      </form>
                    ),
                  )}
                </div>
              </>
            ) : null}
          </Section>
        ))
      ),
  }));

  return (
    <section className="profile-page" aria-label="Perfil da empresa">
      <Page
        title="Perfil da empresa"
        description="Dados, canais e permissões da empresa em um só lugar."
      >
        {error && settings ? (
          <p className="profile-feedback" data-tone="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="profile-feedback" data-tone="success" role="status">
            {notice}
          </p>
        ) : null}

        <Tabs
          key={tab}
          label="Abas do Perfil da empresa"
          initial={tab}
          tabs={tabs}
          onChange={(id) => setTab(id as ProfileTabId)}
        />
      </Page>
    </section>
  );
}
