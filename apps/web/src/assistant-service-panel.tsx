import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import type { Item } from './assistant-catalog.js';
import { validateServiceFields, type ServiceFieldErrors } from './assistant-service-fields.js';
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
}: {
  text: string;
  /** Serviço que o dono está editando; sem ele, o pop-up começa vazio. */
  initial?: Item;
  onTextChange: (value: string) => void;
  existingNames: string[];
  onSave: (entry: Item) => void;
  /** O rodapé fixo fica fora do formulário; ele chama esta ação. */
  submitRef?: { current: () => void };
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
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const generation = useRef(getSessionGeneration());
  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );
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
  function attemptSave() {
    if (reading) {
      setFormError('Aguarde a IA terminar de preencher os campos.');
      return;
    }
    const result = validateServiceFields({ name, price, chargedBy, existingNames });
    setFieldErrors(result.errors);
    if (Object.keys(result.errors).length) return;
    onSave({
      kind,
      name: result.name,
      priceCents: result.priceCents,
      chargedBy: result.chargedBy,
      ...(scope.trim() ? { scope: scope.trim() } : {}),
    });
  }
  if (submitRef) submitRef.current = attemptSave;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    attemptSave();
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
