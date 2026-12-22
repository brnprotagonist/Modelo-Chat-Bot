import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { Button, EmptyState, ErrorState, Icon, Page, Skeleton, useConfirm } from './ui/index.js';
import './assistant.css';
import { AssistantSimulator } from './assistant-simulator.js';
import { AssistantCatalog, type Item } from './assistant-catalog.js';
import { AssistantServicePanel } from './assistant-service-panel.js';
import {
  AssistantConfigurator,
  AssistantConfigurationSummary,
  type ConfiguratorConfiguration,
  type ConfiguratorState,
} from './assistant-configurator.js';
import { buildCompanySummary } from './assistant-summary.js';
import { AssistantPanel } from './assistant-panel.js';
import { PopupSection } from './ui/popup.js';
import { PublishReview, type PublishReviewProps } from './assistant-publish-review.js';
import { AssistantServiceList } from './assistant-service-list.js';
import { timeAgo } from './relative-time.js';
import {
  assistantConversationDone,
  assistantStepAfterPublish,
  loadProgress,
  refreshFirstSteps,
} from './first-steps.js';

export { assistantConversationDone };

type Personality = 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
type CompanyConfiguration = Pick<
  ConfiguratorConfiguration,
  'businessSummary' | 'pricingPolicy' | 'requiredCustomerData' | 'handoffRules' | 'commercialPolicy'
> & {
  catalogEntries: ConfiguratorConfiguration['proposedCatalogEntries'];
  configuratorRevision?: number | null;
};
export type DraftFields = {
  assistantName: string;
  personality: Personality;
  objectiveText: string;
  instructionsText: string;
  companyConfiguration: CompanyConfiguration | null;
};

/** Chave do editor: muda quando qualquer campo do rascunho muda. */
export function editorKeyOf(fields: DraftFields): string {
  return JSON.stringify([
    fields.assistantName,
    fields.personality,
    fields.objectiveText,
    fields.instructionsText,
    fields.companyConfiguration,
  ]);
}

/** JSON com as chaves em ordem: o servidor devolve o JSONB em outra ordem. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : item,
  );
}

export type AssistantStep = 'conversar' | 'testar' | 'publicar';

/** Sub-rota da tela Meu Assistente aberta pelo tutorial Primeiros passos. */
export function assistantStepFromHash(hash: string): AssistantStep | null {
  if (hash === '#assistente/testar') return 'testar';
  if (hash === '#assistente/publicar') return 'publicar';
  if (hash === '#assistente') return 'conversar';
  return null;
}

/**
 * Depois de "Mais ajustes", o próximo destino fecha uma etapa por vez:
 * ainda sem as 3 perguntas de teste, vai para Testar; só depois de testar,
 * para Publicar (Etapa 3).
 */
export function advancedNextStep(testedCount: number): 'testar' | 'publicar' {
  return testedCount >= 3 ? 'publicar' : 'testar';
}

/** A contagem exibida nunca fica menor que a que o servidor já registrou. */
export function mergeTestedQuestions(localCount: number, serverCount: number): number {
  const local = Number.isFinite(localCount) && localCount > 0 ? Math.floor(localCount) : 0;
  const server =
    Number.isFinite(serverCount) && serverCount > 0 ? Math.min(3, Math.floor(serverCount)) : 0;
  return Math.max(local, server);
}

/** Conteúdo do rascunho sem a revisão de origem, que não muda o que a IA faz. */
export function draftContent(fields: DraftFields): string {
  const company = fields.companyConfiguration;
  return stableJson({
    ...fields,
    companyConfiguration: company ? { ...company, configuratorRevision: null } : null,
  });
}

/**
 * Leva a conversa para o rascunho campo a campo. Entra o que a resposta mudou
 * (o dono pediu no chat) e o que o rascunho ainda não tem; uma edição manual
 * que o chat não tocou fica como está. Assim o chat e a lista "Faltam
 * perguntas" leem a mesma coisa.
 */
