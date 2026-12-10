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

export function AssistantSimulator(props: {
  revision: number;
  assistantName: string;
  companyName?: string;
  personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
  objectiveText: string;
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

  return (
    <section className="assistant-simulator" aria-label="Prévia ao vivo">
      <div className="assistant-simulator-header">
        <div>
          <h3>Teste com IA</h3>
          <p>Simulação isolada · não envia mensagens a clientes</p>
        </div>
        <span className="assistant-preview-live">
          <i aria-hidden="true" />
          {pending
            ? 'IA respondendo'
            : props.canUseAi
              ? 'IA · rascunho salvo'
              : 'IA · aguardando rascunho'}
        </span>
      </div>
      <p className="assistant-simulator-caption">Cada envio consulta a IA e consome créditos.</p>
      {props.publicationStatus ? (
        <p className="assistant-simulator-caption">{props.publicationStatus}</p>
      ) : null}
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
      <div className="assistant-phone" aria-label="Conversa de teste com IA">
        <div className="assistant-phone-contact" key={props.assistantName + props.personality}>
          <span className="assistant-phone-back" aria-hidden="true">
            ‹
          </span>
          <span className="assistant-phone-avatar" aria-hidden="true">
            {props.assistantName.charAt(0).toUpperCase() || 'A'}
          </span>
          <div className="assistant-phone-identity">
            <strong>{props.assistantName}</strong>
            <small>
              {props.companyName ? props.companyName + ' · ' : ''}
              {props.canUseAi ? 'Rascunho salvo' : 'Alterações ainda não salvas'}
            </small>
          </div>
        </div>
        <div
          ref={log}
          className="assistant-simulator-log"
          role="log"
          aria-label="Conversa de teste"
          aria-live="polite"
        >
          <span className="assistant-phone-date">Hoje</span>
          <p className="assistant-phone-note">
            Simulação da conversa com {props.assistantName}. Nada aqui chega aos seus clientes.
          </p>
          {messages.length === 0 ? (
            <p className="assistant-phone-empty">
              Envie uma mensagem para conversar com a IA usando o rascunho salvo.
            </p>
          ) : (
            messages.map((message, index) => (
              <div
                key={index}
                className={
                  'assistant-simulator-message ' +
                  message.role +
                  (index === 0 || messages[index - 1]!.role !== message.role ? ' is-tail' : '')
                }
                data-dir={message.role === 'user' ? 'out' : 'in'}
              >
                <p>{message.content}</p>
                {message.at ? <time>{message.at}</time> : null}
              </div>
            ))
          )}
          {notices.map((notice, index) => (
            <p key={index} className={'assistant-simulator-notice ' + notice.kind.toLowerCase()}>
              {notice.text}
            </p>
          ))}
          {pending ? (
            <p className="assistant-phone-pending" role="status">
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              digitando…
            </p>
          ) : null}
        </div>
        <form onSubmit={send} aria-label="Mensagem de teste">
          <label htmlFor="assistant-simulator-input" className="assistant-simulator-input-label">
            Mensagem de teste
          </label>
          <div className="assistant-phone-compose">
            <textarea
              id="assistant-simulator-input"
              rows={1}
              maxLength={1000}
              value={text}
              disabled={pending || !props.simulationAvailable || invalidated || limit}
              placeholder="Converse com seu assistente…"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <button
              type="submit"
              disabled={!canSend}
              aria-label={pending ? 'Consultando IA…' : 'Enviar teste'}
            >
              <AssistantIcon name="send" />
            </button>
          </div>
        </form>
      </div>
      <div className="assistant-simulator-actions">
        <button
          type="button"
          className="secondary"
          disabled={pending || (!messages.length && !text.trim())}
          onClick={resetConversation}
        >
          Nova conversa
        </button>
        {remaining !== null ? (
          <small role="status">{remaining} testes restantes nesta hora para sua empresa.</small>
        ) : null}
      </div>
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
