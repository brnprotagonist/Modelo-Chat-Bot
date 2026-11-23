import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { Button, EmptyState, ErrorState, Page, Skeleton, useConfirm } from './ui/index.js';
import './assistant.css';
import { AssistantSimulator } from './assistant-simulator.js';
import { AssistantCatalog, AssistantServicePanel, type Item } from './assistant-catalog.js';
import {
  AssistantConfigurator,
  AssistantConfigurationSummary,
  companyBriefComplete,
  type ConfiguratorConfiguration,
  type ConfiguratorState,
} from './assistant-configurator.js';
import { AssistantPanel } from './assistant-panel.js';
import { SidePanelSection } from './ui/side-panel.js';

type Personality = 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
type CompanyConfiguration = Pick<
  ConfiguratorConfiguration,
  'businessSummary' | 'pricingPolicy' | 'requiredCustomerData' | 'handoffRules'
> & {
  catalogEntries: ConfiguratorConfiguration['proposedCatalogEntries'];
  configuratorRevision?: number | null;
};
function companyProposal(
  config: ConfiguratorConfiguration,
  sourceRevision: number | null,
): CompanyConfiguration {
  return {
    businessSummary: config.businessSummary,
    pricingPolicy: config.pricingPolicy,
    requiredCustomerData: config.requiredCustomerData,
    handoffRules: config.handoffRules,
    catalogEntries: config.proposedCatalogEntries,
    configuratorRevision: sourceRevision,
  };
}
/**
 * Um rascunho salvo que difere da versão publicada (ou tem texto sem nada
 * publicado) é do dono. Ele não pode ser sobrescrito por uma proposta nova
 * apenas porque a página recarregou e perdeu a marca em memória.
 */
function savedDraftNeedsProtection(
  draft: AssistantDraft | null | undefined,
  published: PublishedProfile | null | undefined,
) {
  if (!draft) return false;
  if (!published) {
    return Boolean(
      draft.assistantName.length ||
      draft.objectiveText.length ||
      (draft.instructionsText ?? '').length,
    );
  }
  return (
    draft.assistantName !== published.assistantName ||
    draft.objectiveText !== published.objectiveText ||
    (draft.instructionsText ?? '') !== (published.instructionsText ?? '')
  );
}
type AssistantDraft = {
  assistantName: string;
  personality: Personality;
  objectiveText: string;
  instructionsText: string;
  revision: number;
  updatedAt: string;
  companyConfiguration?: CompanyConfiguration | null;
};
type GuidanceSuggestion = {
  id: string;
  instructionsText: string;
  authoredBy: string;
  createdAt: string;
};
type PublishedProfile = Omit<AssistantDraft, 'revision' | 'updatedAt'> & {
  version: number;
  draftRevision: number;
  publishedAt: string;
};
type AssistantSettings = {
  enabled: boolean;
  canEdit: boolean;
  draft: AssistantDraft | null;
  publishedProfile?: PublishedProfile | null;
  publishedVersion?: number;
  publishedHistory?: PublishedProfile[];
  suggestions?: GuidanceSuggestion[];
  capabilities?: { simulation: boolean; publishing: boolean; configurator?: boolean };
};

const personalities: Array<{ value: Personality; label: string }> = [
  { value: 'FRIENDLY_CLOSE', label: 'simpático e próximo' },
  { value: 'PROFESSIONAL_DIRECT', label: 'profissional e objetivo' },
  { value: 'CASUAL_WELCOMING', label: 'descontraído e acolhedor' },
];
const suggestions = [
  {
    label: 'Orçamento',
    text: 'Entender a necessidade do cliente e coletar os detalhes para solicitar um orçamento.',
  },
  {
    label: 'Agendamento',
    text: 'Entender a necessidade do cliente e coletar suas preferências para solicitar um agendamento.',
  },
  {
    label: 'Atendimento',
    text: 'Acolher o cliente, esclarecer dúvidas com as informações disponíveis e encaminhar o que precisar de atendimento humano.',
  },
];
const endpoint = '/api/settings/assistant';