export function mergeConversationIntoDraft(
  draft: DraftFields,
  config: ConfiguratorConfiguration,
  updatedFields: readonly string[] | null,
  sourceRevision: number | null,
): DraftFields {
  const changed = (key: keyof ConfiguratorConfiguration) => Boolean(updatedFields?.includes(key));
  const text = (value: string, current: string, key: keyof ConfiguratorConfiguration) =>
    value.trim() && (changed(key) || !current.trim() || current.startsWith('PENDENTE'))
      ? value
      : current;
  const company = draft.companyConfiguration;
  const policy = config.commercialPolicy ?? { discount: null, installments: null, deposit: null };
  const currentPolicy = company?.commercialPolicy ?? {
    discount: null,
    installments: null,
    deposit: null,
  };
  const policyChanged = changed('commercialPolicy');
  const pick = <T,>(next: T | null, current: T | null) =>
    next !== null && (policyChanged || current === null) ? next : current;
  const catalog = company?.catalogEntries ?? [];
  return {
    assistantName: text(config.assistantName, draft.assistantName, 'assistantName'),
    personality: changed('personality') ? config.personality : draft.personality,
    objectiveText: text(config.objectiveText, draft.objectiveText, 'objectiveText'),
    instructionsText: text(config.instructionsText, draft.instructionsText, 'instructionsText'),
    companyConfiguration: {
      businessSummary: text(
        config.businessSummary,
        company?.businessSummary ?? '',
        'businessSummary',
      ),
      pricingPolicy:
        config.pricingPolicy !== 'PENDING' &&
        (changed('pricingPolicy') || !company || company.pricingPolicy === 'PENDING')
          ? config.pricingPolicy
          : (company?.pricingPolicy ?? 'PENDING'),
      requiredCustomerData: text(
        config.requiredCustomerData,
        company?.requiredCustomerData ?? '',
        'requiredCustomerData',
      ),
      handoffRules: text(config.handoffRules, company?.handoffRules ?? '', 'handoffRules'),
      commercialPolicy: {
        discount: pick(policy.discount, currentPolicy.discount),
        installments: pick(policy.installments, currentPolicy.installments),
        deposit: pick(policy.deposit, currentPolicy.deposit),
      },
      catalogEntries:
        config.proposedCatalogEntries.length &&
        (changed('proposedCatalogEntries') || !catalog.length)
          ? config.proposedCatalogEntries
          : catalog,
      configuratorRevision: sourceRevision ?? company?.configuratorRevision ?? null,
    },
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
  missingAssistantQuestions?: string[];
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

export function AssistantSettingsCard({ companyName }: { companyName?: string | null }) {
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  /** O esqueleto não pode girar para sempre: depois de alguns segundos vira erro com retry. */
  const [slowLoad, setSlowLoad] = useState(false);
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
  /** Perguntas de teste respondidas nesta sessão para a revisão salva. */
  const [testedQuestions, setTestedQuestions] = useState(0);
  /** Perguntas de teste que o servidor já tinha ao abrir a página. */
  const [serverTestedQuestions, setServerTestedQuestions] = useState(0);
  const [conflicted, setConflicted] = useState(false);
  const [reviewed, setReviewed] = useState<AssistantDraft | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishApproved, setPublishApproved] = useState(false);
  const [restoreVersion, setRestoreVersion] = useState(0);
  const [restoreApproved, setRestoreApproved] = useState(false);
  const [publicationMessage, setPublicationMessage] = useState('');
  const [publicationUnconfirmed, setPublicationUnconfirmed] = useState(false);
  const [mobileView, setMobileView] = useState<'chat' | 'simulator'>(() =>
    typeof window !== 'undefined' && assistantStepFromHash(window.location.hash) === 'testar'
      ? 'simulator'
      : 'chat',
  );
  /** Uma etapa por tela: 1. Conversar, 2. Testar, 3. Publicar. */
  const [step, setStep] = useState<AssistantStep>(() =>
    typeof window === 'undefined'
      ? 'conversar'
      : (assistantStepFromHash(window.location.hash) ?? 'conversar'),
  );
  const [panel, setPanel] = useState<'company' | 'catalog' | 'advanced' | 'review' | null>(null);
  const confirm = useConfirm();
  const [configuratorState, setConfiguratorState] = useState<ConfiguratorState | null>(null);
  const [configuratorBusy, setConfiguratorBusy] = useState(false);
  const [catalogVisited, setCatalogVisited] = useState(false);
  const [serviceText, setServiceText] = useState('');
  const [highlightService, setHighlightService] = useState('');
  const [editingService, setEditingService] = useState<number | null>(null);
  const serviceSubmit = useRef<() => void>(() => {});
  const [proposals, setProposals] = useState<ConfiguratorConfiguration['proposedCatalogEntries']>(
    [],
  );
  const [configurationRevision, setConfigurationRevision] = useState<number | null>(null);
  const reviewConfiguratorSession = useCallback((state: ConfiguratorState) => {
    setProposals(state.configuration.proposedCatalogEntries);
    setConfiguratorState(state);
    setConfigurationRevision(state.revision);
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
  const latestEditorKey = useRef('');
  const latestDraft = useRef(settings?.draft);
  latestDraft.current = settings?.draft;
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());

  const ownerProtected = () => manualEdits.current || ownerProtection.current;

  // A chave anda na frente do React: se um salvamento em voo volta logo depois
  // de uma resposta do chat, ele não sobrescreve o campo novo com o antigo.
  function commitEditor(next: DraftFields) {
    latestEditorKey.current = editorKeyOf(next);
    setAssistantName(next.assistantName);
    setPersonality(next.personality);
    setObjectiveText(next.objectiveText);
    setInstructionsText(next.instructionsText);
    setCompanyConfiguration(next.companyConfiguration);
  }

  function applyConfiguration(
    config: ConfiguratorConfiguration,
    _missing: string[],
    resumedAt?: string,
    sourceRevision?: number,
    updatedFields?: readonly string[] | null,
  ) {
    // Ao retomar a conversa, só completa o que falta no rascunho (efeito abaixo).
    if (resumedAt) return;
    const current: DraftFields = {
      assistantName,
      personality,
      objectiveText,
      instructionsText,
      companyConfiguration,
    };
    const next = mergeConversationIntoDraft(
      current,
      config,
      updatedFields ?? null,
      sourceRevision ?? configurationRevision,
    );
    // Só a ordem das chaves ou a revisão mudou: nada a salvar, e a confirmação de
    // publicação continua marcada.
    if (draftContent(next) === draftContent(current)) return;
    commitEditor(next);
    setProposals(next.companyConfiguration?.catalogEntries ?? []);
    setPublishApproved(false);
    // A resposta do chat também é salva sozinha; ela não apaga edição manual.
    manualTouched.current = true;
    setNotice('Suas respostas foram para o rascunho. Teste e publique quando estiver pronto.');
  }

  // Ao abrir a página, o que o chat já sabe completa o rascunho. Destrava quem
  // respondeu tudo no chat e via "Faltam perguntas" na publicação.
  const conversationRevision = configuratorState?.revision;
  useEffect(() => {
    if (loading || !settings?.enabled || !settings.canEdit || !configuratorState) return;
    applyConfiguration(
      configuratorState.configuration,
      configuratorState.missingFields,
      undefined,
      configuratorState.revision,
      null,
    );
    // Só quando a página termina de carregar ou a conversa muda de revisão.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applyConfiguration e configuratorState mudam a cada edição; incluí-los reexecutaria o efeito a cada tecla e sobrescreveria o rascunho do dono
  }, [loading, settings?.enabled, settings?.canEdit, conversationRevision]);

  // A etapa aberta vale também na URL: o tour por etapa e o "voltar" acompanham.
  function goToStepHash(hash: string) {
    if (window.location.hash !== hash) window.location.hash = hash;
  }

  function openConfiguration() {
    setPanel(null);
    setStep('conversar');
    goToStepHash('#assistente');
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
    setStep('testar');
    goToStepHash('#assistente/testar');
    setMobileView('simulator');
    requestAnimationFrame(() => {
      simulatorRef.current?.scrollIntoView({ block: 'start' });
      simulatorRef.current
        ?.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')
        ?.focus({ preventScroll: true });
    });
  }

  function openPublish() {
    setPanel(null);
    setStep('publicar');
    goToStepHash('#assistente/publicar');
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  }
  function openAdvanced() {
    setStep('publicar');
    goToStepHash('#assistente/publicar');
    setPanel('review');
  }
  function openCatalog(index: number | null = null) {
    setEditingService(index);
    setCatalogVisited(true);
    setPanel('catalog');
  }

  function applyCatalogEntries(entries: ConfiguratorConfiguration['proposedCatalogEntries']) {
    manualTouched.current = true;
    manualEdits.current = true;
    commitEditor({
      assistantName,
      personality,
      objectiveText,
      instructionsText,
      companyConfiguration: {
        businessSummary:
          companyConfiguration?.businessSummary ??
          configuratorState?.configuration.businessSummary ??
          '',
        pricingPolicy: entries.some((item) => item.priceCents !== null)
          ? 'FIXED'
          : 'QUOTE_REQUIRED',
        requiredCustomerData:
          companyConfiguration?.requiredCustomerData ??
          configuratorState?.configuration.requiredCustomerData ??
          '',
        handoffRules:
          companyConfiguration?.handoffRules ?? configuratorState?.configuration.handoffRules ?? '',
        commercialPolicy:
          companyConfiguration?.commercialPolicy ??
          configuratorState?.configuration.commercialPolicy ??
          null,
        configuratorRevision: configurationRevision,
        catalogEntries: entries,
      },
    });
    setPublishApproved(false);
    setNotice(
      'Serviços preparados no rascunho. Salve para testar e revise para publicar junto do perfil.',
    );
  }

  function saveService(entry: Item) {
    const entries = companyConfiguration?.catalogEntries ?? proposals;
    const edited = editingService === null ? undefined : entries[editingService];
    const next = {
      ...entry,
      currency: 'BRL' as const,
      ...(edited?.durationDays ? { durationDays: edited.durationDays } : {}),
    };
    applyCatalogEntries(
      edited
        ? entries.map((item, index) => (index === editingService ? next : item))
        : [...entries, next],
    );
    setHighlightService(entry.name);
    setServiceText('');
    setEditingService(null);
    closePanel();
    setNotice(
      edited
        ? `Serviço "${entry.name}" atualizado.`
        : `Serviço "${entry.name}" adicionado à lista.`,
    );
  }

  async function removeService(index: number) {
    const entries = companyConfiguration?.catalogEntries ?? proposals;
    const item = entries[index];
    if (!item) return;
    const accepted = await confirm({
      title: `Remover "${item.name}"?`,
      text: 'O serviço sai do rascunho. O WhatsApp só muda quando você publicar.',
      confirmLabel: 'Remover',
      tone: 'danger',
    });
    if (!accepted) return;
    applyCatalogEntries(entries.filter((_, position) => position !== index));
    setNotice(`Serviço "${item.name}" removido do rascunho.`);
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

  // O tutorial abre a Etapa 2/3 pela sub-rota mesmo com a página já aberta.
  useEffect(() => {
    const syncStepFromHash = () => {
      const hashStep = assistantStepFromHash(window.location.hash);
      if (!hashStep) return;
      setStep(hashStep);
      if (hashStep === 'testar') setMobileView('simulator');
      if (hashStep === 'conversar') setMobileView('chat');
    };
    syncStepFromHash();
    window.addEventListener('hashchange', syncStepFromHash);
    return () => window.removeEventListener('hashchange', syncStepFromHash);
  }, []);

  // Quem já testou e voltou não recomeça do zero: o servidor é o piso da contagem.
  useEffect(() => {
    let active = true;
    void loadProgress()
      .then((progress) => {
        if (active) setServerTestedQuestions(progress.facts.questionsTested);
      })
      .catch(() => {
        // Sem o progresso, vale só a contagem desta sessão.
      });
    return () => {
      active = false;
    };
  }, []);

  // Carga lenta nunca vira esqueleto indefinido (achado 5): a pessoa recebe o
  // erro com "Tentar novamente" e o formulário aparece assim que o rascunho chega.
  useEffect(() => {
    if (!loading) {
      setSlowLoad(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowLoad(true), 8_000);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const valid =
    assistantName.trim().length >= 1 &&
    assistantName.length <= 60 &&
    objectiveText.trim().length >= 1 &&
    objectiveText.length <= 2000 &&
    instructionsText.length <= 2000;

  // Campos do editor na renderização atual: um salvamento que volta depois de uma
  // resposta do chat não pode trazer de volta o texto antigo.
  const editorKey = editorKeyOf({
    assistantName,
    personality,
    objectiveText,
    instructionsText,
    companyConfiguration,
  });
  latestEditorKey.current = editorKey;

  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!settings?.canEdit || saving || loading || conflicted || !valid || !current()) return;
    const sentKey = editorKey;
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
      const result = (await response.json()) as {
        draft: AssistantDraft;
        missingAssistantQuestions?: string[];
      };
      if (!current()) return;
      setRevision(result.draft.revision);
      // Se o editor mudou durante o envio (por exemplo, uma resposta do chat), o
      // texto novo fica e o salvamento automático roda de novo.
      if (latestEditorKey.current === sentKey) {
        manualTouched.current = false;
        commitEditor({
          assistantName: result.draft.assistantName,
          personality: result.draft.personality,
          objectiveText: result.draft.objectiveText,
          instructionsText: result.draft.instructionsText ?? '',
          companyConfiguration: result.draft.companyConfiguration ?? null,
        });
      }
      setSettings((previous) =>
        previous
          ? {
              ...previous,
              draft: result.draft,
              missingAssistantQuestions: result.missingAssistantQuestions ?? [],
            }
          : previous,
      );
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
    stableJson(companyConfiguration) === stableJson(settings.draft.companyConfiguration ?? null),
  );
  const draftIsPublished = Boolean(
    savedMatchesEditor &&
    settings?.draft &&
    settings.publishedProfile?.draftRevision === settings.draft.revision,
  );

  // Ficha resumida usada pelo trilho "Conversar": só campos reais do rascunho.
  const briefDraft = settings?.draft?.companyConfiguration ?? null;
  const briefLive = configuratorState?.configuration ?? null;
  const briefAnswers = [
    Boolean(briefDraft?.businessSummary ?? briefLive?.businessSummary),
    (briefDraft?.catalogEntries ?? briefLive?.proposedCatalogEntries ?? []).length > 0,
    Boolean(settings?.draft?.objectiveText ?? briefLive?.objectiveText),
    (briefDraft?.pricingPolicy ?? briefLive?.pricingPolicy ?? 'PENDING') !== 'PENDING',
    Boolean(briefDraft?.requiredCustomerData ?? briefLive?.requiredCustomerData),
    Boolean(briefDraft?.handoffRules ?? briefLive?.handoffRules),
    Boolean(
      (() => {
        const policy = briefDraft?.commercialPolicy ?? briefLive?.commercialPolicy ?? null;
        return Boolean(policy && (policy.discount || policy.installments || policy.deposit));
      })(),
    ),
  ];
  const briefAnswered = briefAnswers.filter(Boolean).length;
  const published = settings?.publishedProfile;
  const draftChanges = settings?.draft
    ? [
        settings.draft.assistantName !== (published?.assistantName ?? ''),
        settings.draft.personality !== (published?.personality ?? ''),
        settings.draft.objectiveText !== (published?.objectiveText ?? ''),
        (settings.draft.instructionsText ?? '') !== (published?.instructionsText ?? ''),
        stableJson(settings.draft.companyConfiguration ?? null) !==
          stableJson(published?.companyConfiguration ?? null),
      ].filter(Boolean).length
    : 0;
  const testedForDraft = Boolean(
    testedDraft &&
    testedDraft.revision === settings?.draft?.revision &&
    testedDraft.session === getSessionGeneration(),
  );
  const testedCount = mergeTestedQuestions(
    testedForDraft ? testedQuestions : 0,
    serverTestedQuestions,
  );
  const versionMeta = settings?.publishedVersion
    ? draftChanges
      ? `Versão ${settings.publishedVersion} · ${draftChanges} ${draftChanges === 1 ? 'alteração' : 'alterações'} no rascunho`
      : `Versão ${settings.publishedVersion} no ar`
    : 'Ainda não publicado';
  const conversarDone = assistantConversationDone(settings?.missingAssistantQuestions);
  const conversarState = conversarDone ? 'done' : 'current';
  const testarState = testedCount >= 3 ? 'done' : conversarDone ? 'current' : 'todo';
  const publicarState =
    settings?.publishedVersion && !draftChanges ? 'done' : conversarDone ? 'current' : 'todo';
  const simulatorSuggestions = (() => {
    const entries = briefDraft?.catalogEntries ?? briefLive?.proposedCatalogEntries ?? [];
    const questions: string[] = [];
    for (const entry of entries) {
      if (entry.priceCents !== null && questions.length < 2)
        questions.push(`Quanto custa ${entry.name}?`);
      else if (entry.priceCents === null && !questions.includes(`Como funciona ${entry.name}?`))
        questions.push(`Como funciona ${entry.name}?`);
      if (questions.length >= 3) break;
    }
    if ((briefDraft?.commercialPolicy ?? briefLive?.commercialPolicy)?.discount?.offered)
      questions.push('Tem desconto no Pix?');
    const installments = (briefDraft?.commercialPolicy ?? briefLive?.commercialPolicy)
      ?.installments;
    if (installments?.offered && (installments.maxInstallments ?? 0) > 1)
      questions.push(`Parcela em ${installments.maxInstallments}x?`);
    return questions.slice(0, 5);
  })();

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
  const savedRecently = savedAt !== null && clock - savedAt < 60_000;
  useEffect(() => {
    if (savedAt === null) return;
    const interval = setInterval(() => setClock(Date.now()), savedRecently ? 1000 : 30_000);
    return () => clearInterval(interval);
  }, [savedAt, savedRecently]);
  useEffect(() => {
    if (!publicationMessage || !focusPublicationMessage.current) return;
    focusPublicationMessage.current = false;
    publicationMessageRef.current?.focus();
  }, [publicationMessage]);
  const savedAgo = savedAt ? timeAgo(clock - savedAt) : null;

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
            draft: data.draft,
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
        const failure = (await response.json().catch(() => null)) as {
          error?: string;
          missing?: string[];
        } | null;
        if (failure?.error === 'assistant_incomplete') {
          setSettings((previous) =>
            previous
              ? {
                  ...previous,
                  missingAssistantQuestions:
                    failure.missing ?? previous.missingAssistantQuestions ?? [],
                }
              : previous,
          );
          setPublicationMessage(
            'Responda as perguntas obrigatórias do Meu Assistente antes de publicar.',
          );
          return;
        }
        setPublicationMessage(
          response.status === 409
            ? 'Versão alterada em outra sessão. Recarregue antes de publicar.'
            : 'Publicação não realizada. Confira suas permissões e tente novamente.',
        );
        return;
      }
      const publication = (await response.json()) as { version: number };
      const data = await confirmPublication(publication.version);
      // No tutorial, a publicação leva ao próximo passo dos Primeiros passos: se ele
      // é testar na mesma tela, fecha a revisão e abre a Etapa 2; se é outra tela,
      // o refresh navega sozinho. A decisão da Etapa 2 lê o progresso atual, depois
      // da publicação confirmada — não o baseline da última sonda, que um poll já
      // pode ter atualizado com `assistantPublished=true`.
      if (action === 'publish') {
        void refreshFirstSteps();
        void loadProgress()
          .then((progress) => {
            if (assistantStepAfterPublish(progress) !== 'testar' || !current()) return;
            setPublicationMessage('');
            openSimulator();
          })
          .catch(() => {
            // Sem o progresso, a revisão fica aberta com a confirmação da publicação.
          });
      }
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
        ) : loading && !slowLoad ? (
          <div className="assistant-loading" role="status" aria-label="Carregando Meu Assistente">
            <Skeleton width="240px" height="26px" label="Carregando título" />
            <Skeleton width="100%" height="16px" label="Carregando descrição" />
            <Skeleton width="70%" height="16px" label="Carregando descrição" />
            <Skeleton width="100%" height="180px" radius="14px" label="Carregando configuração" />
          </div>
        ) : loading ? (
          <ErrorState
            title="O Meu Assistente está demorando para carregar"
            description="A conexão com o servidor não respondeu. Você pode tentar de novo sem perder nada."
            retryLabel="Tentar novamente"
            onRetry={() => {
              if (controller.current) void load(controller.current.signal);
            }}
          />
        ) : (
          <EmptyState
            icon="alert"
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

  // O resumo e a contagem de "Mais ajustes" leem a configuração salva, não a
  // conversa do configurador, que pode estar vazia ou desatualizada.
  const summary = buildCompanySummary({
    companyName,
    draft: settings.draft,
    published: settings.publishedProfile,
    configurator: configuratorState,
  });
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
            aria-describedby="assistant-objective-count"
            onChange={(event) => {
              setObjectiveText(event.target.value);
              setNotice('');
            }}
          />
        </label>
        <small id="assistant-objective-count">{objectiveText.length}/2000 caracteres</small>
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
        <p>Orientações de comportamento, não preços ou horários.</p>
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
        conflicted ||
        (settings.missingAssistantQuestions?.length ?? 0) > 0
      }
      onClick={() => void submitPublication('publish')}
    >
      {publishing ? 'Publicando…' : 'Publicar perfil no WhatsApp'}
    </button>
  );
  const renderPublicationEditor = (
    withPublish = true,
    draftActions: Pick<PublishReviewProps, 'onSave' | 'onEditDraft'> = {},
  ) => (
    <PublishReview
      {...draftActions}
      draftRevision={settings.draft?.revision ?? null}
      saved={savedMatchesEditor}
      saving={saving}
      canSave={
        !savedMatchesEditor && valid && !saving && !loading && !conflicted && !configuratorBusy
      }
      services={companyConfiguration?.catalogEntries ?? null}
      company={companyConfiguration ?? null}
      objectiveText={objectiveText}
      instructionsText={instructionsText}
      gaps={summary.missingCount}
      missingQuestions={settings.missingAssistantQuestions}
      published={draftIsPublished}
      publishing={publishing}
      publishedVersion={settings.publishedVersion ?? null}
      canEdit={Boolean(settings.canEdit)}
      approved={publishApproved}
      onApprovedChange={setPublishApproved}
      {...(withPublish ? { publishButton } : {})}
      history={(settings.publishedHistory ?? [])
        .filter((x) => x.version !== settings.publishedVersion)
        .filter((x) => !settings.publishedProfile?.companyConfiguration || x.companyConfiguration)
        .map((x) => ({ version: x.version, label: `Versão ${x.version} — ${x.assistantName}` }))}
      restoreVersion={restoreVersion}
      onRestoreVersionChange={(value) => {
        setRestoreVersion(value);
        setRestoreApproved(false);
      }}
      restoreApproved={restoreApproved}
      onRestoreApprovedChange={setRestoreApproved}
      restoreDisabled={!restoreApproved || !restoreVersion || publishing || publicationUnconfirmed}
      onRestore={() => void submitPublication('rollback')}
      message={publicationMessage}
      messageRef={publicationMessageRef}
      unconfirmed={publicationUnconfirmed}
      onCheckPublication={() => void checkPublication()}
    />
  );
  const journeyBusy = !settings.canEdit || loading || saving || publishing || configuratorBusy;
  const studio = Boolean(settings.capabilities?.configurator);
  const closePanel = () => setPanel(null);
  const stepNav =
    studio && settings.canEdit ? (
      <nav className="assistant-step-nav" aria-label="Próximo passo" data-tour="assistant-step-nav">
        {step === 'conversar' ? (
          <>
            <p>
              {conversarDone
                ? 'Tudo respondido. Agora teste como se fosse um cliente.'
                : `Responda as perguntas no chat (${briefAnswered} de 7). Pode testar quando quiser.`}
            </p>
            <Button variant="primary" disabled={journeyBusy} onClick={openSimulator}>
              Continuar: testar
              <span aria-hidden="true">→</span>
            </Button>
          </>
        ) : step === 'testar' ? (
          <>
            <Button variant="ghost" disabled={journeyBusy} onClick={openConfiguration}>
              Voltar para a conversa
            </Button>
            <Button variant="primary" disabled={journeyBusy} onClick={openPublish}>
              Continuar: publicar
              <span aria-hidden="true">→</span>
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" disabled={journeyBusy} onClick={openSimulator}>
              Voltar para o teste
            </Button>
            <Button
              variant="primary"
              disabled={journeyBusy || !settings.capabilities?.publishing}
              onClick={openAdvanced}
            >
              <Icon name="rocket" />
              Revisar e publicar
            </Button>
          </>
        )}
      </nav>
    ) : null;
  const manualEdit =
    studio && step === 'publicar' && settings.canEdit ? (
      <section className="assistant-manual-edit" aria-label="Editar à mão">
        <p>Prefere ajustar à mão?</p>
        <Button variant="ghost" disabled={configuratorBusy} onClick={() => setPanel('company')}>
          <Icon name="sliders" />
          Ver ficha
        </Button>
        <Button variant="ghost" disabled={configuratorBusy} onClick={() => setPanel('advanced')}>
          <Icon name="sliders" />
          Mais ajustes
        </Button>
      </section>
    ) : null;

  return (
    <Page
      title="Meu Assistente"
      actions={
        <div className="assistant-toolbar" data-tour="assistant-toolbar">
          <span
            className="assistant-status"
            data-state={saveFailed ? 'error' : saving ? 'saving' : 'saved'}
            role="status"
            aria-live="polite"
            aria-label="Estado do rascunho"
            title={savedAgo ? `Salvo ${savedAgo}` : undefined}
          >
            <Icon name={saveFailed ? 'alert' : 'check'} aria-hidden="true" />
            {saveFailed
              ? 'Não salvou'
              : saving
                ? 'Salvando…'
                : dirty
                  ? 'Alterações não salvas'
                  : 'Rascunho salvo'}
          </span>
          {!(studio && settings.canEdit) ? (
            <Button
              variant="ghost"
              disabled={configuratorBusy}
              onClick={() => setPanel('advanced')}
            >
              <Icon name="sliders" />
              Mais ajustes
            </Button>
          ) : null}
          {!studio ? (
            <Button variant="ghost" disabled={configuratorBusy} onClick={() => setPanel('company')}>
              <Icon name="sliders" />
              Ver ficha
            </Button>
          ) : null}
          {settings.canEdit ? (
            <Button
              variant="primary"
              disabled={configuratorBusy || !settings.capabilities?.publishing}
              onClick={openAdvanced}
            >
              <Icon name="rocket" />
              Publicar
            </Button>
          ) : null}
        </div>
      }
    >
      <div
        className="assistant-page"
        aria-labelledby="assistant-title"
        {...(studio ? { 'data-step': step } : {})}
      >
        <h2 id="assistant-title" className="sr-only">
          Meu Assistente
        </h2>
        {studio ? (
          <>
            <ol
              className="assistant-steps"
              aria-label="Etapas da configuração"
              data-tour="assistant-steps"
            >
              {[
                {
                  label: 'Conversar',
                  meta: `${briefAnswered} de 7 perguntas`,
                  state: conversarState,
                  action: openConfiguration,
                  disabled: journeyBusy,
                },
                {
                  label: 'Testar',
                  meta: `${Math.min(testedCount, 3)} de 3 perguntas`,
                  state: testarState,
                  action: openSimulator,
                  disabled: journeyBusy || !settings.capabilities?.simulation,
                },
                {
                  label: 'Publicar',
                  meta: versionMeta,
                  state: publicarState,
                  action: openPublish,
                  disabled: journeyBusy || !settings.capabilities?.publishing,
                },
              ].map((item, index) => (
                <li
                  key={item.label}
                  data-state={item.state}
                  data-open={
                    ['conversar', 'testar', 'publicar'][index] === step ? 'true' : undefined
                  }
                >
                  {index > 0 ? <span className="sep" aria-hidden="true" /> : null}
                  <button
                    type="button"
                    onClick={item.action}
                    disabled={item.disabled}
                    aria-label={`Etapa ${index + 1}: ${item.label}`}
                    aria-current={
                      ['conversar', 'testar', 'publicar'][index] === step ? 'step' : undefined
                    }
                  >
                    <span className="n" aria-hidden="true">
                      {item.state === 'done' ? <Icon name="check" /> : index + 1}
                    </span>
                    <span className="copy">
                      <strong>{item.label}</strong>
                      <small>{item.meta}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {settings.capabilities?.publishing && (!studio || step === 'publicar') ? (
          <div
            className="assistant-publication-status"
            data-tour="assistant-publication-status"
            data-version={settings.publishedVersion ? 'published' : 'draft'}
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
                    ? `Versão ${settings.publishedVersion}`
                    : 'Ainda não publicado'}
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
                      : 'Os clientes só falam com o assistente depois que você publicar.'}
            </small>
            {publicationUnconfirmed ? (
              <Button variant="soft" disabled={publishing} onClick={() => void checkPublication()}>
                Consultar publicação
              </Button>
            ) : null}
          </div>
        ) : null}
        <div
          className="assistant-workspace"
          data-mobile-view={studio ? mobileView : 'both'}
          {...(studio ? { 'data-step': step } : {})}
        >
          <div
            ref={configuratorRef}
            className="assistant-workspace-editor"
            data-tour="assistant-workspace-editor"
          >
            {settings.canEdit && studio ? (
              <AssistantConfigurator
                key={getSessionGeneration()}
                unsaved={dirty}
                canSave={valid && !saving && !loading && !conflicted}
                saveNotice={error || (saving ? 'Salvando rascunho…' : '')}
                onConfiguration={applyConfiguration}
                onSession={reviewConfiguratorSession}
                onBusyChange={setConfiguratorBusy}
                onReset={() => {
                  if (ownerProtected()) return;
                  commitEditor({
                    assistantName: settings.draft?.assistantName ?? '',
                    personality: settings.draft?.personality ?? 'FRIENDLY_CLOSE',
                    objectiveText: settings.draft?.objectiveText ?? '',
                    instructionsText: settings.draft?.instructionsText ?? '',
                    companyConfiguration: settings.draft?.companyConfiguration ?? null,
                  });
                  setNotice('');
                }}
                onOpenAdvanced={() => setPanel('advanced')}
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
              {...(companyName ? { companyName } : {})}
              personality={personality}
              objectiveText={objectiveText}
              suggestions={simulatorSuggestions}
              testedCount={testedCount}
              publicationStatus={
                settings.publishedProfile &&
                settings.draft &&
                settings.publishedProfile.draftRevision === settings.draft.revision
                  ? 'Esta revisão está publicada no WhatsApp.'
                  : `Teste usa o rascunho salvo. WhatsApp: ${settings.publishedVersion ? `versão ${settings.publishedVersion}` : 'nada publicado ainda'}.`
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
              onTested={(testedRevision) => {
                setTestedDraft({ revision: testedRevision, session: getSessionGeneration() });
                setTestedQuestions((count) =>
                  testedDraft && testedDraft.revision !== testedRevision ? 1 : count + 1,
                );
              }}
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
            title={editingService === null ? 'Adicionar serviço' : 'Editar serviço'}
            icon="tag"
            size="wide"
            open={panel === 'catalog'}
            onClose={closePanel}
            {...(studio
              ? {
                  footer: (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => serviceSubmit.current()}
                      >
                        <Icon name="check" />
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
                key={editingService ?? 'new'}
                text={serviceText}
                onTextChange={setServiceText}
                existingNames={(companyConfiguration?.catalogEntries ?? proposals)
                  .filter((_, index) => index !== editingService)
                  .map((item) => item.name)}
                {...(editingService !== null &&
                (companyConfiguration?.catalogEntries ?? proposals)[editingService]
                  ? { initial: (companyConfiguration?.catalogEntries ?? proposals)[editingService] }
                  : {})}
                onSave={saveService}
                submitRef={serviceSubmit}
              />
            ) : (
              <AssistantCatalog key={getSessionGeneration()} proposals={proposals} readOnly />
            )}
          </AssistantPanel>
        ) : null}
        {step !== 'publicar' ? stepNav : null}
        {!studio || step === 'publicar' ? (
          <section
            className="assistant-services"
            aria-labelledby="assistant-services-title"
            data-tour="assistant-services"
          >
            <header>
              <div>
                <h3 id="assistant-services-title">Serviços</h3>
              </div>
              {studio && settings.canEdit ? (
                <Button
                  variant="soft"
                  disabled={configuratorBusy}
                  onClick={() => openCatalog()}
                  aria-label="Adicionar serviço"
                >
                  <Icon name="plus" />
                  Adicionar serviço
                </Button>
              ) : null}
            </header>
            {highlightService ? (
              <p className="sr-only" role="status">
                Serviço &quot;{highlightService}&quot; adicionado à lista.
              </p>
            ) : null}
            {studio ? (
              <AssistantServiceList
                services={companyConfiguration?.catalogEntries ?? proposals}
                highlightName={highlightService}
                canEdit={Boolean(settings.canEdit) && !configuratorBusy}
                onAdd={() => openCatalog()}
                onEdit={(index) => openCatalog(index)}
                onRemove={(index) => void removeService(index)}
              />
            ) : (
              <AssistantCatalog
                key={getSessionGeneration()}
                proposals={proposals}
                highlightName={highlightService}
                readOnly
              />
            )}
          </section>
        ) : null}
        {step === 'publicar' ? (
          <>
            {manualEdit}
            {stepNav}
          </>
        ) : null}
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
            icon={panel === 'company' ? 'building' : panel === 'review' ? 'rocket' : 'sliders'}
            {...(panel === 'advanced' ? { size: 'wide' as const } : {})}
            onClose={closePanel}
            footer={
              panel === 'company' ? (
                <>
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
                    <Button type="submit" variant="primary" form="assistant-draft-form">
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
              <PopupSection title="Resumo do que a IA já sabe" icon="sparkles">
                <AssistantConfigurationSummary
                  unsaved={dirty}
                  state={configuratorState}
                  companyName={companyName}
                  draft={settings.draft}
                  published={settings.publishedProfile}
                />
              </PopupSection>
            ) : null}
            {panel === 'advanced' ? (
              <>
                {studio ? (
                  <PopupSection title="Perfil do assistente" icon="person">
                    {draftEditor}
                  </PopupSection>
                ) : null}
                {settings.capabilities?.publishing ? (
                  <PopupSection title="Publicação" icon="rocket">
                    <p>Publicar só na Etapa 3, depois de testar.</p>
                    {advancedNextStep(testedCount) === 'testar' ? (
                      <Button variant="ghost" onClick={openSimulator}>
                        <Icon name="chat" />
                        Ir para Testar
                      </Button>
                    ) : (
                      <Button variant="ghost" onClick={openAdvanced}>
                        <Icon name="rocket" />
                        Ir para Publicar
                      </Button>
                    )}
                  </PopupSection>
                ) : null}
                <PopupSection title="Instruções de atendimento" icon="chat">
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
                                  commitEditor({
                                    assistantName,
                                    personality,
                                    objectiveText,
                                    instructionsText: [
                                      instructionsText.trim(),
                                      item.instructionsText,
                                    ]
                                      .filter(Boolean)
                                      .join('\n'),
                                    companyConfiguration,
                                  });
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
                </PopupSection>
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
                {settings.capabilities?.publishing ? (
                  renderPublicationEditor(false, {
                    onEditDraft: () => setPanel('advanced'),
                    onSave: () => void save(),
                  })
                ) : (
                  <p>A publicação ainda não está habilitada para esta empresa.</p>
                )}
                {error ? (
                  <p role="alert" className="error">
                    {error}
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
              </>
            ) : null}
          </AssistantPanel>
        ) : null}
      </div>
    </Page>
  );
}
