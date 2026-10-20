import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';

type Message = { role: 'user' | 'assistant'; content: string };
type Simulation = { replyParts: string[]; revision: number; remaining: number };

export function AssistantSimulator(props: { revision: number; assistantName: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [invalidated, setInvalidated] = useState(false);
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

  const limit = messages.length >= 19;
  const canSend =
    !pending && !invalidated && !limit && text.trim().length > 0 && text.length <= 1000;
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || inFlight.current || session.current !== getSessionGeneration()) return;
    const content = text.trim();
    const previous = messages;
    const next: Message[] = [...previous, { role: 'user', content }];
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
          <h3 id="assistant-simulator-title">Simular atendimento</h3>
          <p>Teste o rascunho com {props.assistantName}. Nenhuma mensagem vai para o WhatsApp.</p>
        </div>
        <button
          type="button"
          className="secondary"
          disabled={pending || messages.length === 0}
          onClick={() => {
            setMessages([]);
            setText('');
            setError('');
          }}
        >
          Nova conversa
        </button>
      </div>
      {remaining !== null ? (
        <p role="status">{remaining} testes restantes nesta hora para sua empresa.</p>
      ) : null}
      <div
        className="assistant-simulator-log"
        role="log"
        aria-label="Conversa de teste"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <p>Escreva como cliente para ver como o assistente responderia.</p>
        ) : (
          messages.map((message, index) => (
            <div key={index} className={'assistant-simulator-message ' + message.role}>
              <strong>{message.role === 'user' ? 'Cliente fictício' : props.assistantName}</strong>
              <p>{message.content}</p>
            </div>
          ))
        )}
        {pending ? <p role="status">Gerando resposta de teste…</p> : null}
      </div>
      {error ? (
        <p role="alert" className="error settings-feedback">
          {error}
        </p>
      ) : null}
      {invalidated ? <p role="status">Recarregue a configuração para continuar.</p> : null}
      {limit ? <p role="status">Inicie uma nova conversa para continuar testando.</p> : null}
      <form onSubmit={send} aria-label="Mensagem de teste">
        <label htmlFor="assistant-simulator-input">Mensagem do cliente fictício</label>
        <textarea
          id="assistant-simulator-input"
          rows={2}
          maxLength={1000}
          value={text}
          disabled={pending || invalidated || limit}
          placeholder="Olá! Quero pedir um orçamento."
          onChange={(event) => setText(event.target.value)}
        />
        <div className="assistant-simulator-actions">
          <small>{text.length}/1000 caracteres</small>
          <button type="submit" disabled={!canSend}>
            {pending ? 'Simulando…' : 'Enviar teste'}
          </button>
        </div>
      </form>
    </section>
  );
}
