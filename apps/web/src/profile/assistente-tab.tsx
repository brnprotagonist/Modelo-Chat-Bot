import { useState } from 'react';
import { AiUsageCard } from '../ai-usage.js';
import { apiFetch } from '../api.js';
import { formatDateTime } from '../format-date.js';
import { usePanelResource } from '../panel-resource.js';
import { Badge, Button, EmptyState, Section } from '../ui/index.js';
import { type ProfileFeedback, ProfileTabSkeleton } from './shared.js';
import './assistente.css';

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

/** Rascunho salvo: só o estado real que a API devolve, nunca uma versão inventada. */
function SavedDraft({ updatedAt }: { updatedAt: string }) {
  return (
    <div className="perfil-assistente-row">
      <div className="perfil-assistente-row-copy">
        <strong>Rascunho salvo</strong>
        <span>Salvo em {formatDateTime(updatedAt)}. Ainda não publicado no WhatsApp.</span>
      </div>
      <Badge tone="warning">Rascunho</Badge>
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
    <Section
      title="Versão publicada"
      action={
        <a className="ui-button" data-variant="soft" data-size="sm" href="#assistente">
          Abrir Meu Assistente
        </a>
      }
    >
      {error ? (
        <div className="perfil-assistente-feedback">
          <p className="profile-feedback" data-tone="error" role="alert">
            {error}
          </p>
          <Button variant="soft" onClick={() => void resource.reload()}>
            Tentar de novo
          </Button>
        </div>
      ) : !view ? (
        <ProfileTabSkeleton rows={2} />
      ) : active ? (
        <>
          <div className="perfil-assistente-rows">
            <div className="perfil-assistente-row">
              <div className="perfil-assistente-row-copy">
                <strong>Versão {activeVersion} ativa no WhatsApp.</strong>
                <span>
                  Versão publicada em {formatDateTime(active.publishedAt)} por {active.publishedBy}.
                </span>
              </div>
              <Badge tone="success">Publicada</Badge>
            </div>
            {draft && draftDiffers ? <SavedDraft updatedAt={draft.updatedAt} /> : null}
          </div>
          {previous.length ? (
            <div className="perfil-assistente-subsection">
              <h3 className="perfil-assistente-subtitle">Versões anteriores</h3>
              <ul className="perfil-assistente-history">
                {previous.map((item) => (
                  <li key={item.version}>
                    <strong>Versão {item.version}</strong>
                    <span>{formatDateTime(item.publishedAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <EmptyState
            title="Nenhuma versão publicada ainda"
            description="Depois de explicar o negócio e testar a IA, a publicação aparece aqui."
            flat
          />
          {draft ? <SavedDraft updatedAt={draft.updatedAt} /> : null}
        </>
      )}
      {props.canRequestPlaybookChange ? (
        <div className="profile-form-actions">
          <Button variant="primary" onClick={props.onRequestChange}>
            Solicitar alteração
          </Button>
        </div>
      ) : null}
    </Section>
  );
}

/** Aba Meu Assistente: a versão publicada e o consumo de IA reais da empresa. */
export function AssistenteTab(props: {
  tenantId: string;
  canRequestPlaybookChange: boolean;
  feedback: ProfileFeedback;
}) {
  async function requestPlaybookChange() {
    props.feedback.setError('');
    props.feedback.setNotice('');
    try {
      const response = await apiFetch('/api/settings/playbook/change-request', {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        props.feedback.setError('Não foi possível registrar o pedido de alteração.');
        return;
      }
      props.feedback.setNotice('Solicitação de alteração enviada.');
      await props.feedback.reload();
    } catch {
      props.feedback.setError(
        'Não foi possível registrar o pedido. Verifique sua conexão e tente novamente.',
      );
    }
  }

  return (
    <div className="perfil-assistente">
      <PublishedAssistantVersion
        key={props.tenantId}
        tenantId={props.tenantId}
        canRequestPlaybookChange={props.canRequestPlaybookChange}
        onRequestChange={() => void requestPlaybookChange()}
      />
      <AiUsageCard key={props.tenantId} expectedTenantId={props.tenantId} />
    </div>
  );
}
