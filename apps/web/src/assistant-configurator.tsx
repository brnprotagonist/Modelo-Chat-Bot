import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { AssistantIcon } from './assistant-panel.js';
import { prepareRecordedAudio } from './assistant-recording.js';
import { Button, Icon, useConfirm } from './ui/index.js';
import { buildCompanySummary, type SummaryProfile } from './assistant-summary.js';
import './assistant-configurator.css';

export type ConfiguratorConfiguration = {
  assistantName: string;
  companyName: string;
  businessSummary: string;
  objectiveText: string;
  personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
  instructionsText: string;
  pricingPolicy: 'PENDING' | 'QUOTE_REQUIRED' | 'FIXED';
  proposedCatalogEntries: Array<{
    kind: 'SERVICE' | 'PRODUCT';
    name: string;
    priceCents: number | null;
    currency: 'BRL';
    chargedBy: string;
    scope?: string;
    durationDays?: number | null;
  }>;
  requiredCustomerData: string;
  handoffRules: string;
  commercialPolicy?: CommercialPolicyShape | null;
  pendingFields: string[];
  companyFieldsReviewed?: string[];
};
export type CommercialPolicyShape = {
  discount: { offered: boolean; maxPercentPix: number | null } | null;
  installments: {
    offered: boolean;
    maxInstallments: number | null;
    withInterest: boolean | null;
  } | null;
  deposit: { required: boolean; percent: number | null } | null;
};
export type ConfiguratorSite = {
  url: string;
  host: string;
  pagesRead: number;
  fields: string[];
  priceNotes: string[];
  readAt: string;
};
export type ConfiguratorState = {
  /** Campos que a última resposta mudou (o painel leva só esses ao rascunho). */
  lastUpdatedFields?: string[];
  revision: number;
  configuration: ConfiguratorConfiguration;
  messages: Array<{ id: string; role: 'user' | 'assistant'; content: string; createdAt?: string }>;
  missingFields: string[];
  readiness: string;
  nextQuestion: string | null;
  nextExample?: string | null;
  site?: ConfiguratorSite | null;
  usage: { inputTokens: number; outputTokens: number; estimatedCostUsd: number };
};
const endpoint = '/api/settings/assistant/configurator';
const audioExtensions: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
};
export const companyBriefItems = [
  'Empresa e atividade',
  'Produtos, serviços e público',
  'Objetivo do atendimento',
  'Preços fixos ou sob orçamento',
  'Dados que pedir ao cliente',
  'Encaminhamento humano e limites',
  'Desconto, parcelamento e sinal',
];
export function companyBriefComplete(c: ConfiguratorConfiguration) {
  const reviewed = c.companyFieldsReviewed ?? [];
  return [
    ['business', Boolean(c.businessSummary)],
    ['objective', Boolean(c.objectiveText)],
    ['pricing', c.pricingPolicy !== 'PENDING'],
    ['customerData', Boolean(c.requiredCustomerData)],
    ['handoff', Boolean(c.handoffRules)],
  ].every(
    ([key, answered]) =>
      (answered && !c.pendingFields.includes(String(key))) || reviewed.includes(String(key)),
  );
}
const siteFieldLabels: Record<string, string> = {
  businessSummary: 'Negócio e público',
  objectiveText: 'Objetivo',
  instructionsText: 'Orientações',
  requiredCustomerData: 'Dados para atender',
  handoffRules: 'Encaminhamento humano e limites',
};
/** Ramo escolhido no início: preenche a primeira resposta no formato do setor. */
export const businessSegments = [
  [
    'Loja de roupa',
    'Somos uma loja de roupas em [cidade]: vendemos [tipo de peça] para [público].',
  ],
  ['Beleza e estética', 'Somos um salão de beleza em [cidade]: fazemos [serviços] para [público].'],
  ['Saúde', 'Somos uma clínica de [especialidade] em [cidade]: atendemos [público].'],
  [
    'Alimentação',
    'Somos um(a) [restaurante, lanchonete, confeitaria] em [cidade]: vendemos [o quê].',
  ],
  ['Educação e cursos', 'Damos aulas de [assunto] em [cidade ou online] para [público].'],
  ['Tecnologia e software', 'Desenvolvo [sites, sistemas, aplicativos] para [tipo de cliente].'],
  ['Reforma e serviços', 'Fazemos [serviço] em [cidade] para [casas, empresas].'],
  ['Outro ramo', 'Somos uma empresa de [ramo] em [cidade]: vendemos [o quê] para [público].'],
] as const;
const tones = {
  FRIENDLY_CLOSE: 'Simpático e próximo',
  PROFESSIONAL_DIRECT: 'Profissional e objetivo',
  CASUAL_WELCOMING: 'Descontraído e acolhedor',
};

