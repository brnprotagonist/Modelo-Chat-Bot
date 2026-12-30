import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { AssistantIcon } from './assistant-panel.js';
import './assistant-simulator.css';
import './assistant-simulator-notice.css';

type Message = { role: 'user' | 'assistant'; content: string; at?: string };
type SimulationNotice = { kind: 'HANDOFF' | 'PAYMENT'; text: string };
type Simulation = {
  replyParts: string[];
  notices?: SimulationNotice[] | null;
  revision: number;
  remaining: number;
};

const waIcon = (name: 'back' | 'video' | 'phone' | 'more' | 'smile' | 'clip' | 'lock' | 'bell') => {
  const paths: Record<string, string> = {
    back: 'M15 5 8 12l7 7',
    video: 'M4 7h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Zm11 4 5-3v8l-5-3',
    phone:
      'M5 4h3l1.5 4-2 1.5a11 11 0 0 0 5 5L14 12.5 18 14v3a2 2 0 0 1-2 2A13 13 0 0 1 3 6a2 2 0 0 1 2-2Z',
    more: 'M12 6h0M12 12h0M12 18h0',
    smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8.5 9.5h0M15.5 9.5h0M8.5 14a4 4 0 0 0 7 0',
    clip: 'm9 13 5-5a3 3 0 0 1 4 4l-7 7a5 5 0 0 1-7-7l7-7',
    lock: 'M6 11h12v9H6v-9Zm3 0V7a3 3 0 0 1 6 0v4',
    bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2Zm4 4h4',
  };
  return (
    <svg
      className="asst-wa-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
};

export function AssistantSimulator(props: {
  revision: number;
  assistantName: string;
  companyName?: string;
  personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
  objectiveText: string;
  suggestions?: string[];
  testedCount?: number;
  canUseAi: boolean;
  simulationAvailable: boolean;
  canSaveDraft: boolean;
  savingDraft: boolean;
  saveError: string;
  publicationStatus?: string;
  onSaveDraft: () => void;
  onTested?: (revision: number) => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [notices, setNotices] = useState<SimulationNotice[]>([]);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [invalidated, setInvalidated] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const session = useRef(getSessionGeneration());
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const inFlight = useRef(false);
  const conversationRevision = useRef(props.revision);
  const pendingText = useRef<string | null>(null);
  const pendingHistory = useRef<Message[] | null>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(
    () => () => {
      sequence.current += 1;
      controller.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const changedRevision = conversationRevision.current !== props.revision;
    conversationRevision.current = props.revision;
    if (changedRevision || (!props.canUseAi && inFlight.current)) {
      sequence.current += 1;
      controller.current?.abort();
      controller.current = null;
      inFlight.current = false;
      setPending(false);
      if (pendingText.current !== null) setText(pendingText.current);
      if (pendingHistory.current !== null) setMessages(pendingHistory.current);
      pendingText.current = null;
      pendingHistory.current = null;
      if (changedRevision) {
        setMessages([]);
        setNotices([]);
        setInvalidated(false);
        setError('');
      } else {
        setError(
          'O rascunho mudou. Salve as alterações antes de enviar novamente. Sua mensagem foi preservada.',
        );
      }
    }
  }, [props.canUseAi, props.revision]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages.length, pending]);

  const limit = messages.length >= 19;
  const canSend =
    props.simulationAvailable &&
    props.canUseAi &&
    props.revision > 0 &&
    !pending &&
    !invalidated &&
    !limit &&
    text.trim().length > 0 &&
    text.length <= 1000;

  function resetConversation() {
    sequence.current += 1;
    controller.current?.abort();
    controller.current = null;
    inFlight.current = false;
    pendingText.current = null;
    pendingHistory.current = null;
    setPending(false);
    setMessages([]);
    setNotices([]);
    setText('');
    if (!invalidated) setError('');
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || inFlight.current || session.current !== getSessionGeneration()) return;
    const content = text.trim();
    const previous = messages;
    const now = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const next: Message[] = [...previous, { role: 'user', content, at: now }];
    const requestRevision = props.revision;
    const abort = new AbortController();
    const id = ++sequence.current;
    controller.current = abort;
    inFlight.current = true;
    pendingText.current = content;
    pendingHistory.current = previous;
    setPending(true);
    setError('');
    setText('');
    setMessages(next);
    setNotices([]);
    const current = () =>
      !abort.signal.aborted &&
      id === sequence.current &&
      session.current === getSessionGeneration();
    try {
      const response = await apiFetch('/api/settings/assistant/simulations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          revision: requestRevision,
          messages: next.map(({ role, content }) => ({ role, content })),
        }),
        signal: abort.signal,
      });
      if (!current()) return;
      if (!response.ok) {
        if ([403, 404, 409].includes(response.status)) setInvalidated(true);
        if (response.status === 409)
          throw new Error('Rascunho alterado. Recarregue o painel antes de testar novamente.');
        if (response.status === 403 || response.status === 404)
          throw new Error('Teste com IA indisponível para esta sessão. Recarregue o painel.');
        if (response.status === 429) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          if (!current()) return;
          throw new Error(
            body?.error === 'ai_usage_limit'
              ? 'O limite mensal de consultas de IA foi atingido. O proprietário pode revisar em Perfil da empresa → Meu Assistente → Consumo de IA.'
              : 'Já existe um teste em andamento ou o limite por hora foi atingido.',
          );
        }
        throw new Error(
          'Não foi possível testar agora. Sua mensagem foi preservada; reenvie quando quiser tentar novamente.',
        );
      }
      const result = (await response.json()) as Simulation;
      if (!current()) return;
      if (
        result.revision !== requestRevision ||
        !Array.isArray(result.replyParts) ||
        !result.replyParts.length ||
        !result.replyParts.every((part) => typeof part === 'string' && part.trim())
      ) {
        throw new Error('Resposta inválida do simulador. Sua mensagem foi preservada.');
      }
      setMessages([
        ...next,
        {
          role: 'assistant',
          content: result.replyParts.join('\n\n'),
          at: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      setNotices(
        (Array.isArray(result.notices) ? result.notices : []).filter((notice) =>
          Boolean(notice?.text?.trim()),
        ),
      );
      setRemaining(result.remaining);
      props.onTested?.(requestRevision);
    } catch (cause) {
      if (!current()) return;
      setMessages(previous);
      setText(content);
      setError(cause instanceof Error ? cause.message : 'Erro no teste.');
    } finally {
      if (current()) {
        controller.current = null;
        inFlight.current = false;
        pendingText.current = null;
        pendingHistory.current = null;
        setPending(false);
      }
    }
  }

  const tested = Math.min(props.testedCount ?? 0, 3);
  return (
    <section className="assistant-simulator" aria-label="Prévia ao vivo">
      <h3 className="sr-only">Teste com IA</h3>
      <div className="asst-sim-tested">
        <i aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <b key={index} data-on={tested > index ? '' : undefined} />
          ))}
        </i>
        {tested >= 3 ? 'Testou 3 perguntas' : `Teste 3 perguntas · ${tested} de 3`}
        <span className="asst-sim-live" data-live={props.canUseAi ? 'on' : 'off'}>
          <i aria-hidden="true" />
          {pending
            ? 'IA respondendo'
            : props.canUseAi
              ? 'IA · rascunho salvo'
              : 'IA · aguardando rascunho'}
        </span>
      </div>
      {!props.simulationAvailable ? (
        <p role="status">O teste com IA não está disponível para esta sessão.</p>
      ) : !props.canUseAi && (props.savingDraft || props.saveError) ? (
        <div className="settings-feedback">
          {props.savingDraft ? <small>Salvando…</small> : null}
          {props.saveError ? (
            <p role="alert" className="error">
              {props.saveError}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="asst-wa" role="group" aria-label="Teste da assistente, como no WhatsApp">
        <div className="asst-wa-head">
          <span className="asst-wa-back" aria-hidden="true">
            {waIcon('back')}
          </span>
          <span className="asst-wa-avatar" aria-hidden="true">
            {props.assistantName.charAt(0).toUpperCase() || 'A'}
          </span>
          <div className="asst-wa-id">
            <strong>
              {props.assistantName}
              {props.companyName ? ` · ${props.companyName}` : ''}
            </strong>
            <span>{pending ? 'digitando…' : 'online'}</span>
          </div>
          <span className="asst-wa-icons" aria-hidden="true">
            {waIcon('video')}
            {waIcon('phone')}
            {waIcon('more')}
          </span>
        </div>
        <div
          ref={log}
          className="asst-wa-body"
          role="log"
          aria-label="Conversa de teste"
          aria-live="polite"
        >
          <span className="asst-wa-day">Hoje</span>
          <span className="asst-wa-note">
            {waIcon('lock')} Conversa de teste com {props.assistantName}. Nada aqui chega aos seus
            clientes.
          </span>
          {messages.map((message, index) => {
            const dir = message.role === 'user' ? 'out' : 'in';
            const tail = index === 0 || messages[index - 1]!.role !== message.role;
            return (
              <div
                key={index}
                className="asst-wa-msg"
                data-dir={dir}
                data-tail={tail ? '' : undefined}
              >
                <span className="asst-wa-text">{message.content}</span>
                <span className="asst-wa-meta">
                  {message.at}
                  {dir === 'out' ? (
                    <svg
                      className="asst-wa-ticks"
                      viewBox="0 0 18 11"
                      role="img"
                      aria-label="Entregue"
                    >
                      <path d="M1 6.2 4 9.2 11 1.6" />
                      <path d="M7.4 8.6 8 9.2 15 1.6" />
                    </svg>
                  ) : null}
                </span>
              </div>
            );
          })}
          {notices.map((notice, index) => (
            <span key={index} className="asst-wa-system" data-kind={notice.kind.toLowerCase()}>
              {waIcon('bell')}
              {notice.text}
            </span>
          ))}
          {pending ? (
            <div
              className="asst-wa-msg asst-wa-typing"
              data-dir="in"
              data-tail=""
              aria-label="Assistente está digitando"
            >
              <i />
              <i />
              <i />
            </div>
          ) : null}
        </div>
        {props.suggestions?.length ? (
          <div className="asst-wa-suggest" role="group" aria-label="Perguntas prontas">
            {props.suggestions.map((question) => (
              <button
                key={question}
                type="button"
                disabled={pending || !props.simulationAvailable || invalidated || limit}
                onClick={() => setText(question)}
              >
                {question}
              </button>
            ))}
          </div>
        ) : null}
        <form className="asst-wa-foot" onSubmit={send} aria-label="Mensagem de teste">
          <div className="asst-wa-input">
            <span className="asst-wa-emoji" aria-hidden="true">
              {waIcon('smile')}
            </span>
            <label className="sr-only" htmlFor="assistant-simulator-input">
              Mensagem de teste
            </label>
            <input
              id="assistant-simulator-input"
              maxLength={1000}
              value={text}
              disabled={pending || !props.simulationAvailable || invalidated || limit}
              placeholder="Mensagem"
              autoComplete="off"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <span className="asst-wa-clip" aria-hidden="true">
              {waIcon('clip')}
            </span>
          </div>
          <button
            type="submit"
            className="asst-wa-send"
            disabled={!canSend}
            aria-label={pending ? 'Consultando IA…' : 'Enviar teste'}
          >
            {/* Como no WhatsApp: microfone com o campo vazio, enviar quando há texto. */}
            <AssistantIcon name={pending || text.trim() ? 'send' : 'mic'} />
          </button>
        </form>
      </div>
      <div className="asst-sim-foot">
        <span className="asst-sim-note">{waIcon('lock')} Não envia mensagens a clientes</span>
        <button
          type="button"
          className="secondary"
          disabled={pending || (!messages.length && !text.trim())}
          onClick={resetConversation}
        >
          Nova conversa
        </button>
      </div>
      {props.publicationStatus ? (
        <p className="asst-sim-caption">{props.publicationStatus}</p>
      ) : null}
      {remaining !== null ? (
        <small role="status" className="asst-sim-caption">
          {remaining} testes restantes nesta hora para sua empresa.
        </small>
      ) : null}
      {error ? (
        <p role="alert" className="error settings-feedback">
          {error}
        </p>
      ) : null}
      {invalidated ? (
        <p role="status">
          Recarregue o painel para revisar a configuração atual antes de testar novamente.
        </p>
      ) : null}
      {limit ? <p role="status">Inicie uma nova conversa para continuar testando.</p> : null}
    </section>
  );
}