export function AssistantSettingsCard() {
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [sendingSuggestion, setSendingSuggestion] = useState(false);
  const [suggestionNotice, setSuggestionNotice] = useState('');
  const [suggestionError, setSuggestionError] = useState('');
  const [assistantName, setAssistantName] = useState('');
  const [personality, setPersonality] = useState<Personality>('FRIENDLY_CLOSE');
  const [objectiveText, setObjectiveText] = useState('');
  const [instructionsText, setInstructionsText] = useState('');
  const [companyConfiguration, setCompanyConfiguration] = useState<CompanyConfiguration | null>(
    null,
  );
  const [revision, setRevision] = useState(0);
  const [testedDraft, setTestedDraft] = useState<{ revision: number; session: number } | null>(
    null,
  );
  const [conflicted, setConflicted] = useState(false);
  const [reviewed, setReviewed] = useState<AssistantDraft | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishApproved, setPublishApproved] = useState(false);
  const [restoreVersion, setRestoreVersion] = useState(0);
  const [restoreApproved, setRestoreApproved] = useState(false);
  const [publicationMessage, setPublicationMessage] = useState('');
  const [publicationUnconfirmed, setPublicationUnconfirmed] = useState(false);
  const [mobileView, setMobileView] = useState<'chat' | 'simulator'>('chat');
  const [panel, setPanel] = useState<'company' | 'catalog' | 'advanced' | 'review' | null>(null);
  const confirm = useConfirm();
  const [configuratorState, setConfiguratorState] = useState<ConfiguratorState | null>(null);
  const [configuratorBusy, setConfiguratorBusy] = useState(false);
  const [catalogVisited, setCatalogVisited] = useState(false);
  const [serviceText, setServiceText] = useState('');
  const [highlightService, setHighlightService] = useState('');
  const serviceSubmit = useRef<() => void>(() => {});
  const [proposals, setProposals] = useState<ConfiguratorConfiguration['proposedCatalogEntries']>(
    [],
  );
  const [configurationGaps, setConfigurationGaps] = useState<string[]>([]);
  const [configurationRevision, setConfigurationRevision] = useState<number | null>(null);
  const reviewConfiguratorSession = useCallback((state: ConfiguratorState) => {
    setProposals(state.configuration.proposedCatalogEntries);
    setConfiguratorState(state);
    setConfigurationRevision(state.revision);
    setConfigurationGaps(state.missingFields);
    setPublishApproved(false);
  }, []);
  const simulatorRef = useRef<HTMLElement>(null);
  const configuratorRef = useRef<HTMLDivElement>(null);
  const publishButtonRef = useRef<HTMLButtonElement>(null);
  const publicationMessageRef = useRef<HTMLParagraphElement>(null);
  const focusPublicationMessage = useRef(false);
  // `manualTouched` libera o salvamento automático e é limpo quando ele conclui.
  // `manualEdits` guarda a edição do dono até ele aplicar uma proposta: um rascunho
  // salvo automaticamente continua sendo uma edição manual e não pode ser sobrescrito.
  // `ownerProtection` refaz essa marca ao carregar: sem ela, um recarregamento
  // esqueceria que o rascunho salvo é do dono.
  const manualTouched = useRef(false);
  const manualEdits = useRef(false);
  const ownerProtection = useRef(false);
  const latestDraft = useRef(settings?.draft);
  latestDraft.current = settings?.draft;
  const [proposalNeedsReview, setProposalNeedsReview] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());

  const ownerProtected = () => manualEdits.current || ownerProtection.current;

  function applyConfiguration(
    config: ConfiguratorConfiguration,
    missing: string[],
    resumedAt?: string,
    sourceRevision?: number,
  ) {
    // Resuming an older conversation must preserve the latest saved draft.
    if (
      resumedAt &&
      latestDraft.current &&
      Date.parse(latestDraft.current.updatedAt) >= Date.parse(resumedAt)
    ) {
      if (ownerProtected()) return;
      if (!latestDraft.current.companyConfiguration && config.proposedCatalogEntries.length) {
        setCompanyConfiguration(companyProposal(config, sourceRevision ?? configurationRevision));
        setNotice(
          'Os serviços da conversa anterior foram recuperados para revisão. Salve a configuração completa para testar.',
        );
      }
      return;
    }
    if (ownerProtected()) {
      setProposalNeedsReview(true);
      return;
    }
    setProposalNeedsReview(false);
    setAssistantName(config.assistantName || 'Assistente');
    setPersonality(config.personality);
    setObjectiveText(config.objectiveText || 'PENDENTE: definir o objetivo do atendimento.');
    setInstructionsText(config.instructionsText);
    setProposals(config.proposedCatalogEntries);
    setCompanyConfiguration(companyProposal(config, sourceRevision ?? configurationRevision));
    setConfigurationGaps(missing);
    setPublishApproved(false);
    // A proposta aplicada também precisa ser salva sozinha; ela não é edição manual.
    manualTouched.current = true;
    setNotice(
      'A configuração e os serviços estão no rascunho. Salve para testar; a publicação no WhatsApp exige sua revisão.',
    );
  }

  function openConfiguration() {
    setPanel(null);
    setMobileView('chat');
    requestAnimationFrame(() => {
      configuratorRef.current?.scrollIntoView({ block: 'start' });
      configuratorRef.current
        ?.querySelector<HTMLTextAreaElement>('textarea')
        ?.focus({ preventScroll: true });
    });
  }

  function openSimulator() {
    setPanel(null);
    setMobileView('simulator');
    requestAnimationFrame(() => {
      simulatorRef.current?.scrollIntoView({ block: 'start' });
      simulatorRef.current
        ?.querySelector<HTMLTextAreaElement>('textarea')
        ?.focus({ preventScroll: true });
    });
  }

  function openAdvanced() {
    setPanel('review');
  }
  function openCatalog() {
    setCatalogVisited(true);
    setPanel('catalog');
  }

  function applyCatalogEntries(entries: ConfiguratorConfiguration['proposedCatalogEntries']) {
    manualTouched.current = true;
    manualEdits.current = true;
    setCompanyConfiguration((previous) => ({
      businessSummary:
        previous?.businessSummary ?? configuratorState?.configuration.businessSummary ?? '',
      pricingPolicy: entries.some((item) => item.priceCents !== null) ? 'FIXED' : 'QUOTE_REQUIRED',
      requiredCustomerData:
        previous?.requiredCustomerData ??
        configuratorState?.configuration.requiredCustomerData ??
        '',
      handoffRules: previous?.handoffRules ?? configuratorState?.configuration.handoffRules ?? '',
      configuratorRevision: configurationRevision,
      catalogEntries: entries,
    }));
    setPublishApproved(false);
    setNotice(
      'Serviços preparados no rascunho. Salve para testar e revise para publicar junto do perfil.',
    );
  }

  function saveService(entry: Item) {
    const entries = companyConfiguration?.catalogEntries ?? proposals;
    applyCatalogEntries([...entries, { ...entry, currency: 'BRL' }]);
    setHighlightService(entry.name);
    setServiceText('');
    closePanel();
    setNotice(`Serviço "${entry.name}" adicionado à lista.`);
  }

  const controller = useRef<AbortController | null>(null);
  const generation = useRef(getSessionGeneration());
  const current = useCallback(
    () =>
      Boolean(controller.current && !controller.current.signal.aborted) &&
      generation.current === getSessionGeneration(),
    [],
  );

  const load = useCallback(
    async (signal: AbortSignal, review = false) => {
      setLoading(true);
      setLoadError('');
      try {
        const response = await apiFetch(endpoint, { signal });
        if (!current() || signal.aborted) return;
        if (response.status === 403) {
          setSettings(null);
          setLoadError(
            'Este acesso não tem permissão para configurar a IA. Volte à administração e abra a empresa com seu perfil de proprietário.',
          );
          return;
        }
        if (response.status === 404) {
          setSettings(null);
          setLoadError('Assistente ainda não está disponível para esta empresa.');
          return;
        }
        if (!response.ok) throw new Error('assistant_load_failed');
        const next = (await response.json()) as AssistantSettings;
        if (!current() || signal.aborted) return;
        setSettings(next);
        if (!next.enabled) return;
        if (review) {
          // Reviewing advances the revision only. The user's unsaved text stays intact.
          setReviewed(next.draft);
          setRevision(next.draft?.revision ?? 0);
          setConflicted(false);
          setError('');
          setNotice('Confira a versão salva abaixo e seu texto antes de salvar novamente.');
        } else {
          setAssistantName(next.draft?.assistantName ?? '');
          setPersonality(next.draft?.personality ?? 'FRIENDLY_CLOSE');
          setObjectiveText(next.draft?.objectiveText ?? '');
          setInstructionsText(next.draft?.instructionsText ?? '');
          setCompanyConfiguration(next.draft?.companyConfiguration ?? null);
          setRevision(next.draft?.revision ?? 0);
          setSavedAt(next.draft ? Date.parse(next.draft.updatedAt) || Date.now() : null);
          // A marca em memória não sobrevive ao recarregamento; o rascunho salvo
          // que difere do publicado é a prova de que a última edição foi do dono.
          const protectedSavedDraft = savedDraftNeedsProtection(next.draft, next.publishedProfile);
          ownerProtection.current = protectedSavedDraft;
          manualEdits.current = protectedSavedDraft;
        }
      } catch {
        if (current() && !signal.aborted) {
          setLoadError(
            'Não foi possível carregar todas as configurações. Verifique sua conexão e tente novamente.',
          );
        }
      } finally {
        if (current() && !signal.aborted) setLoading(false);
      }
    },
    [current],
  );

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  const valid =
    assistantName.trim().length >= 1 &&
    assistantName.length <= 60 &&
    objectiveText.trim().length >= 1 &&
    objectiveText.length <= 2000 &&
    instructionsText.length <= 2000;

  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!settings?.canEdit || saving || loading || conflicted || !valid || !current()) return;
    setSaving(true);
    setError('');
    setNotice('');
    setSaveFailed(false);
    try {
      const response = await apiFetch(endpoint, {
        method: 'PUT',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          assistantName: assistantName.trim(),
          personality,
          objectiveText: objectiveText.trim(),
          instructionsText: instructionsText.trim(),
          ...(companyConfiguration
            ? {
                companyConfiguration: {
                  ...companyConfiguration,
                  configuratorRevision:
                    configurationRevision ?? companyConfiguration.configuratorRevision,
                },
              }
            : {}),
          revision,
        }),
      });
      if (!current()) return;
      if (response.status === 409) {
        setConflicted(true);
        setReviewed(null);
        setError(
          'Este rascunho foi alterado em outra sessão. Revise a versão salva antes de tentar novamente. Seu texto foi preservado.',
        );
        return;
      }
      if (response.status === 403) {
        setSettings((previous) => (previous ? { ...previous, canEdit: false } : previous));
        setError('Você não tem permissão para editar este rascunho. Seu texto foi preservado.');
        return;
      }
      if (response.status === 404) {
        setSaveFailed(true);
        setError(
          'Não foi possível salvar: o assistente ainda não está disponível para esta empresa. Seu texto foi preservado.',
        );
        return;
      }
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        if (current()) {
          setSaveFailed(true);
          setError(failure?.message || 'Não foi possível salvar o rascunho. Tente novamente.');
        }
        return;
      }
      const result = (await response.json()) as { draft: AssistantDraft };
      if (!current()) return;
      setRevision(result.draft.revision);
      manualTouched.current = false;
      setAssistantName(result.draft.assistantName);
      setPersonality(result.draft.personality);
      setObjectiveText(result.draft.objectiveText);
      setInstructionsText(result.draft.instructionsText ?? '');
      setCompanyConfiguration(result.draft.companyConfiguration ?? null);
      setSettings((previous) => (previous ? { ...previous, draft: result.draft } : previous));
      setReviewed(null);
      setPublishApproved(false);
      setSaveFailed(false);
      setSavedAt(Date.now());
      setNotice(
        'Rascunho salvo. A configuração completa já pode ser testada. O WhatsApp usa a versão publicada até você autorizar a atualização.',
      );
    } catch {
      if (current()) {
        setSaveFailed(true);
        setError(
          'Não foi possível salvar. Verifique sua conexão e tente novamente. Seu texto foi preservado.',
        );
      }
    } finally {
      if (current()) setSaving(false);
    }
  }

  const savedMatchesEditor = Boolean(
    settings?.draft &&
    assistantName.trim() === settings.draft.assistantName &&
    personality === settings.draft.personality &&
    objectiveText.trim() === settings.draft.objectiveText &&
    instructionsText.trim() === (settings.draft.instructionsText ?? '') &&
    JSON.stringify(companyConfiguration) ===
      JSON.stringify(settings.draft.companyConfiguration ?? null),
  );
  const testedCurrentDraft = Boolean(
    savedMatchesEditor &&
    testedDraft?.revision === settings?.draft?.revision &&
    testedDraft?.session === getSessionGeneration(),
  );

  const draftIsPublished = Boolean(
    savedMatchesEditor &&
    settings?.draft &&
    settings.publishedProfile?.draftRevision === settings.draft.revision,
  );

  const saveDraft = useRef<() => void>(() => {});
  saveDraft.current = () => void save();
  const dirty = !savedMatchesEditor;
  useEffect(() => {
    if (!settings?.canEdit || loading || conflicted || saving || !valid || !dirty) return;
    if (!manualTouched.current) return;
    const handle = setTimeout(() => saveDraft.current(), 1200);
    return () => clearTimeout(handle);
  }, [
    settings?.canEdit,
    loading,
    conflicted,
    saving,
    valid,
    dirty,
    assistantName,
    personality,
    objectiveText,
    instructionsText,
    companyConfiguration,
  ]);
  useEffect(() => {
    if (savedAt === null) return;
    const interval = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [savedAt]);
  useEffect(() => {
    if (!publicationMessage || !focusPublicationMessage.current) return;
    focusPublicationMessage.current = false;
    publicationMessageRef.current?.focus();
  }, [publicationMessage]);
  const elapsed = savedAt ? Math.max(0, Math.round((clock - savedAt) / 1000)) : 0;
  const saveStatus = saving
    ? 'Salvando…'
    : saveFailed
      ? 'Não salvou'
      : dirty
        ? 'Alterações não salvas'
        : elapsed <= 0
          ? 'Salvo agora'
          : elapsed < 60
            ? `Salvo há ${elapsed} s`
            : `Salvo há ${Math.round(elapsed / 60)} min`;

  async function confirmPublication(expectedVersion?: number) {
    const updated = await apiFetch(endpoint, { signal: controller.current!.signal });
    if (!updated.ok || !current()) throw new Error('reload');
    const data = (await updated.json()) as AssistantSettings;
    if (!current()) throw new Error('stale_session');
    if (expectedVersion !== undefined && data.publishedVersion !== expectedVersion)
      throw new Error('publication_not_confirmed');
    setSettings((previous) =>
      previous
        ? {
            ...previous,
            publishedProfile: data.publishedProfile,
            publishedVersion: data.publishedVersion,
            publishedHistory: data.publishedHistory,
          }
        : previous,
    );
    setPublicationUnconfirmed(false);
    return data;
  }

  async function checkPublication() {
    if (publishing || !current()) return;
    setPublishing(true);
    try {
      const data = await confirmPublication();
      setPublicationMessage(`Versão ${data.publishedVersion || 0} confirmada no servidor.`);
      setPublishApproved(false);
      setRestoreApproved(false);
    } catch {
      if (current()) setPublicationMessage('Não foi possível consultar. Tente novamente.');
    } finally {
      if (current()) setPublishing(false);
    }
  }

  async function submitPublication(action: 'publish' | 'rollback') {
    if (
      !settings?.canEdit ||
      !settings.capabilities?.publishing ||
      publishing ||
      publicationUnconfirmed ||
      !current()
    )
      return;
    if (action === 'publish' && (!publishApproved || !savedMatchesEditor || !settings.draft))
      return;
    if (
      action === 'rollback' &&
      (!restoreApproved || !restoreVersion || restoreVersion === settings.publishedVersion)
    )
      return;
    if (action === 'publish') {
      const accepted = await confirm({
        title: 'Publicar esta configuração no WhatsApp agora?',
        text: 'A partir da próxima mensagem, a IA usa esta versão.',
        confirmLabel: 'Publicar',
      });
      if (!accepted) {
        publishButtonRef.current?.focus();
        return;
      }
    }
    focusPublicationMessage.current = true;
    setPublishing(true);
    setPublicationMessage('');
    try {
      const response = await apiFetch(endpoint + '/' + action, {
        method: 'POST',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          action === 'publish'
            ? {
                expectedVersion: settings.publishedVersion ?? 0,
                draftRevision: settings.draft!.revision,
                confirmed: true,
                ...(settings.capabilities?.configurator
                  ? { configuratorRevision: configurationRevision, reviewedMissingFields: true }
                  : {}),
              }
            : { expectedVersion: settings.publishedVersion ?? 0, restoreVersion, confirmed: true },
        ),
      });
      if (!current()) return;
      if (!response.ok) {
        setPublicationMessage(
          response.status === 409
            ? 'Versão alterada em outra sessão. Recarregue antes de publicar.'
            : 'Publicação não realizada. Confira suas permissões e tente novamente.',
        );
        return;
      }
      const publication = (await response.json()) as { version: number };
      const data = await confirmPublication(publication.version);
      setPublishApproved(false);
      setRestoreApproved(false);
      setRestoreVersion(0);
      setPublicationMessage(
        'Versão ' +
          data.publishedVersion +
          (action === 'publish'
            ? ' publicada para o atendimento.'
            : ' restaurada com histórico preservado.'),
      );
    } catch {
      if (current()) {
        setPublicationUnconfirmed(true);
        setPublicationMessage(
          'Não recebemos a confirmação. Consulte a publicação antes de tentar novamente.',
        );
      }
    } finally {
      if (current()) setPublishing(false);
    }
  }

  async function sendSuggestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current() || sendingSuggestion || !suggestion.trim() || suggestion.length > 2000) return;
    setSendingSuggestion(true);
    setSuggestionError('');
    setSuggestionNotice('');
    try {
      const response = await apiFetch('/api/settings/assistant/suggestions', {
        method: 'POST',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ instructionsText: suggestion.trim() }),
      });
      if (!current()) return;
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        setSuggestionError(
          body.message ||
            (response.status === 429
              ? 'Limite de 10 orientações por hora. Tente mais tarde.'
              : 'Não foi possível enviar. Sua orientação foi preservada.'),
        );
        return;
      }
      setSuggestion('');
      setSuggestionNotice('Orientação recebida para revisão. A IA ativa ainda não foi alterada.');
      const updated = await apiFetch(endpoint, { signal: controller.current!.signal });
      if (updated.ok) {
        const data = (await updated.json()) as AssistantSettings;
        if (current())
          setSettings((previous) =>
            previous ? { ...previous, suggestions: data.suggestions ?? [] } : previous,
          );
      }
    } catch {
      if (current()) setSuggestionError('Falha de conexão. Sua orientação foi preservada.');
    } finally {
      if (current()) setSendingSuggestion(false);
    }
  }

  if (!settings?.enabled) {
    return (
      <section className="assistant-page" aria-label="Meu Assistente">
        {loadError ? (
          <ErrorState
            title="Não foi possível carregar o Meu Assistente"
            description={loadError}
            retryLabel="Tentar novamente"
            onRetry={() => {
              if (controller.current) void load(controller.current.signal);
            }}
          />
        ) : loading ? (
          <div className="assistant-loading" role="status" aria-label="Carregando Meu Assistente">
            <Skeleton width="240px" height="26px" label="Carregando título" />
            <Skeleton width="100%" height="16px" label="Carregando descrição" />
            <Skeleton width="70%" height="16px" label="Carregando descrição" />
            <Skeleton width="100%" height="180px" radius="14px" label="Carregando configuração" />
          </div>
        ) : (
          <EmptyState
            symbol="?"
            title="Assistente indisponível"
            description="O assistente ainda não está disponível para esta empresa. Fale com o suporte se precisar usar agora."
            action={
              <Button
                variant="soft"
                onClick={() => {
                  if (controller.current) void load(controller.current.signal);
                }}
              >
                Tentar de novo
              </Button>
            }
          />
        )}
      </section>
    );
  }

  const draftEditor = (
    <form
      id="assistant-draft-form"
      onInputCapture={() => {
        manualTouched.current = true;
        manualEdits.current = true;
      }}
      className="assistant-form"
      aria-label="Rascunho do assistente"
      aria-busy={saving || loading}
      onSubmit={save}
    >
      <p className="settings-feedback">
        Salvar cria apenas um rascunho. Não publica nem altera o atendimento atual.
      </p>
      {!settings.canEdit ? <p>Somente o proprietário pode editar este rascunho.</p> : null}
      <fieldset disabled={!settings.canEdit || saving || loading}>
        <legend>Perfil do assistente</legend>
        <label>
          Nome do assistente
          <input
            name="assistantName"
            value={assistantName}
            maxLength={60}
            minLength={1}
            required
            onChange={(event) => {
              setAssistantName(event.target.value);
              setNotice('');
            }}
          />
        </label>
        <fieldset className="assistant-personalities">
          <legend>Personalidade</legend>
          {personalities.map((item) => (
            <label key={item.value}>
              <input
                type="radio"
                name="personality"
                value={item.value}
                checked={personality === item.value}
                onChange={() => {
                  setPersonality(item.value);
                  setNotice('');
                }}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <label>
          Objetivo do assistente
          <textarea
            name="objectiveText"
            value={objectiveText}
            maxLength={2000}
            minLength={1}
            required
            rows={6}
            aria-describedby="assistant-objective-help assistant-objective-count"
            onChange={(event) => {
              setObjectiveText(event.target.value);
              setNotice('');
            }}
          />
        </label>
        <small id="assistant-objective-count">{objectiveText.length}/2000 caracteres</small>
        <p id="assistant-objective-help">
          Escreva seu próprio objetivo ou use uma sugestão como ponto de partida. As sugestões são
          editáveis.
        </p>
        <label>
          Orientações de atendimento (opcional)
          <textarea
            name="instructionsText"
            value={instructionsText}
            maxLength={2000}
            rows={5}
            placeholder="Ex.: Faça uma pergunta por vez. Nunca prometa prazo sem confirmação da equipe."
            onChange={(event) => {
              setInstructionsText(event.target.value);
              setNotice('');
            }}
          />
        </label>
        <small>{instructionsText.length}/2000 caracteres</small>
        <p>
          São orientações de comportamento, não dados de preços ou horários. Elas entram no
          atendimento apenas após publicação explícita do proprietário.
        </p>
        <div className="assistant-suggestions" role="group" aria-label="Sugestões de objetivo">
          {suggestions.map((item) => (
            <button
              key={item.label}
              type="button"
              className="secondary"
              onClick={() => {
                manualTouched.current = true;
                manualEdits.current = true;
                setObjectiveText(item.text);
                setNotice('');
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </fieldset>
      {error ? (
        <p className="error settings-feedback" role="alert">
          {error}
        </p>
      ) : null}
      {loadError ? (
        <p className="error settings-feedback" role="alert">
          {loadError}
        </p>
      ) : null}
      {saveFailed ? (
        <button
          className="secondary"
          type="button"
          disabled={saving || loading}
          onClick={() => void save()}
        >
          {saving ? 'Salvando…' : 'Tentar de novo'}
        </button>
      ) : null}
      {notice || saving ? (
        <p className="settings-feedback" role="status">
          {saving ? 'Salvando rascunho…' : notice}
        </p>
      ) : null}
      {conflicted && settings.canEdit ? (
        <button
          className="secondary"
          type="button"
          disabled={loading}
          onClick={() => controller.current && void load(controller.current.signal, true)}
        >
          {loading ? 'Carregando versão…' : 'Revisar versão salva'}
        </button>
      ) : null}
      {reviewed ? (
        <section className="settings-feedback" aria-label="Versão salva">
          <strong>Versão salva · revisão {reviewed.revision}</strong>
          <p>{reviewed.assistantName}</p>
          <p>{personalities.find((item) => item.value === reviewed.personality)?.label}</p>
          <p className="assistant-objective-preview">{reviewed.objectiveText}</p>
          <p className="assistant-objective-preview">{reviewed.instructionsText}</p>
        </section>
      ) : null}
      {settings.canEdit ? (
        <button type="submit" disabled={!valid || saving || loading || conflicted}>
          {saving ? 'Salvando…' : 'Salvar rascunho'}
        </button>
      ) : null}
    </form>
  );
  const publishButton = (
    <button
      ref={publishButtonRef}
      type="button"
      disabled={
        !publishApproved ||
        configuratorBusy ||
        (settings.capabilities?.configurator && configurationRevision === null) ||
        !savedMatchesEditor ||
        !settings.draft ||
        draftIsPublished ||
        publishing ||
        publicationUnconfirmed ||
        loading ||
        conflicted
      }
      onClick={() => void submitPublication('publish')}
    >
      {publishing ? 'Publicando…' : 'Publicar perfil no WhatsApp'}
    </button>
  );
  const renderPublicationEditor = (withPublish = true) => (
    <section className="assistant-guidance" aria-label="Publicação do perfil">
      <h3>Configuração para o WhatsApp</h3>
      <ol className="assistant-publish-progress" aria-label="Etapas da publicação">
        <li className={savedMatchesEditor ? 'completed' : 'current'}>
          1. Rascunho {savedMatchesEditor ? 'salvo' : 'para salvar'}
        </li>
        <li className={publishing ? 'current' : draftIsPublished ? 'completed' : ''}>
          2. {publishing ? 'Publicando…' : 'Publicação'}
        </li>
        <li className={draftIsPublished && !publishing ? 'completed' : ''}>3. Ativo no WhatsApp</li>
      </ol>
      {companyConfiguration ? (
        <section
          aria-label="Configuração completa para testar e publicar"
          className="settings-feedback"
        >
          <strong>
            {savedMatchesEditor
              ? `Configuração salva · revisão ${settings.draft?.revision}`
              : 'Alterações no rascunho · salve antes de testar ou publicar'}
          </strong>
          <h4>{assistantName}</h4>
          <ul>
            {companyConfiguration.catalogEntries.map((item) => (
              <li key={item.name}>
                <strong>{item.name}</strong>:{' '}
                {item.priceCents === null
                  ? 'Sob orçamento'
                  : (item.priceCents / 100).toLocaleString('pt-BR', {
                      style: 'currency',
                      currency: 'BRL',
                    })}{' '}
                {item.unit === 'COURSE'
                  ? 'por curso completo'
                  : item.unit === 'SESSION'
                    ? 'por sessão'
                    : item.unit === 'UNIT'
                      ? 'por unidade'
                      : ''}
                {item.durationDays ? ` · ${item.durationDays} dias` : ''}
                {item.scope ? ` · ${item.scope}` : ''}
              </li>
            ))}
          </ul>
          <details>
            <summary>Ver regras e dados da empresa</summary>
            <p>{companyConfiguration.businessSummary}</p>
            <p>{objectiveText}</p>
            <p>
              Dados para atender:{' '}
              {companyConfiguration.requiredCustomerData || 'Ainda não definidos'}
            </p>
            <p>
              Encaminhamento e limites: {companyConfiguration.handoffRules || 'Ainda não definidos'}
            </p>
            {instructionsText ? <p>{instructionsText}</p> : null}
          </details>
        </section>
      ) : null}
      {configurationGaps.length ? (
        <p role="note">
          Há informações pendentes na conversa: {configurationGaps.length}. Revise o resumo da
          configuradora e as lacunas antes de autorizar a publicação.
        </p>
      ) : null}
      {settings.canEdit ? (
        <>
          <label className="assistant-publish-confirm">
            <input
              type="checkbox"
              checked={publishApproved}
              onChange={(e) => setPublishApproved(e.target.checked)}
            />
            <span>
              Conferi o rascunho salvo e autorizo os serviços, preços e regras no WhatsApp.
            </span>
          </label>
          {withPublish ? publishButton : null}
          {settings.publishedHistory?.length ? (
            <details className="assistant-publication-history">
              <summary>Histórico e restauração</summary>
              <label>
                Recuperar versão anterior
                <select
                  value={restoreVersion}
                  onChange={(e) => {
                    setRestoreVersion(Number(e.target.value));
                    setRestoreApproved(false);
                  }}
                >
                  <option value={0}>Selecione uma versão</option>
                  {settings.publishedHistory
                    .filter((x) => x.version !== settings.publishedVersion)
                    .filter(
                      (x) =>
                        !settings.publishedProfile?.companyConfiguration || x.companyConfiguration,
                    )
                    .map((x) => (
                      <option value={x.version} key={x.version}>
                        Versão {x.version} — {x.assistantName}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={restoreApproved}
                  onChange={(e) => setRestoreApproved(e.target.checked)}
                />
                Confirmo restaurar a versão selecionada no atendimento.
              </label>
              <button
                className="secondary"
                type="button"
                disabled={
                  !restoreApproved || !restoreVersion || publishing || publicationUnconfirmed
                }
                onClick={() => void submitPublication('rollback')}
              >
                Restaurar versão aprovada
              </button>
            </details>
          ) : null}
        </>
      ) : null}
      {publicationMessage ? (
        <p ref={publicationMessageRef} role="status" tabIndex={-1}>
          {publicationMessage}
        </p>
      ) : null}
      {publicationUnconfirmed ? (
        <button
          type="button"
          className="secondary"
          disabled={publishing}
          onClick={() => void checkPublication()}
        >
          Consultar publicação
        </button>
      ) : null}
    </section>
  );
  const companyComplete = Boolean(
    configuratorState && companyBriefComplete(configuratorState.configuration),
  );
  const setupReady = Boolean(
    companyComplete &&
    valid &&
    !configuratorState?.missingFields.some((key) => ['identity', 'personality'].includes(key)),
  );
  const step = !setupReady
    ? 1
    : !savedMatchesEditor
      ? 2
      : draftIsPublished || testedCurrentDraft
        ? 4
        : 3;
  const journeyBusy = !settings.canEdit || loading || saving || publishing || configuratorBusy;
  const studio = Boolean(settings.capabilities?.configurator);
  const closePanel = () => setPanel(null);

  return (
    <Page
      title="Meu Assistente"
      description="Responda à entrevista, teste e publique quando estiver pronto."
      actions={
        <div className="assistant-toolbar" data-tour="assistant-toolbar">
          <span
            className="assistant-status"
            data-state={saveFailed ? 'error' : saving ? 'saving' : 'saved'}
            role="status"
            aria-live="polite"
            aria-label="Estado do rascunho"
          >
            <i aria-hidden="true" />
            {saveStatus}
          </span>
          <Button
            variant="ghost"
            disabled={configuratorBusy}
            onClick={openCatalog}
            aria-label="Adicionar serviço"
          >
            ＋ Adicionar serviço
          </Button>
          {studio ? (
            <Button variant="soft" disabled={configuratorBusy} onClick={() => setPanel('company')}>
              Dados da empresa
            </Button>
          ) : null}
          <Button variant="soft" disabled={configuratorBusy} onClick={() => setPanel('advanced')}>
            Mais ajustes
          </Button>
          {settings.canEdit ? (
            <Button
              variant="primary"
              disabled={configuratorBusy || !settings.capabilities?.publishing}
              onClick={openAdvanced}
            >
              Publicar
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="assistant-page" aria-labelledby="assistant-title">
        <h2 id="assistant-title" className="sr-only">
          Meu Assistente
        </h2>
        {settings.capabilities?.publishing ? (
          <div
            className="assistant-publication-status"
            role="status"
            aria-label="Status da publicação"
            aria-live="polite"
          >
            <strong>
              {publishing
                ? 'Ativando configuração…'
                : publicationUnconfirmed
                  ? 'Confirmação pendente'
                  : settings.publishedVersion
                    ? `Versão ${settings.publishedVersion} ativa no WhatsApp`
                    : 'Nenhuma versão ativa no WhatsApp'}
            </strong>
            <small>
              {publishing
                ? 'Aguardando confirmação do servidor.'
                : publicationUnconfirmed
                  ? 'Consulte o servidor para confirmar a versão ativa.'
                  : draftIsPublished
                    ? 'Vale a partir da próxima mensagem. Conversas assumidas por pessoas continuam com a equipe.'
                    : settings.publishedVersion
                      ? 'Você tem alterações no rascunho. Revise e publique para aplicá-las.'
                      : 'Salve o rascunho, revise e publique para começar.'}
            </small>
            {publicationUnconfirmed ? (
              <Button variant="soft" disabled={publishing} onClick={() => void checkPublication()}>
                Consultar publicação
              </Button>
            ) : null}
          </div>
        ) : null}
        {studio ? (
          <>
            <ol
              className="assistant-steps"
              aria-label="Etapas da configuração"
              data-tour="assistant-steps"
            >
              {[
                {
                  label: 'Configurar',
                  status: setupReady
                    ? 'Dados definidos'
                    : companyComplete
                      ? 'Personalização pendente'
                      : 'Dados da empresa',
                  action: openConfiguration,
                  disabled: journeyBusy,
                  completed: setupReady,
                },
                {
                  label: 'Revisar',
                  status: settings.draft
                    ? savedMatchesEditor
                      ? 'Rascunho salvo'
                      : 'Salvar alterações'
                    : 'Sem rascunho',
                  action: () => setPanel('company'),
                  disabled: journeyBusy,
                  completed: savedMatchesEditor,
                },
                {
                  label: 'Testar',
                  status: !settings.capabilities?.simulation
                    ? 'Indisponível'
                    : savedMatchesEditor
                      ? testedCurrentDraft
                        ? 'Testado nesta sessão'
                        : 'Teste explícito'
                      : 'Salvar antes',
                  action: openSimulator,
                  disabled:
                    journeyBusy || !settings.capabilities?.simulation || !savedMatchesEditor,
                  completed: testedCurrentDraft,
                },
                {
                  label: 'Publicar',
                  status: publicationUnconfirmed
                    ? 'Confirmar no servidor'
                    : draftIsPublished && savedMatchesEditor
                      ? 'Publicado'
                      : 'Revisar e autorizar',
                  action: openAdvanced,
                  disabled: journeyBusy || !settings.capabilities?.publishing,
                  completed: draftIsPublished && savedMatchesEditor,
                },
              ].map((item, index) => (
                <li
                  key={item.label}
                  className={step === index + 1 ? 'current' : item.completed ? 'completed' : ''}
                  aria-current={step === index + 1 ? 'step' : undefined}
                >
                  <button type="button" onClick={item.action} disabled={item.disabled}>
                    <span aria-hidden="true">{index + 1}</span>
                    <div>
                      <strong>{item.label}</strong>
                      <small>{item.status}</small>
                    </div>
                  </button>
                </li>
              ))}
            </ol>
            <div className="assistant-tabs" role="tablist" aria-label="Visualização do assistente">
              <button
                type="button"
                role="tab"
                aria-selected={mobileView === 'chat'}
                onClick={() => setMobileView('chat')}
              >
                Configurar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileView === 'simulator'}
                onClick={() => setMobileView('simulator')}
              >
                Testar
              </button>
            </div>
          </>
        ) : null}
        <div className="assistant-workspace" data-mobile-view={studio ? mobileView : 'both'}>
          <div
            ref={configuratorRef}
            className="assistant-workspace-editor"
            data-tour="assistant-workspace-editor"
          >
            {settings.canEdit && studio ? (
              <AssistantConfigurator
                key={getSessionGeneration()}
                canSave={valid && !saving && !loading && !conflicted}
                saveNotice={
                  error ||
                  (proposalNeedsReview
                    ? 'Sua edição manual foi preservada. Confira a nova proposta em Dados da empresa.'
                    : saving
                      ? 'Salvando rascunho…'
                      : '')
                }
                onConfiguration={applyConfiguration}
                onSession={reviewConfiguratorSession}
                onBusyChange={setConfiguratorBusy}
                onReset={() => {
                  setProposalNeedsReview(false);
                  if (ownerProtected()) return;
                  setAssistantName(settings.draft?.assistantName ?? '');
                  setPersonality(settings.draft?.personality ?? 'FRIENDLY_CLOSE');
                  setObjectiveText(settings.draft?.objectiveText ?? '');
                  setInstructionsText(settings.draft?.instructionsText ?? '');
                  setCompanyConfiguration(settings.draft?.companyConfiguration ?? null);
                  setNotice('');
                }}
                onOpenAdvanced={openAdvanced}
                onTest={openSimulator}
              />
            ) : studio ? (
              <section className="assistant-readonly">
                <h3>Configuração do atendimento</h3>
                <p>
                  Somente o proprietário pode conversar com a configuradora. Você pode enviar
                  orientações para revisão da equipe.
                </p>
                <button type="button" className="secondary" onClick={() => setPanel('advanced')}>
                  Enviar orientação
                </button>
              </section>
            ) : (
              draftEditor
            )}
          </div>
          <aside
            ref={simulatorRef}
            className="assistant-workspace-preview"
            data-tour="assistant-workspace-preview"
          >
            <AssistantSimulator
              key={getSessionGeneration()}
              revision={settings.draft?.revision ?? 0}
              assistantName={assistantName.trim() || 'Seu assistente'}
              personality={personality}
              objectiveText={objectiveText}
              publicationStatus={
                settings.publishedProfile &&
                settings.draft &&
                settings.publishedProfile.draftRevision === settings.draft.revision
                  ? 'Esta revisão está publicada no WhatsApp.'
                  : `O teste usa o rascunho salvo. O WhatsApp ${settings.publishedVersion ? `usa a versão publicada ${settings.publishedVersion}` : 'ainda não tem uma configuração publicada'}. Revise e publique para aplicar a atualização.`
              }
              simulationAvailable={Boolean(settings.canEdit && settings.capabilities?.simulation)}
              canSaveDraft={Boolean(
                settings.canEdit &&
                settings.capabilities?.simulation &&
                valid &&
                !saving &&
                !loading &&
                !conflicted &&
                !configuratorBusy,
              )}
              savingDraft={saving}
              saveError={error}
              onSaveDraft={() => void save()}
              onTested={(testedRevision) =>
                setTestedDraft({ revision: testedRevision, session: getSessionGeneration() })
              }
              canUseAi={Boolean(
                settings.canEdit &&
                settings.capabilities?.simulation &&
                settings.draft &&
                !saving &&
                !loading &&
                !conflicted &&
                !configuratorBusy &&
                savedMatchesEditor,
              )}
            />
          </aside>
        </div>

        {catalogVisited ? (
          <AssistantPanel
            title="Adicionar serviço"
            open={panel === 'catalog'}
            onClose={closePanel}
            {...(studio
              ? {
                  footer: (
                    <>
                      <Button type="button" onClick={() => serviceSubmit.current()}>
                        Salvar serviço
                      </Button>
                      <Button variant="ghost" onClick={closePanel}>
                        Cancelar
                      </Button>
                    </>
                  ),
                }
              : {})}
          >
            {studio ? (
              <AssistantServicePanel
                text={serviceText}
                onTextChange={setServiceText}
                existingNames={(companyConfiguration?.catalogEntries ?? proposals).map(
                  (item) => item.name,
                )}
                onSave={saveService}
                submitRef={serviceSubmit}
              />
            ) : (
              <AssistantCatalog key={getSessionGeneration()} proposals={proposals} />
            )}
          </AssistantPanel>
        ) : null}
        <section className="assistant-services" aria-labelledby="assistant-services-title">
          <header>
            <h3 id="assistant-services-title">Serviços</h3>
            <p>O que a IA pode oferecer, com preço e condição que você aprovou.</p>
          </header>
          {highlightService ? (
            <p className="sr-only" role="status">
              Serviço &quot;{highlightService}&quot; adicionado à lista.
            </p>
          ) : null}
          <AssistantCatalog
            key={getSessionGeneration()}
            proposals={proposals}
            highlightName={highlightService}
            {...(studio
              ? {
                  draftEntries: companyConfiguration?.catalogEntries ?? proposals,
                  onDraftEntriesChange: applyCatalogEntries,
                }
              : {})}
          />
        </section>
        {panel && panel !== 'catalog' ? (
          <AssistantPanel
            key={panel}
            title={
              panel === 'company'
                ? 'Dados da empresa'
                : panel === 'review'
                  ? 'Revisar e publicar'
                  : 'Mais ajustes'
            }
            onClose={closePanel}
            footer={
              panel === 'company' ? (
                <>
                  {configuratorState && proposalNeedsReview ? (
                    <Button
                      onClick={() => {
                        ownerProtection.current = false;
                        manualEdits.current = false;
                        manualTouched.current = false;
                        applyConfiguration(
                          configuratorState.configuration,
                          configuratorState.missingFields,
                          undefined,
                          configuratorState.revision,
                        );
                      }}
                    >
                      Usar proposta no rascunho
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    onClick={() => {
                      closePanel();
                      requestAnimationFrame(() =>
                        document
                          .querySelector<HTMLTextAreaElement>('.assistant-chat-composer textarea')
                          ?.focus(),
                      );
                    }}
                  >
                    Corrigir na conversa
                  </Button>
                </>
              ) : panel === 'advanced' ? (
                <>
                  {studio ? (
                    <Button type="submit" form="assistant-draft-form">
                      Salvar rascunho
                    </Button>
                  ) : null}
                  <Button variant="ghost" onClick={closePanel}>
                    Fechar
                  </Button>
                </>
              ) : settings.capabilities?.publishing ? (
                publishButton
              ) : (
                <Button variant="ghost" onClick={closePanel}>
                  Fechar
                </Button>
              )
            }
          >
            {panel === 'company' ? (
              <SidePanelSection title="Resumo do que a IA já sabe">
                <AssistantConfigurationSummary state={configuratorState} />
              </SidePanelSection>
            ) : null}
            {panel === 'advanced' ? (
              <>
                {studio ? (
                  <SidePanelSection title="Perfil do assistente">{draftEditor}</SidePanelSection>
                ) : null}
                {settings.capabilities?.publishing ? (
                  <SidePanelSection title="Publicação">
                    {renderPublicationEditor()}
                  </SidePanelSection>
                ) : null}
                <SidePanelSection title="Instruções de atendimento">
                  <p>
                    Proprietários e funcionários podem enviar instruções sobre o atendimento. Elas
                    ficam pendentes de revisão e não mudam o bot automaticamente.
                  </p>
                  <form onSubmit={sendSuggestion}>
                    <label>
                      Nova orientação
                      <textarea
                        rows={4}
                        maxLength={2000}
                        value={suggestion}
                        placeholder="Ex.: Pergunte o tamanho do sofá antes de encaminhar orçamento."
                        onChange={(event) => setSuggestion(event.target.value)}
                      />
                    </label>
                    <small>{suggestion.length}/2000 caracteres</small>
                    <button
                      type="submit"
                      disabled={sendingSuggestion || !suggestion.trim() || loading}
                    >
                      {sendingSuggestion ? 'Enviando…' : 'Enviar orientação'}
                    </button>
                  </form>
                  {suggestionError ? (
                    <p className="error" role="alert">
                      {suggestionError}
                    </p>
                  ) : null}
                  {suggestionNotice ? <p role="status">{suggestionNotice}</p> : null}
                  {settings.suggestions?.length ? (
                    <div aria-label="Orientações enviadas">
                      <h4>Orientações pendentes de revisão</h4>
                      <ul className="assistant-guidance-list">
                        {settings.suggestions.map((item) => (
                          <li key={item.id}>
                            <p>{item.instructionsText}</p>
                            <small>
                              {new Date(item.createdAt).toLocaleDateString('pt-BR')} ·{' '}
                              {settings.canEdit ? item.authoredBy : 'Enviada por você'}
                            </small>
                            {settings.canEdit ? (
                              <button
                                type="button"
                                className="secondary"
                                disabled={
                                  instructionsText.length + item.instructionsText.length + 1 > 2000
                                }
                                onClick={() => {
                                  manualTouched.current = true;
                                  manualEdits.current = true;
                                  setInstructionsText((old) =>
                                    [old.trim(), item.instructionsText].filter(Boolean).join('\n'),
                                  );
                                  setNotice('Revise as orientações e salve o rascunho.');
                                }}
                              >
                                Usar no rascunho
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </SidePanelSection>
                {configuratorState ? (
                  <details className="assistant-usage-details">
                    <summary>Uso e limites</summary>
                    <p>
                      Texto: {configuratorState.usage.inputTokens} tokens de entrada e{' '}
                      {configuratorState.usage.outputTokens} de saída. Estimativa: US${' '}
                      {configuratorState.usage.estimatedCostUsd.toFixed(6)}. Transcrição e testes
                      com IA são cobrados separadamente; o valor faturado depende do provedor.
                    </p>
                    <p>
                      Áudios WAV, WebM, Ogg/Opus ou MP4, até 4 MB e 2 minutos. Confira a transcrição
                      antes de enviar.
                    </p>
                  </details>
                ) : null}
              </>
            ) : null}
            {panel === 'review' ? (
              <>
                <SidePanelSection title="Antes de publicar">
                  <div className="assistant-review-actions">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setPanel('advanced')}
                    >
                      Editar rascunho
                    </button>
                    <button
                      type="button"
                      disabled={
                        savedMatchesEditor ||
                        !valid ||
                        saving ||
                        loading ||
                        conflicted ||
                        configuratorBusy
                      }
                      onClick={() => void save()}
                    >
                      {saving ? 'Salvando…' : 'Salvar rascunho'}
                    </button>
                  </div>
                  {notice || error ? (
                    <p role={error ? 'alert' : 'status'} className={error ? 'error' : ''}>
                      {error || notice}
                    </p>
                  ) : null}
                  {saveFailed ? (
                    <button
                      className="secondary"
                      type="button"
                      disabled={saving || loading}
                      onClick={() => void save()}
                    >
                      {saving ? 'Salvando…' : 'Tentar de novo'}
                    </button>
                  ) : null}
                </SidePanelSection>
                <SidePanelSection title="Configuração para o WhatsApp">
                  {settings.capabilities?.publishing ? (
                    renderPublicationEditor(false)
                  ) : (
                    <p>A publicação ainda não está habilitada para esta empresa.</p>
                  )}
                </SidePanelSection>
              </>
            ) : null}
          </AssistantPanel>
        ) : null}
      </div>
    </Page>
  );
}