/** Perguntas obrigatórias: o painel usa a mesma chave do backend. */
export const assistantQuestionLabels: Record<string, string> = {
  identity: 'Nome do assistente',
  business: 'O que a empresa faz e quem costuma procurar',
  objective: 'Primeira função do assistente',
  personality: 'Jeito de conversar',
  pricing: 'Preços fixos ou sob orçamento',
  customerData: 'Dados que o cliente informa',
  handoff: 'Quando chamar uma pessoa e limites',
  discount: 'Você dá desconto?',
  installments: 'Parcela?',
  deposit: 'Pede sinal ou entrada?',
};

/** Texto da pergunta, igual ao do backend, para a faixa de pergunta em aberto. */
const assistantQuestionPrompts: Record<string, string> = {
  identity: 'Como quer chamar seu assistente?',
  business: 'O que sua empresa faz e quem costuma procurar seus produtos ou serviços?',
  objective: 'Qual deve ser a primeira função do assistente no atendimento?',
  personality: 'Como prefere o jeito de conversar: próximo, objetivo ou descontraído?',
  pricing: 'Há produtos ou serviços com preço fixo, ou tudo depende de orçamento?',
  customerData:
    'O que o cliente precisa informar antes do orçamento ou encaminhamento? Pode ser nada obrigatório.',
  handoff: 'Quando devemos chamar uma pessoa da equipe e o que o assistente não pode prometer?',
  discount: 'Você dá desconto?',
  installments: 'Parcela?',
  deposit: 'Pede sinal ou entrada?',
};

/** Leva à pergunta em Meu Assistente; o configurador lê `pergunta` na URL. */
export function assistantQuestionHref(key: string) {
  return `/?pergunta=${encodeURIComponent(key)}#assistente`;
}

