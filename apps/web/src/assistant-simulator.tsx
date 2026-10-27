import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { guidedAssistantReply, type PreviewPersonality } from './assistant-preview.js';
import { AssistantIcon } from './assistant-panel.js';

type Message = { role: 'user' | 'assistant'; content: string };
type Simulation = { replyParts: string[]; revision: number; remaining: number };
type Mode = 'guided' | 'ai';

export function AssistantSimulator(props: {
  revision: number;
  assistantName: string;
  companyName?: string;
  personality: PreviewPersonality;
  objectiveText: string;
  canUseAi: boolean;
}) {
  const [mode, setMode] = useState<Mode>('guided');
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [invalidated, setInvalidated] = useState(false);
  useEffect(() => setInvalidated(false), [props.revision]);
  const [remaining, setRemaining] = useState<number | null>(null);
  const session = useRef(getSessionGeneration());
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const inFlight = useRef(false);

  useEffect(
    () => () => {
      sequence.current += 1;
      controller.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (mode === 'ai' && !props.canUseAi) {
      sequence.current += 1;
      controller.current?.abort();
      controller.current = null;
      inFlight.current = false;
      setPending(false);
      setMessages([]);
      setMode('guided');
      setError('O rascunho mudou. Salve as alterações para testar novamente com IA.');
    }
  }, [mode, props.canUseAi]);

  const limit = messages.length >= 19;
  const previewMessages =
    mode === 'guided'
      ? messages.map((message, index) =>
          message.role === 'assistant' && messages[index - 1]?.role === 'user'
            ? {
                ...message,
                content: guidedAssistantReply(
                  messages[index - 1]!.content,
                  props.personality,
                  props.objectiveText,
                ),
              }
            : message,
        )
      : messages;
  const canSend =
    !pending &&
    (mode === 'guided' || !invalidated) &&
    !limit &&
    text.trim().length > 0 &&
    text.length <= 1000;

  function resetConversation() {
    sequence.current += 1;
    controller.current?.abort();
    controller.current = null;
    inFlight.current = false;
    setPending(false);
    setMessages([]);
    setText('');
    setError('');
  }

  function selectMode(next: Mode) {
    if (pending || (next === 'ai' && (!props.canUseAi || invalidated)) || mode === next) return;
    resetConversation();
    setMode(next);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || inFlight.current || session.current !== getSessionGeneration()) return;
    const content = text.trim();
    const previous = messages;
    const next: Message[] = [...previous, { role: 'user', content }];

    if (mode === 'guided') {
      const reply = guidedAssistantReply(content, props.personality, props.objectiveText);
      setMessages([...next, { role: 'assistant', content: reply }]);
      setText('');
      setError('');
      return;
    }
    if (!props.canUseAi || props.revision < 1) return;
    const abort = new AbortController();
    const id = ++sequence.current;
    controller.current = abort;
    inFlight.current = true;
    setPending(true);
    setError('');
    setText('');
    setMessages(next);
    const current = () =>
      !abort.signal.aborted &&
      id === sequence.current &&
      session.current === getSessionGeneration();
    try {
      const response = await apiFetch('/api/settings/assistant/simulations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision: props.revision, messages: next }),
        signal: abort.signal,
      });
      if (!current()) return;
      if (!response.ok) {
        if ([403, 404, 409].includes(response.status)) setInvalidated(true);
        if (response.status === 409)
          throw new Error('Rascunho alterado. Recarregue as configurações antes de testar.');
        if (response.status === 403 || response.status === 404)
          throw new Error('Simulador indisponível para esta sessão.');
        if (response.status === 429)
          throw new Error('Já existe um teste em andamento ou o limite por hora foi atingido.');
        throw new Error('Não foi possível simular agora. Nenhuma mensagem foi enviada a clientes.');
      }
      const result = (await response.json()) as Simulation;
      if (!current()) return;
      if (
        result.revision !== props.revision ||
        !Array.isArray(result.replyParts) ||
        !result.replyParts.length ||
        !result.replyParts.every((part) => typeof part === 'string' && part.trim())
      ) {
        throw new Error('Resposta inválida do simulador.');
      }
      setMessages([...next, { role: 'assistant', content: result.replyParts.join('\n\n') }]);
      setRemaining(result.remaining);
    } catch (cause) {
      if (!current()) return;
      setMessages(previous);
      setText(content);
      setError(cause instanceof Error ? cause.message : 'Erro no teste.');
    } finally {
      if (current()) {
        controller.current = null;
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  return (
    <section className="assistant-simulator" aria-labelledby="assistant-simulator-title">
      <div className="assistant-simulator-header">
        <div>
          <h3 id="assistant-simulator-title">Prévia ao vivo</h3>
          <p>Simulação • não envia mensagens reais</p>
        </div>
        <span className="assistant-preview-live">
          <i aria-hidden="true" />
          {mode === 'guided' ? 'Atualiza enquanto você configura' : 'Teste com IA · cobrado'}
        </span>
      </div>
      <details className="assistant-preview-options">
        <summary>Opções de teste</summary>
        <div className="assistant-simulator-modes" role="group" aria-label="Modo do simulador">
          <button
            type="button"
            className={mode === 'guided' ? 'selected' : 'secondary'}
            aria-pressed={mode === 'guided'}
            disabled={pending}
            onClick={() => selectMode('guided')}
          >
            Prévia gratuita
          </button>
          <button
            type="button"
            className={mode === 'ai' ? 'selected' : 'secondary'}
            aria-pressed={mode === 'ai'}
            disabled={pending || !props.canUseAi || invalidated}
            onClick={() => selectMode('ai')}
          >
            Teste com IA
          </button>
        </div>
        <p className="assistant-simulator-caption">
          {mode === 'guided'
            ? 'Prévia ilustrativa de um roteiro básico, sem IA e sem consumo de créditos. Não interpreta instruções livres.'
            : 'Respostas reais do modelo usando apenas o rascunho salvo. Cada envio consome uma simulação e créditos de IA.'}
        </p>
        {!props.canUseAi ? (
          <p className="assistant-simulator-caption">
            Para habilitar o teste com IA, salve o rascunho e confirme que o simulador está
            disponível.
          </p>
        ) : null}
      </details>
      <div className="assistant-phone" aria-label="Prévia de conversa em celular">
        <div className="assistant-phone-status" aria-hidden="true">
          <span>9:41</span>
          <span>●●●</span>
        </div>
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
              {props.companyName
                ? props.companyName + ' · Rascunho'
                : 'Atendimento de demonstração'}
            </small>
          </div>
        </div>
        <div
          className="assistant-simulator-log"
          role="log"
          aria-label="Conversa de teste"
          aria-live="polite"
        >
          <span className="assistant-phone-date">Hoje</span>
          {messages.length === 0 ? (
            <>
              <p className="assistant-preview-example">Exemplo ilustrativo</p>
              <div className="assistant-simulator-message user">
                <p>Oi! Gostaria de saber mais</p>
              </div>
              <div className="assistant-simulator-message assistant">
                <p>{guidedAssistantReply('Oi!', props.personality, props.objectiveText)}</p>
              </div>
              <span className="sr-only">Envie uma mensagem como se fosse o cliente.</span>
            </>
          ) : (
            previewMessages.map((message, index) => (
              <div key={index} className={'assistant-simulator-message ' + message.role}>
                <strong>
                  {message.role === 'user' ? 'Cliente fictício' : props.assistantName}
                </strong>
                <p>{message.content}</p>
              </div>
            ))
          )}
          {pending ? (
            <p className="assistant-phone-pending" role="status">
              Digitando resposta de teste…
            </p>
          ) : null}
        </div>
        <form onSubmit={send} aria-label="Mensagem de teste">
          <label htmlFor="assistant-simulator-input" className="assistant-simulator-input-label">
            Mensagem do cliente fictício
          </label>
          <div className="assistant-phone-compose">
            <textarea
              id="assistant-simulator-input"
              rows={1}
              maxLength={1000}
              value={text}
              disabled={pending || (mode === 'ai' && invalidated) || limit}
              placeholder="Teste uma mensagem…"
              onChange={(event) => setText(event.target.value)}
            />
            <button
              type="submit"
              disabled={!canSend}
              aria-label={pending ? 'Simulando…' : 'Enviar teste'}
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
          disabled={pending || messages.length === 0}
          onClick={resetConversation}
        >
          Nova conversa
        </button>
        {mode === 'ai' && remaining !== null ? (
          <small role="status">{remaining} testes restantes nesta hora para sua empresa.</small>
        ) : null}
        {mode === 'guided' ? <small>0 créditos consumidos nesta prévia.</small> : null}
      </div>
      {error ? (
        <p role="alert" className="error settings-feedback">
          {error}
        </p>
      ) : null}
      {invalidated ? (
        <p role="status">
          Atualize o rascunho para testar com IA novamente. A prévia gratuita continua disponível.
        </p>
      ) : null}
      {limit ? <p role="status">Inicie uma nova conversa para continuar testando.</p> : null}
    </section>
  );
}
