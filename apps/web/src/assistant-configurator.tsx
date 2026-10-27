import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';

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
    unit: 'SESSION' | 'UNIT' | 'UNSPECIFIED';
  }>;
  requiredCustomerData: string;
  handoffRules: string;
  pendingFields: string[];
};
type State = {
  revision: number;
  configuration: ConfiguratorConfiguration;
  messages: Array<{ id: string; role: 'user' | 'assistant'; content: string }>;
  missingFields: string[];
  readiness: string;
  nextQuestion: string | null;
  usage: { inputTokens: number; outputTokens: number; estimatedCostUsd: number };
};
const endpoint = '/api/settings/assistant/configurator';
const labels: Record<string, string> = {
  identity: 'Nome do assistente e empresa',
  business: 'Negócio e público',
  objective: 'Objetivo',
  personality: 'Personalidade e concisão',
  pricing: 'Preços fixos ou orçamento',
  customerData: 'Dados para atender',
  handoff: 'Encaminhamento humano e limites',
};
const tones = {
  FRIENDLY_CLOSE: 'Simpático e próximo',
  PROFESSIONAL_DIRECT: 'Profissional e objetivo',
  CASUAL_WELCOMING: 'Descontraído e acolhedor',
};

export function AssistantConfigurator(props: {
  canSave: boolean;
  saveNotice: string;
  onConfiguration: (c: ConfiguratorConfiguration, missing: string[]) => void;
  onOpenAdvanced: () => void;
  onTest: () => void;
  onSession: (revision: number, gaps: string[]) => void;
}) {
  const [state, setState] = useState<State | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const generation = useRef(getSessionGeneration());
  const controller = useRef<AbortController | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const startingRecording = useRef(false);
  const active = useCallback(
    () =>
      Boolean(controller.current && !controller.current.signal.aborted) &&
      generation.current === getSessionGeneration(),
    [],
  );

  const refresh = useCallback(async () => {
    try {
      const response = await apiFetch(endpoint, { signal: controller.current!.signal });
      if (!active()) return;
      if (!response.ok) throw new Error('load');
      const result = (await response.json()) as State;
      if (!active()) return;
      setState(result);
      props.onSession(result.revision, result.missingFields);
      setConflict(false);
      setError('');
    } catch {
      if (active())
        setError(
          'Não foi possível carregar a conversa. Tente novamente ou use as configurações avançadas.',
        );
    }
  }, [active, props.onSession]);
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

  function apply(result: State) {
    props.onConfiguration(result.configuration, result.missingFields);
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!state || busy || recording || conflict || !message.trim() || !active()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(endpoint + '/messages', {
        method: 'POST',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedRevision: state.revision, message: message.trim() }),
      });
      if (!active()) return;
      if (response.status === 409) setConflict(true);
      if (!response.ok) {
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
      const result = (await response.json()) as State;
      if (!active()) return;
      setState(result);
      props.onSession(result.revision, result.missingFields);
      apply(result);
      setMessage('');
      setNotice('Proposta atualizada. Revise antes de salvar ou publicar.');
    } catch {
      if (active()) setError('Falha de conexão. Sua mensagem foi preservada.');
    } finally {
      if (active()) setBusy(false);
    }
  }

  async function transcribe(blob: Blob, durationSeconds = 120) {
    if (!active()) return;
    const mimeType = blob.type.split(';')[0]!;
    if (
      !['audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/mp4'].includes(mimeType) ||
      !blob.size ||
      blob.size > 4 * 1024 * 1024
    ) {
      setError('Use WAV, WebM, Ogg/Opus ou MP4 de até 4 MB e 2 minutos.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('Transcrevendo áudio…');
    try {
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
          mimeType,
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
      setMessage((old) => [old, result.text].filter(Boolean).join('\n').slice(0, 2000));
      setNotice('Transcrição concluída. Confira e edite o texto antes de enviar.');
    } catch {
      if (active()) setError('Falha na transcrição. Seu texto foi preservado.');
    } finally {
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
        void transcribe(new Blob(chunks, { type: r.mimeType }), (Date.now() - start) / 1000);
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
    if (
      !state ||
      busy ||
      recording ||
      !window.confirm('Apagar esta conversa e começar novamente? O rascunho salvo será preservado.')
    )
      return;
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
      const result = (await response.json()) as State;
      if (active()) {
        setState(result);
        props.onSession(result.revision, result.missingFields);
        setMessage('');
        setError('');
      }
    } catch {
      if (active()) setError('Não foi possível reiniciar a conversa.');
    } finally {
      if (active()) setBusy(false);
    }
  }
  const c = state?.configuration;
  return (
    <section
      className="assistant-configurator"
      aria-label="Configuradora do assistente"
      aria-busy={busy}
    >
      <h3>Vamos preparar seu atendimento</h3>
      <p>Converse por texto ou áudio. Nada muda no atendimento sem sua revisão e publicação.</p>
      <div
        className="assistant-configurator-messages"
        role="log"
        aria-label="Histórico da configuradora"
        aria-live="polite"
      >
        {state?.messages.map((m) => (
          <div
            className={'assistant-configurator-message ' + (m.role === 'user' ? 'is-user' : '')}
            key={m.id}
          >
            <strong>{m.role === 'user' ? 'Você' : 'Configuradora'}</strong>
            <p>{m.content}</p>
          </div>
        ))}
        {!state && !error ? <p>Carregando a conversa…</p> : null}
      </div>
      <form onSubmit={(event) => void send(event)}>
        <label>
          Mensagem para a configuradora
          <textarea
            rows={3}
            maxLength={2000}
            value={message}
            disabled={busy}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        <div className="assistant-configurator-actions">
          <button
            type="submit"
            disabled={!state || busy || recording || conflict || !message.trim()}
          >
            Enviar mensagem
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!state || busy}
            onClick={recording ? () => recorder.current?.stop() : () => void record()}
          >
            {recording ? 'Parar gravação' : 'Gravar áudio'}
          </button>
          <label>
            Anexar áudio
            <input
              type="file"
              aria-label="Anexar áudio"
              accept="audio/wav,audio/webm,audio/ogg,audio/mp4"
              disabled={!state || busy || recording}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void transcribe(file);
              }}
            />
          </label>
        </div>
        <small>Até 4 MB e 2 minutos. A transcrição fica editável antes do envio.</small>
      </form>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {conflict || (!state && error) ? (
        <button type="button" className="secondary" onClick={() => void refresh()} disabled={busy}>
          Atualizar conversa mantendo minha mensagem
        </button>
      ) : null}
      {state && c ? (
        <section className="assistant-configurator-summary" aria-label="Resumo da configuração">
          <h4>Resumo · {7 - state.missingFields.length}/7 informações</h4>
          <p>
            <strong>Assistente:</strong> {c.assistantName || 'Pendente'} · <strong>Empresa:</strong>{' '}
            {c.companyName}
          </p>
          <p>
            <strong>Negócio:</strong> {c.businessSummary || 'Pendente'}
          </p>
          <p>
            <strong>Objetivo:</strong> {c.objectiveText || 'Pendente'}
          </p>
          <p>
            <strong>Personalidade:</strong> {tones[c.personality]}
          </p>
          <p>
            <strong>Orientações:</strong> {c.instructionsText || 'Pendente'}
          </p>
          <p>
            <strong>Preços:</strong>{' '}
            {c.pricingPolicy === 'QUOTE_REQUIRED'
              ? 'Dependem de orçamento'
              : c.pricingPolicy === 'FIXED'
                ? 'Propostas de preço fixo, ainda não aprovadas'
                : 'Pendente'}
          </p>
          {c.proposedCatalogEntries.length ? (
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
                  {item.unit === 'UNSPECIFIED'
                    ? ''
                    : 'por ' + (item.unit === 'SESSION' ? 'sessão' : 'unidade')}
                  . Confirme no catálogo abaixo.
                </li>
              ))}
            </ul>
          ) : null}
          <p>
            <strong>Dados para atender:</strong> {c.requiredCustomerData || 'Pendente'}
          </p>
          <p>
            <strong>Handoff e limites:</strong> {c.handoffRules || 'Pendente'}
          </p>
          {state.missingFields.length ? (
            <p role="note">
              Pendências para revisão antes de publicar:{' '}
              {state.missingFields.map((k) => labels[k] ?? k).join(', ')}.
            </p>
          ) : (
            <p>Pronto para revisão humana.</p>
          )}
          <div className="assistant-configurator-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                document
                  .querySelector<HTMLTextAreaElement>(
                    '[aria-label="Configuradora do assistente"] textarea',
                  )
                  ?.focus();
              }}
            >
              Corrigir
            </button>
            <button type="button" className="secondary" onClick={() => apply(state)}>
              Usar proposta no rascunho
            </button>
            <button type="submit" form="assistant-draft-form" disabled={!props.canSave || busy}>
              Salvar rascunho
            </button>
            <button type="button" className="secondary" onClick={props.onTest}>
              Testar atendimento
            </button>
            <button type="button" className="secondary" onClick={props.onOpenAdvanced}>
              Revisar e publicar
            </button>
          </div>
          {props.saveNotice ? <p role="status">{props.saveNotice}</p> : null}
          <small>
            Uso de texto: {state.usage.inputTokens} tokens de entrada, {state.usage.outputTokens} de
            saída. Estimativa: US$ {state.usage.estimatedCostUsd.toFixed(6)}. Transcrição e testes
            com IA são cobrados separadamente; o valor faturado depende do provedor.
          </small>
        </section>
      ) : null}
      {state ? (
        <button
          type="button"
          className="secondary"
          disabled={busy || recording}
          onClick={() => void reset()}
        >
          Reiniciar conversa
        </button>
      ) : null}
    </section>
  );
}