/** Lista do que falta para ligar/publicar a IA, com link para cada pergunta. */
export function MissingAssistantQuestions({ keys }: { keys: readonly string[] }) {
  if (!keys.length) return null;
  return (
    <div className="assistant-missing-questions" role="note">
      <strong>
        {keys.length === 1
          ? 'Falta 1 pergunta obrigatória no Meu Assistente:'
          : `Faltam ${keys.length} perguntas obrigatórias no Meu Assistente:`}
      </strong>
      <ul>
        {keys.map((key) => (
          <li key={key}>
            <a href={assistantQuestionHref(key)}>
              {assistantQuestionLabels[key] ?? key}
              <span aria-hidden="true"> →</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** O servidor não sabe se o rascunho já foi salvo: a tela decide se pede para salvar. */
export function configuratorMessageText(
  message: { role: 'user' | 'assistant'; content: string },
  unsaved: boolean,
) {
  if (unsaved || message.role === 'user') return message.content;
  return message.content.replace('Salve o rascunho para testar; publique', 'Publique');
}

export function AssistantConfigurator(props: {
  unsaved: boolean;
  canSave: boolean;
  saveNotice: string;
  onConfiguration: (
    c: ConfiguratorConfiguration,
    missing: string[],
    resumedAt?: string,
    sourceRevision?: number,
    updatedFields?: readonly string[] | null,
  ) => void;
  onOpenAdvanced: () => void;
  onTest: () => void;
  onSession: (state: ConfiguratorState) => void;
  onReset: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [state, setState] = useState<ConfiguratorState | null>(null);
  const [pendingMessage, setPendingMessage] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [pendingAudio, setPendingAudio] = useState<{
    blob: Blob;
    durationSeconds: number;
    normalize: boolean;
  } | null>(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [audioTranscribed, setAudioTranscribed] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [focusedTopic, setFocusedTopic] = useState('');
  const [focusedQuestion, setFocusedQuestion] = useState<string | null>(null);
  const answeredFocus = useRef(false);
  const confirm = useConfirm();
  const [conflict, setConflict] = useState(false);
  const generation = useRef(getSessionGeneration());
  const controller = useRef<AbortController | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const startingRecording = useRef(false);
  const inFlight = useRef(false);
  const transcribing = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const attachment = useRef<HTMLInputElement>(null);
  const initialLoad = useRef(true);
  const active = useCallback(
    () =>
      Boolean(controller.current && !controller.current.signal.aborted) &&
      generation.current === getSessionGeneration(),
    [],
  );

  const { onBusyChange, onSession } = props;
  // O refresh é estável e roda na abertura; ele chama a configuração mais
  // recente pela ref, sem virar dependência nova a cada render do pai.
  const onConfigurationRef = useRef(props.onConfiguration);
  onConfigurationRef.current = props.onConfiguration;

  const refresh = useCallback(async () => {
    try {
      const response = await apiFetch(endpoint, { signal: controller.current!.signal });
      if (!active()) return;
      if (!response.ok) throw new Error('load');
      const result = (await response.json()) as ConfiguratorState;
      if (!active()) return;
      setState(result);
      onSession(result);
      if (initialLoad.current && result.messages.length > 1)
        onConfigurationRef.current(
          result.configuration,
          result.missingFields,
          result.messages.at(-1)?.createdAt ?? '1970-01-01',
          result.revision,
        );
      initialLoad.current = false;
      setConflict(false);
      setError('');
    } catch {
      if (active())
        setError(
          'Não foi possível carregar a conversa. Tente novamente ou use as configurações avançadas.',
        );
    }
  }, [active, onSession]);
  useEffect(() => {
    const c = new AbortController();
    controller.current = c;
    void refresh();
    return () => {
      c.abort();
      clearTimeout(timer.current);
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, [refresh]);

  useEffect(() => {
    const key = new URLSearchParams(window.location.search).get('pergunta');
    if (key && assistantQuestionLabels[key]) setFocusedQuestion(key);
  }, []);

  // A pergunta em aberto fecha sozinha quando a resposta preenche o campo.
  useEffect(() => {
    if (!focusedQuestion || !state || !answeredFocus.current) return;
    if (state.missingFields.includes(focusedQuestion)) return;
    answeredFocus.current = false;
    setFocusedQuestion(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has('pergunta')) {
      url.searchParams.delete('pergunta');
      window.history.replaceState(window.history.state, '', url);
    }
  }, [focusedQuestion, state]);

  useEffect(() => {
    if (!focusedQuestion) return;
    const element = document.querySelector<HTMLElement>('.assistant-question-focus');
    element?.scrollIntoView({ block: 'start' });
    composer.current?.focus({ preventScroll: true });
  }, [focusedQuestion]);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'instant' });
  }, [state?.messages.length, pendingMessage, busy]);
  useEffect(() => {
    onBusyChange(busy || recording);
  }, [busy, recording, onBusyChange]);
  useEffect(() => {
    if (!pendingAudio) {
      setAudioUrl('');
      return;
    }
    const url = URL.createObjectURL(pendingAudio.blob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingAudio]);

  function apply(result: ConfiguratorState) {
    // O painel leva ao rascunho só os campos que esta resposta mudou.
    props.onConfiguration(
      result.configuration,
      result.missingFields,
      undefined,
      result.revision,
      result.lastUpdatedFields ?? [],
    );
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    await sendText(message);
  }
  async function sendText(value: string) {
    const content = value.trim();
    if (
      !state ||
      busy ||
      inFlight.current ||
      recording ||
      conflict ||
      !content ||
      content.length > 2000 ||
      !active()
    )
      return;
    // Com uma pergunta em aberto, a resposta vai marcada com o assunto para a IA
    // gravar no campo certo, mesmo que a última pergunta do chat fosse outra.
    const outgoing =
      focusedQuestion && assistantQuestionPrompts[focusedQuestion]
        ? `Sobre "${assistantQuestionPrompts[focusedQuestion]}": ${content}`.slice(0, 2000)
        : content;
    if (focusedQuestion) answeredFocus.current = true;
    inFlight.current = true;
    setPendingMessage(outgoing);
    setMessage('');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(endpoint + '/messages', {
        method: 'POST',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: state.revision, message: outgoing }),
      });
      if (!active()) return;
      if (response.status === 409) setConflict(true);
      if (!response.ok) {
        setMessage(content);
        const data = (await response.json().catch(() => ({}))) as { message?: string };
        if (active())
          setError(
            data.message ??
              (response.status === 429
                ? 'Limite de uso atingido. Tente mais tarde.'
                : 'Não foi possível enviar. Seu texto foi preservado.'),
          );
        return;
      }
      const result = (await response.json()) as ConfiguratorState;
      if (!active()) return;
      setState(result);
      props.onSession(result);
      apply(result);
      setPendingAudio(null);
      setNotice('Conversa salva.');
    } catch {
      if (active()) {
        setMessage(content);
        setError('Sem conexão. Mensagem preservada.');
      }
    } finally {
      inFlight.current = false;
      if (active()) {
        setBusy(false);
        setPendingMessage('');
        requestAnimationFrame(() => composer.current?.focus());
      }
    }
  }

  async function studySite(event: FormEvent) {
    event.preventDefault();
    const url = siteUrl.trim();
    if (!state || busy || recording || conflict || !url || !active()) return;
    setBusy(true);
    setError('');
    setNotice('Lendo o site… Isso pode levar alguns segundos.');
    try {
      const response = await apiFetch(endpoint + '/site', {
        method: 'POST',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: state.revision, url }),
      });
      if (!active()) return;
      if (response.status === 409) {
        setConflict(true);
        setError('A conversa mudou em outra sessão. Atualize antes de ler o site.');
        setNotice('');
        return;
      }
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { message?: string };
        if (active())
          setError(
            data.message ??
              (response.status === 429
                ? 'Limite de uso atingido. Tente mais tarde.'
                : 'Não foi possível ler o site. Confira o endereço ou tente novamente.'),
          );
        setNotice('');
        return;
      }
      const result = (await response.json()) as ConfiguratorState;
      if (!active()) return;
      setState(result);
      props.onSession(result);
      apply(result);
      setNotice(
        `Li ${result.site?.pagesRead ?? 1} página(s) de ${result.site?.host ?? url}. Confira o que veio do site antes de publicar.`,
      );
    } catch {
      if (active()) {
        setError('Não foi possível ler o site. Confira o endereço ou tente novamente.');
        setNotice('');
      }
    } finally {
      if (active()) setBusy(false);
    }
  }

  async function transcribe(blob: Blob, durationSeconds = 120, normalize = false) {
    if (!active() || transcribing.current) return;
    setPendingAudio({ blob, durationSeconds, normalize });
    setAudioTranscribed(false);
    const mimeType = blob.type.split(';')[0]!;
    if (
      !['audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/mp4'].includes(mimeType) ||
      !blob.size ||
      blob.size > 4 * 1024 * 1024
    ) {
      setError('Use WAV, WebM, Ogg/Opus ou MP4 de até 4 MB e 2 minutos.');
      return;
    }
    transcribing.current = true;
    setBusy(true);
    setError('');
    setNotice('Transcrevendo áudio…');
    try {
      if (normalize) {
        const prepared = await prepareRecordedAudio(blob);
        if (!active()) return;
        blob = prepared.blob;
        durationSeconds = prepared.durationSeconds;
        setPendingAudio({ blob, durationSeconds, normalize: false });
      }
      const audioBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]!);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (!active()) return;
      const response = await apiFetch(endpoint + '/transcriptions', {
        method: 'POST',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mimeType: blob.type.split(';')[0],
          audioBase64,
          durationSeconds: Math.min(120, Math.max(0.1, durationSeconds)),
        }),
      });
      if (!active()) return;
      const result = (await response.json()) as { text?: string; message?: string };
      if (!active()) return;
      if (!response.ok || !result.text) {
        setError(result.message ?? 'Não foi possível transcrever. Digite ou tente outro áudio.');
        setNotice('');
        return;
      }
      setMessage((old) => [old, result.text].filter(Boolean).join('\n'));
      setAudioTranscribed(true);
      setNotice('Transcrição concluída. Confira e edite o texto antes de enviar.');
    } catch {
      if (active()) setError('Falha na transcrição. Seu texto foi preservado.');
    } finally {
      transcribing.current = false;
      if (active()) setBusy(false);
    }
  }
  async function record() {
    if (busy || recording || startingRecording.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Gravação indisponível. Anexe um áudio ou digite.');
      return;
    }
    startingRecording.current = true;
    setBusy(true);
    try {
      const captured = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active()) {
        captured.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = captured;
      const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) =>
        MediaRecorder.isTypeSupported(m),
      );
      const r = new MediaRecorder(captured, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      let size = 0;
      let failed = false;
      const start = Date.now();
      r.ondataavailable = (event) => {
        size += event.data.size;
        chunks.push(event.data);
        if (size > 4 * 1024 * 1024 && r.state === 'recording') r.stop();
      };
      r.onstop = () => {
        clearTimeout(timer.current);
        captured.getTracks().forEach((t) => t.stop());
        if (!active() || failed) return;
        setRecording(false);
        void transcribe(new Blob(chunks, { type: r.mimeType }), (Date.now() - start) / 1000, true);
      };
      r.onerror = () => {
        failed = true;
        clearTimeout(timer.current);
        captured.getTracks().forEach((t) => t.stop());
        if (active()) {
          setRecording(false);
          setError('Gravação falhou. Anexe um áudio ou digite.');
        }
      };
      recorder.current = r;
      r.start(1000);
      setRecording(true);
      setError('');
      timer.current = setTimeout(() => {
        if (r.state === 'recording') r.stop();
      }, 119_000);
    } catch {
      stream.current?.getTracks().forEach((t) => t.stop());
      if (active())
        setError('Microfone indisponível ou permissão negada. Anexe um áudio ou digite.');
    } finally {
      startingRecording.current = false;
      if (active()) setBusy(false);
    }
  }
  async function reset() {
    if (!state || busy || recording) return;
    const accepted = await confirm({
      title: 'Apagar esta conversa e começar novamente?',
      text: 'O rascunho salvo será preservado.',
      confirmLabel: 'Apagar conversa',
      tone: 'danger',
    });
    if (!accepted) return;
    setBusy(true);
    try {
      const response = await apiFetch(endpoint, {
        method: 'DELETE',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: state.revision }),
      });
      if (!active()) return;
      if (response.status === 409) {
        setConflict(true);
        setError('A conversa mudou. Revise a versão salva antes de reiniciar.');
        return;
      }
      if (!response.ok) throw new Error('reset');
      const result = (await response.json()) as ConfiguratorState;
      if (active()) {
        setState(result);
        props.onSession(result);
        props.onReset();
        setMessage('');
        setError('');
        setNotice('Conversa reiniciada. O rascunho salvo foi preservado.');
      }
    } catch {
      if (active()) setError('Não foi possível reiniciar a conversa.');
    } finally {
      if (active()) setBusy(false);
    }
  }
  const c = state?.configuration;
  const example = (state?.nextExample ?? '').replace(/^exemplo:\s*/i, '').trim();
  const botName = (c?.assistantName || '').trim();
  const topics = [
    { id: 'empresa', label: 'Empresa e atividade', done: Boolean(c?.businessSummary) },
    {
      id: 'servicos',
      label: 'Produtos, serviços e público',
      done: Boolean(c?.proposedCatalogEntries.length),
    },
    { id: 'objetivo', label: 'Objetivo do atendimento', done: Boolean(c?.objectiveText) },
    { id: 'precos', label: 'Preços fixos ou sob orçamento', done: c?.pricingPolicy !== 'PENDING' },
    { id: 'dados', label: 'Dados que pedir ao cliente', done: Boolean(c?.requiredCustomerData) },
    {
      id: 'chamar',
      label: 'Encaminhamento humano e limites',
      done: Boolean(c?.handoffRules),
    },
    {
      id: 'politica',
      label: 'Desconto, parcelamento e sinal',
      done: Boolean(
        c?.commercialPolicy &&
        (c.commercialPolicy.discount ||
          c.commercialPolicy.installments ||
          c.commercialPolicy.deposit),
      ),
    },
  ];
  const answered = topics.filter((topic) => topic.done).length;
  return (
    <section
      className="assistant-configurator"
      aria-label="Configuradora do assistente"
      aria-busy={busy}
    >
      <div className="asst-iv-head">
        <span className="asst-joy" aria-hidden="true">
          <Icon name="sparkles" />
        </span>
        <div className="asst-iv-head-id">
          <strong>
            {botName ? `${botName} · aprendendo sobre a empresa` : 'Aprendendo sobre a empresa'}
          </strong>
        </div>
        <Button variant="ghost" size="sm" disabled={busy} onClick={props.onOpenAdvanced}>
          <Icon name="sliders" />
          Mais ajustes
        </Button>
      </div>
      <div className="asst-topics" role="group" aria-label="Perguntas obrigatórias">
        {topics.map((topic, index) => (
          <button
            key={topic.id}
            type="button"
            className="asst-topic"
            data-state={topic.done ? 'done' : 'todo'}
            title={topic.label}
            onClick={() => {
              setFocusedTopic(topic.label);
              composer.current?.focus();
            }}
          >
            <span className="n" aria-hidden="true">
              {topic.done ? <Icon name="check" /> : index + 1}
            </span>
            {topic.label}
          </button>
        ))}
        <span className="asst-topics-count">{answered} de 7</span>
      </div>
      {focusedQuestion ? (
        <div className="assistant-question-focus" role="note">
          <div>
            <span>Pergunta obrigatória em aberto</span>
            <strong>{assistantQuestionLabels[focusedQuestion]}</strong>
            <p>
              {assistantQuestionPrompts[focusedQuestion]} Responda abaixo, por texto ou áudio, para
              liberar a IA.
            </p>
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() => setFocusedQuestion(null)}
            aria-label="Fechar a pergunta em aberto"
          >
            Fechar
          </button>
        </div>
      ) : null}
      <div
        ref={log}
        className="asst-iv-scroll"
        role="log"
        aria-label="Histórico da configuradora"
        aria-live="polite"
      >
        <span className="asst-iv-day">Hoje</span>
        {(state?.messages ?? [{ id: 'welcome', role: 'assistant', content: '' }]).map((m) => (
          <div className="asst-iv-row" data-from={m.role === 'user' ? 'voce' : 'joy'} key={m.id}>
            {m.role === 'assistant' ? (
              <span className="asst-joy" data-size="sm" aria-hidden="true">
                <Icon name="sparkles" />
              </span>
            ) : null}
            <div className="asst-iv-bubble">
              {m.id === 'welcome' || m.id === 'welcome-existing' ? (
                <>
                  {m.id === 'welcome' ? (
                    <p>
                      Oi! Antes de atender seus clientes, preciso aprender como a empresa funciona.
                    </p>
                  ) : (
                    <p>{m.content}</p>
                  )}
                  <p>
                    Se tiver site, cola o link aqui que eu leio as páginas públicas (até 5) e
                    adianto as primeiras respostas.
                  </p>
                  <form
                    className="asst-iv-inline"
                    onSubmit={(event) => void studySite(event)}
                    aria-label="Estudar site da empresa"
                  >
                    <label className="sr-only" htmlFor="asst-site">
                      Site da empresa
                    </label>
                    <input
                      id="asst-site"
                      className="ui-input"
                      type="text"
                      inputMode="url"
                      autoComplete="url"
                      maxLength={500}
                      value={siteUrl}
                      disabled={!state || busy || recording || conflict}
                      placeholder="https://suaempresa.com.br"
                      onChange={(event) => setSiteUrl(event.target.value)}
                    />
                    <Button
                      variant="soft"
                      type="submit"
                      disabled={!state || busy || recording || conflict || !siteUrl.trim()}
                    >
                      Estudar site
                    </Button>
                  </form>
                  {c && !c.businessSummary ? (
                    <div className="assistant-segment-choices">
                      <p>Ou comece pelo ramo da empresa:</p>
                      <div role="group" aria-label="Ramo da empresa">
                        {businessSegments.map(([label, template]) => (
                          <button
                            key={label}
                            type="button"
                            className="asst-qchip"
                            disabled={!state || busy || recording || conflict}
                            onClick={() => {
                              setMessage(template);
                              composer.current?.focus();
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <p className="asst-iv-help">
                    Preços e prazos do site ficam como “Confirme este preço” até você aprovar.
                  </p>
                  <ul className="assistant-company-checklist">
                    {companyBriefItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <span className="sr-only">{m.role === 'user' ? 'Você' : 'Configuradora'}</span>
                  <p>{configuratorMessageText(m, props.unsaved)}</p>
                </>
              )}
            </div>
          </div>
        ))}
        {pendingMessage ? (
          <>
            <div className="asst-iv-row" data-from="voce">
              <div className="asst-iv-bubble">
                <p>{pendingMessage}</p>
              </div>
            </div>
            <div className="asst-iv-row" data-from="joy">
              <span className="asst-joy" data-size="sm" aria-hidden="true">
                <Icon name="sparkles" />
              </span>
              <div className="asst-iv-typing" role="status" aria-label="Preparando sua resposta">
                <i />
                <i />
                <i />
                <span className="sr-only">Preparando sua resposta…</span>
              </div>
            </div>
          </>
        ) : null}
        {c && companyBriefComplete(c) && state?.missingFields.includes('personality') && !busy ? (
          <div className="assistant-tone-choices" role="group" aria-label="Escolher tom">
            {Object.entries(tones).map(([key, label]) => (
              <button
                key={key}
                className="asst-qchip"
                type="button"
                onClick={() => void sendText('Prefiro um tom ' + label.toLowerCase() + '.')}
              >
                {key === 'FRIENDLY_CLOSE'
                  ? 'Próximo'
                  : key === 'PROFESSIONAL_DIRECT'
                    ? 'Objetivo'
                    : 'Descontraído'}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {state?.site ? (
        <section className="assistant-site-result" aria-label="Conteúdo lido do site">
          <header>
            <strong>Vindo do site</strong>
            <small>
              {state.site.pagesRead} página(s) de {state.site.host} · {state.site.url}
            </small>
          </header>
          {state.site.fields.length ? (
            <ul>
              {state.site.fields.map((field) => (
                <li key={field}>{siteFieldLabels[field] ?? field}</li>
              ))}
            </ul>
          ) : null}
          {state.site.priceNotes.length ? (
            <div className="assistant-site-prices">
              <h4>Confirme este preço</h4>
              <ul>
                {state.site.priceNotes.map((note) => (
                  <li key={note}>
                    <span className="assistant-site-mark">Vindo do site</span> {note}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <small>
            Preços e prazos do site não valem como preço da empresa. A IA só usa o que estiver
            publicado no catálogo.
          </small>
        </section>
      ) : null}
      {example ? (
        <div className="assistant-example" role="group" aria-label="Exemplo de resposta">
          <span className="assistant-example-label">Exemplo para este negócio</span>
          <p className="assistant-example-text">“{example}”</p>
          <div className="assistant-example-actions">
            <span className="assistant-example-hint">
              A IA usa suas palavras como base, sem inventar preço.
            </span>
            <Button
              variant="soft"
              size="sm"
              disabled={busy || recording || conflict}
              onClick={() => setMessage(example)}
            >
              Usar como base
            </Button>
          </div>
        </div>
      ) : null}
      <div className="asst-composer">
        <div className="assistant-chat-feedback">
          {!state && !error ? <span role="status">Recuperando sua conversa…</span> : null}
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : null}
          {notice ? <p role="status">{notice}</p> : null}
          {props.saveNotice ? <p role="status">{props.saveNotice}</p> : null}
          {conflict || (!state && error) ? (
            <button
              type="button"
              className="secondary"
              onClick={() => void refresh()}
              disabled={busy}
            >
              Atualizar conversa mantendo minha mensagem
            </button>
          ) : null}
        </div>
        {pendingAudio && audioUrl ? (
          <div className="settings-feedback" aria-label="Gravação preservada">
            <audio
              controls
              src={audioUrl}
              aria-label="Ouvir áudio gravado"
              style={{ maxWidth: '100%', display: 'block' }}
            />
            {!audioTranscribed ? (
              <button
                type="button"
                className="secondary"
                disabled={busy || recording}
                onClick={() =>
                  void transcribe(
                    pendingAudio.blob,
                    pendingAudio.durationSeconds,
                    pendingAudio.normalize,
                  )
                }
              >
                Tentar transcrever novamente
              </button>
            ) : null}
            <a
              href={audioUrl}
              download={
                'gravacao.' + (audioExtensions[pendingAudio.blob.type.split(';')[0]!] ?? 'audio')
              }
            >
              Baixar gravação
            </a>
            <small>
              Esta cópia de recuperação é temporária e some ao sair da tela. Confira a transcrição
              antes de enviar.
            </small>
          </div>
        ) : null}
        {message.length > 2000 ? (
          <p role="alert">
            A transcrição foi preservada integralmente. Edite o texto para até 2.000 caracteres
            antes de enviar ({message.length}/2.000).
          </p>
        ) : null}
        <form className="asst-composer-box" onSubmit={(event) => void send(event)}>
          <input
            ref={attachment}
            type="file"
            className="sr-only"
            aria-label="Anexar áudio"
            accept="audio/wav,audio/webm,audio/ogg,audio/mp4"
            disabled={!state || busy || recording}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void transcribe(file);
            }}
          />
          <button
            type="button"
            className="secondary assistant-icon-button"
            aria-label="Anexar arquivo de áudio"
            disabled={!state || busy || recording}
            onClick={() => attachment.current?.click()}
          >
            <AssistantIcon name="attach" />
          </button>
          <label className="asst-chat-input">
            <span className="sr-only">Mensagem para a configuradora</span>
            <textarea
              ref={composer}
              rows={1}
              maxLength={2000}
              value={message}
              disabled={busy || recording}
              placeholder={
                recording
                  ? 'Gravando áudio…'
                  : focusedTopic
                    ? `Sobre ${focusedTopic.toLowerCase()}…`
                    : 'Peça uma mudança, do seu jeito…'
              }
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void sendText(message);
                }
              }}
            />
          </label>
          <button
            type="button"
            className={'secondary assistant-icon-button ' + (recording ? 'is-recording' : '')}
            aria-label={recording ? 'Parar gravação' : 'Gravar áudio'}
            disabled={!state || busy}
            onClick={recording ? () => recorder.current?.stop() : () => void record()}
          >
            <AssistantIcon name="mic" />
          </button>
          <button
            type="submit"
            className="asst-composer-send"
            aria-label="Enviar mensagem"
            disabled={
              !state || busy || recording || conflict || !message.trim() || message.length > 2000
            }
          >
            <AssistantIcon name="send" />
          </button>
        </form>
        {recording ? (
          <p className="asst-composer-hint">Gravando. Toque em enviar quando terminar.</p>
        ) : null}
        {state ? (
          <button
            type="button"
            className="assistant-text-button"
            disabled={busy || recording}
            onClick={() => void reset()}
          >
            Reiniciar conversa
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function AssistantConfigurationSummary({
  state,
  companyName,
  draft,
  published,
  unsaved,
}: {
  unsaved: boolean;
  state: ConfiguratorState | null;
  companyName?: string | null;
  draft?: SummaryProfile | null;
  published?: SummaryProfile | null;
}) {
  const summary = buildCompanySummary({
    companyName,
    draft,
    published,
    configurator: state,
  });
  const c = state?.configuration;
  const marked = new Set(state?.site?.fields ?? []);
  const mark = (field: string) =>
    marked.has(field) ? <span className="assistant-site-mark">Vindo do site</span> : null;
  const siteField: Partial<Record<string, string>> = {
    assistant: 'assistantName',
    business: 'businessSummary',
    objective: 'objectiveText',
    customerData: 'requiredCustomerData',
    handoff: 'handoffRules',
    instructions: 'instructionsText',
  };
  return (
    <section className="assistant-configurator-summary" aria-label="Resumo da configuração">
      <h3>
        Resumo · {summary.filled}/{summary.total} informações
      </h3>
      <dl>
        {summary.items.map((item) => (
          <div key={item.key}>
            <dt>{item.label}</dt>
            <dd>
              {item.value ?? 'Pendente'} {mark(siteField[item.key] ?? '')}
            </dd>
          </div>
        ))}
        {summary.details.map((detail) => (
          <div key={detail.key}>
            <dt>{detail.label}</dt>
            <dd>
              {detail.value} {mark(siteField[detail.key] ?? '')}
            </dd>
          </div>
        ))}
      </dl>
      {state?.site?.priceNotes.length ? (
        <div className="assistant-site-prices">
          <h4>Confirme este preço</h4>
          <ul>
            {state.site.priceNotes.map((note) => (
              <li key={note}>
                <span className="assistant-site-mark">Vindo do site</span> {note}
              </li>
            ))}
          </ul>
          <p>
            Preços e prazos do site são só um aviso para você confirmar. A IA continua usando apenas
            o catálogo publicado.
          </p>
        </div>
      ) : null}
      {c?.proposedCatalogEntries.length ? (
        <>
          <h4>Serviços e produtos propostos</h4>
          <ul>
            {c.proposedCatalogEntries.map((item) => (
              <li key={item.name}>
                {item.name}:{' '}
                {item.priceCents === null
                  ? 'Sob orçamento'
                  : (item.priceCents / 100).toLocaleString('pt-BR', {
                      style: 'currency',
                      currency: item.currency,
                    })}{' '}
                {item.chargedBy?.trim() ?? ''}
                {item.durationDays ? ` · ${item.durationDays} dias` : ''}
                {item.scope ? ` · ${item.scope}` : ''}.{' '}
                {unsaved
                  ? 'Salve para testar e revise antes de publicar.'
                  : 'Revise antes de publicar.'}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {summary.missingCount ? (
        <p role="note">
          Pendências para revisão antes de publicar:{' '}
          {summary.missing.map((item) => item.label).join(', ')}.
        </p>
      ) : null}
    </section>
  );
}
