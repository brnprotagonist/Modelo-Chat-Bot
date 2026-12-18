import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  AgendaSettingsError,
  apiFetch,
  getSessionGeneration,
  loadAgendaSettings,
  saveAgendaServiceSetting,
} from './api.js';
import type { Item } from './assistant-catalog.js';
import { validateServiceFields, type ServiceFieldErrors } from './assistant-service-fields.js';
import {
  clientesPorHorarioHelp,
  clientesPorHorarioLabel,
  conectarGoogleAgendaLine,
} from './integrations-agenda-model.js';
import { Button, PopupSection } from './ui/index.js';
import './assistant-service-panel.css';

const interpretEndpoint = '/api/settings/assistant/catalog/interpret';
type ReadService = {
  name: string;
  type: Item['kind'];
  priceCents: number | null;
  chargedBy: string;
  source: 'ai' | 'fallback';
};
const servicePrice = (cents: number | null) =>
  cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');

/**
 * "Adicionar serviço" por frase livre: a IA lê, preenche os campos com uma
 * animação curta e o dono revisa antes de salvar. Nada é gravado por aqui.
 */
export function AssistantServicePanel({
  text,
  onTextChange,
  existingNames,
  onSave,
  submitRef,
  initial,
  agendaConnected,
  initialAgendaService,
}: {
  text: string;
  /** Serviço que o dono está editando; sem ele, o pop-up começa vazio. */
  initial?: Item;
  onTextChange: (value: string) => void;
  existingNames: string[];
  onSave: (entry: Item) => void;
  /** O rodapé fixo fica fora do formulário; ele chama esta ação. */
  submitRef?: { current: () => void };
  /** Sem esta prop, o painel lê a conexão ao abrir; ela existe para teste de tela. */
  agendaConnected?: boolean;
  initialAgendaService?: { durationMinutes: number; capacity: number } | null;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [kind, setKind] = useState<Item['kind']>(initial?.kind ?? 'SERVICE');
  const [price, setPrice] = useState(servicePrice(initial?.priceCents ?? null));
  const [chargedBy, setChargedBy] = useState(initial?.chargedBy ?? '');
  const [scope, setScope] = useState(initial?.scope ?? '');
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<ServiceFieldErrors>({});
  const [agendaState, setAgendaState] = useState<'loading' | 'connected' | 'disconnected'>(
    agendaConnected === undefined ? 'loading' : agendaConnected ? 'connected' : 'disconnected',
  );
  const [scheduled, setScheduled] = useState(initialAgendaService != null);
  const [durationMinutes, setDurationMinutes] = useState(
    initialAgendaService ? String(initialAgendaService.durationMinutes) : '30',
  );
  const [capacity, setCapacity] = useState(
    initialAgendaService ? String(initialAgendaService.capacity) : '1',
  );
  const [savingAgenda, setSavingAgenda] = useState(false);
  const agendaDirty = useRef(false);
  const initialAgendaRow = useRef(initialAgendaService != null);
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const generation = useRef(getSessionGeneration());
  // A carga da agenda roda só na abertura; os valores lidos são os da montagem.
  const initialNameRef = useRef(initial?.name);
  const agendaConnectedRef = useRef(agendaConnected);
  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );
  useEffect(() => {
    if (agendaConnectedRef.current !== undefined) return;
    const controller = new AbortController();
    const generationAtLoad = getSessionGeneration();
    const wanted = initialNameRef.current?.trim().toLocaleLowerCase('pt-BR');
    loadAgendaSettings(controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted || generationAtLoad !== getSessionGeneration()) return;
        if (!loaded) {
          setAgendaState('disconnected');
          return;
        }
        setAgendaState('connected');
        const row = wanted
          ? loaded.settings.services.find(
              (service) => service.name.toLocaleLowerCase('pt-BR') === wanted,
            )
          : undefined;
        initialAgendaRow.current = row !== undefined;
        if (row && !agendaDirty.current) {
          setScheduled(true);
          setDurationMinutes(String(row.durationMinutes));
          setCapacity(String(row.capacity));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && generationAtLoad === getSessionGeneration()) {
          setAgendaState('disconnected');
        }
      });
    return () => controller.abort();
    // Só na abertura: os pais remontam o painel a cada edição (key por item).
  }, []);
  const reducedMotion = () =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  function clearFields() {
    setName('');
    setKind('SERVICE');
    setPrice('');
    setChargedBy('');
    setScope('');
    setFormError('');
    setFieldErrors({});
    agendaDirty.current = true;
    setScheduled(false);
    setDurationMinutes('30');
    setCapacity('1');
  }
  async function fillWithAi() {
    if (reading || !text.trim()) return;
    const current = getSessionGeneration();
    generation.current = current;
    setFailed(false);
    setFormError('');
    setFieldErrors({});
    setReading(true);
    clearFields();
    try {
      const response = await apiFetch(interpretEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: text.trim().slice(0, 500) }),
      });
      if (current !== getSessionGeneration()) return;
      if (!response.ok) throw new Error('interpret_failed');
      const data = (await response.json()) as ReadService;
      if (!data.name.trim()) throw new Error('interpret_empty');
      const steps: Array<() => void> = [
        () => setName(data.name.trim().slice(0, 100)),
        () => setKind(data.type === 'PRODUCT' ? 'PRODUCT' : 'SERVICE'),
        () => setPrice(servicePrice(data.priceCents)),
        () => setChargedBy(data.chargedBy ?? ''),
      ];
      let delay = 0;
      for (const step of steps) {
        const wait = delay;
        timers.current.push(
          setTimeout(
            () => {
              if (current === getSessionGeneration()) step();
            },
            reducedMotion() ? 0 : wait,
          ),
        );
        delay += reducedMotion() ? 0 : 340;
      }
      timers.current.push(
        setTimeout(
          () => {
            if (current === getSessionGeneration()) setReading(false);
          },
          reducedMotion() ? 0 : delay,
        ),
      );
    } catch {
      if (current !== getSessionGeneration()) return;
      setReading(false);
      setFailed(true);
    }
  }
  async function attemptSave() {
    if (reading) {
      setFormError('Aguarde a IA terminar de preencher os campos.');
      return;
    }
    if (savingAgenda) return;
    const effectiveScheduled =
      kind === 'SERVICE' && agendaState === 'connected' ? scheduled : false;
    const result = validateServiceFields({
      name,
      price,
      chargedBy,
      existingNames,
      scheduled: effectiveScheduled,
      durationMinutes,
      capacity,
    });
    setFieldErrors(result.errors);
    if (Object.keys(result.errors).length) return;
    if (agendaState === 'connected' && (effectiveScheduled || initialAgendaRow.current)) {
      setSavingAgenda(true);
      try {
        await saveAgendaServiceSetting({
          name: result.name,
          previousName: initial?.name ?? null,
          scheduled: effectiveScheduled,
          durationMinutes: result.durationMinutes,
          capacity: result.capacity,
        });
      } catch (cause) {
        setSavingAgenda(false);
        if (cause instanceof AgendaSettingsError && cause.code === 'validation') {
          const mapped: ServiceFieldErrors = {};
          if (cause.fieldErrors.durationMinutes)
            mapped.durationMinutes = cause.fieldErrors.durationMinutes;
          if (cause.fieldErrors.capacity) mapped.capacity = cause.fieldErrors.capacity;
          if (cause.fieldErrors.name) mapped.name = cause.fieldErrors.name;
          if (Object.keys(mapped).length) setFieldErrors(mapped);
          else setFormError('Não foi possível salvar o horário do serviço. Tente de novo.');
        } else if (cause instanceof AgendaSettingsError && cause.code === 'google_not_connected') {
          setAgendaState('disconnected');
          setFormError(conectarGoogleAgendaLine);
        } else {
          setFormError('Não foi possível salvar o horário do serviço. Tente de novo.');
        }
        return;
      }
      setSavingAgenda(false);
    }
    onSave({
      kind,
      name: result.name,
      priceCents: result.priceCents,
      chargedBy: result.chargedBy,
      ...(scope.trim() ? { scope: scope.trim() } : {}),
    });
  }
  if (submitRef)
    submitRef.current = () => {
      void attemptSave();
    };
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void attemptSave();
  }
  return (
    <form id="assistant-service-form" noValidate onSubmit={save}>
      <PopupSection title="O que você vende" icon="sparkles">
        <label htmlFor="assistant-service-text">Conte o serviço como você falaria</label>
        <textarea
          id="assistant-service-text"
          rows={3}
          maxLength={500}
          data-autofocus
          value={text}
          placeholder="Ex.: faço depilação a laser"
          onChange={(event) => {
            onTextChange(event.target.value);
            setFailed(false);
          }}
        />
        <div className="assistant-service-actions">
          <Button
            variant="soft"
            disabled={reading || !text.trim()}
            onClick={() => void fillWithAi()}
          >
            {reading ? <span className="assistant-service-spinner" aria-hidden="true" /> : null}
            {reading ? 'Lendo o seu texto…' : 'Preencher com a IA'}
          </Button>
          <Button
            variant="ghost"
            disabled={reading}
            onClick={() => {
              clearFields();
              setFailed(false);
              document.getElementById('assistant-service-name')?.focus();
            }}
          >
            Preencher eu mesmo
          </Button>
        </div>
        {reading ? (
          <p className="assistant-service-status" role="status">
            A IA está lendo o seu texto…
          </p>
        ) : null}
        {failed ? (
          <div className="assistant-service-error" role="alert">
            <strong>A IA não conseguiu ler o texto</strong>
            <p>Nada foi salvo. Tente de novo ou preencha você mesmo.</p>
            <Button onClick={() => void fillWithAi()}>Tentar de novo</Button>
          </div>
        ) : null}
      </PopupSection>
      <PopupSection title="Serviço" icon="tag">
        <label htmlFor="assistant-service-name">Nome do serviço</label>
        <input
          id="assistant-service-name"
          maxLength={100}
          value={name}
          placeholder="Como a IA chama este serviço"
          aria-invalid={fieldErrors.name ? true : undefined}
          aria-describedby={fieldErrors.name ? 'assistant-service-name-error' : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        {fieldErrors.name ? (
          <p
            className="assistant-service-field-error"
            id="assistant-service-name-error"
            role="alert"
          >
            {fieldErrors.name}
          </p>
        ) : null}
        <label htmlFor="assistant-service-kind">Tipo</label>
        <select
          id="assistant-service-kind"
          value={kind}
          onChange={(event) => setKind(event.target.value as Item['kind'])}
        >
          <option value="SERVICE">Serviço</option>
          <option value="PRODUCT">Produto</option>
        </select>
      </PopupSection>
      <PopupSection title="Preço e condição" icon="briefcase">
        <label htmlFor="assistant-service-price">Preço em reais</label>
        <input
          id="assistant-service-price"
          inputMode="decimal"
          value={price}
          placeholder="Valor em reais"
          aria-invalid={fieldErrors.price ? true : undefined}
          aria-describedby={fieldErrors.price ? 'assistant-service-price-error' : undefined}
          onChange={(event) => setPrice(event.target.value)}
        />
        {fieldErrors.price ? (
          <p
            className="assistant-service-field-error"
            id="assistant-service-price-error"
            role="alert"
          >
            {fieldErrors.price}
          </p>
        ) : null}
        <small>A IA só repete o valor que estiver aqui. Deixe vazio para orçamento.</small>
        <label htmlFor="assistant-service-charged-by">
          Cobrado por <span className="assistant-service-optional">opcional</span>
        </label>
        <input
          id="assistant-service-charged-by"
          value={chargedBy}
          placeholder="Ex.: por pessoa, por mês, por turma"
          aria-invalid={fieldErrors.chargedBy ? true : undefined}
          aria-describedby={
            fieldErrors.chargedBy ? 'assistant-service-charged-by-error' : undefined
          }
          onChange={(event) => setChargedBy(event.target.value)}
        />
        {fieldErrors.chargedBy ? (
          <p
            className="assistant-service-field-error"
            id="assistant-service-charged-by-error"
            role="alert"
          >
            {fieldErrors.chargedBy}
          </p>
        ) : null}
      </PopupSection>
      {kind === 'SERVICE' ? (
        <PopupSection title="Horário marcado">
          {agendaState === 'disconnected' ? <p>{conectarGoogleAgendaLine}</p> : null}
          {agendaState === 'connected' ? (
            <>
              <label className="assistant-service-schedule-toggle">
                <input
                  type="checkbox"
                  checked={scheduled}
                  disabled={savingAgenda}
                  onChange={(event) => {
                    agendaDirty.current = true;
                    setScheduled(event.target.checked);
                  }}
                />
                Precisa de horário marcado
              </label>
              {scheduled ? (
                <div className="assistant-service-schedule-fields">
                  <label htmlFor="assistant-service-duration">Duração (minutos)</label>
                  <input
                    id="assistant-service-duration"
                    type="number"
                    min={5}
                    max={720}
                    inputMode="numeric"
                    value={durationMinutes}
                    disabled={savingAgenda}
                    aria-invalid={fieldErrors.durationMinutes ? true : undefined}
                    aria-describedby={
                      fieldErrors.durationMinutes ? 'assistant-service-duration-error' : undefined
                    }
                    onChange={(event) => {
                      agendaDirty.current = true;
                      setDurationMinutes(event.target.value);
                    }}
                  />
                  {fieldErrors.durationMinutes ? (
                    <p
                      className="assistant-service-field-error"
                      id="assistant-service-duration-error"
                      role="alert"
                    >
                      {fieldErrors.durationMinutes}
                    </p>
                  ) : null}
                  <label htmlFor="assistant-service-capacity">{clientesPorHorarioLabel}</label>
                  <input
                    id="assistant-service-capacity"
                    type="number"
                    min={1}
                    max={50}
                    inputMode="numeric"
                    value={capacity}
                    disabled={savingAgenda}
                    aria-invalid={fieldErrors.capacity ? true : undefined}
                    aria-describedby={
                      fieldErrors.capacity
                        ? 'assistant-service-capacity-hint assistant-service-capacity-error'
                        : 'assistant-service-capacity-hint'
                    }
                    onChange={(event) => {
                      agendaDirty.current = true;
                      setCapacity(event.target.value);
                    }}
                  />
                  <small id="assistant-service-capacity-hint">{clientesPorHorarioHelp}</small>
                  {fieldErrors.capacity ? (
                    <p
                      className="assistant-service-field-error"
                      id="assistant-service-capacity-error"
                      role="alert"
                    >
                      {fieldErrors.capacity}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </PopupSection>
      ) : null}
      <PopupSection title="O que a IA pode dizer" icon="chat">
        <label htmlFor="assistant-service-scope">
          O que está incluído <span className="assistant-service-optional">opcional</span>
        </label>
        <textarea
          id="assistant-service-scope"
          rows={2}
          maxLength={500}
          value={scope}
          placeholder="O que vem junto, duração ou forma de entrega"
          onChange={(event) => setScope(event.target.value)}
        />
      </PopupSection>
      {formError ? (
        <p className="error" role="alert">
          {formError}
        </p>
      ) : null}
    </form>
  );
}
