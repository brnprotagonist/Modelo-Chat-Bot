import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import type { Item } from './assistant-catalog.js';
import { Button, PopupSection } from './ui/index.js';
import './assistant-service-panel.css';

const interpretEndpoint = '/api/settings/assistant/catalog/interpret';
type ReadService = {
  name: string;
  type: Item['kind'];
  priceCents: number | null;
  unit: Item['unit'];
  source: 'ai' | 'fallback';
};
const servicePrice = (cents: number | null) =>
  cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',');
const serviceNamePattern = /^[\p{L}\p{N} .,&/()-]{2,100}$/u;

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
  const [unit, setUnit] = useState<Item['unit']>(initial?.unit ?? 'UNSPECIFIED');
  const [scope, setScope] = useState(initial?.scope ?? '');
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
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
    setUnit('UNSPECIFIED');
    setScope('');
    setError('');
  }
  async function fillWithAi() {
    if (reading || !text.trim()) return;
    const current = getSessionGeneration();
    generation.current = current;
    setFailed(false);
    setError('');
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
        () => setUnit(data.unit ?? 'UNSPECIFIED'),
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
      setError('Aguarde a IA terminar de preencher os campos.');
      return;
    }
    const clean = name.trim();
    const raw = price.trim();
    const validCurrency = !raw || /^\d{1,7}(?:[,.]\d{1,2})?$/.test(raw);
    const cents = raw && validCurrency ? Math.round(Number(raw.replace(',', '.')) * 100) : null;
    if (
      !serviceNamePattern.test(clean) ||
      !validCurrency ||
      (raw && unit === 'UNSPECIFIED') ||
      (cents !== null && (!Number.isSafeInteger(cents) || cents < 100 || cents > 100_000_000)) ||
      existingNames.some(
        (item) => item.toLocaleLowerCase('pt-BR') === clean.toLocaleLowerCase('pt-BR'),
      )
    ) {
      setError('Corrija nome, preço, base do preço ou item duplicado.');
      return;
    }
    onSave({
      kind,
      name: clean,
      priceCents: cents,
      unit,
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
          placeholder="Agora faço depilação a laser por R$ 150"
          onChange={(event) => {
            onTextChange(event.target.value);
            setFailed(false);
          }}
        />
        <small>Escreva com suas palavras, como explicaria no balcão.</small>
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
          onChange={(event) => setName(event.target.value)}
        />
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
          placeholder="150,00"
          onChange={(event) => setPrice(event.target.value)}
        />
        <small>A IA só repete o valor que estiver aqui. Deixe vazio para orçamento.</small>
        <div className="assistant-service-examples" aria-label="Exemplos de preço">
          <button type="button" onClick={() => setPrice('150,00')}>
            R$ 150
          </button>
          <button type="button" onClick={() => setPrice('120,00')}>
            a partir de R$ 120
          </button>
        </div>
        <label htmlFor="assistant-service-unit">Base do preço</label>
        <select
          id="assistant-service-unit"
          value={unit}
          onChange={(event) => setUnit(event.target.value as Item['unit'])}
        >
          <option value="UNSPECIFIED">Não informada</option>
          <option value="SESSION">Por sessão</option>
          <option value="UNIT">Por unidade</option>
          <option value="COURSE">Por curso completo</option>
        </select>
        <div className="assistant-service-examples" aria-label="Exemplos de base do preço">
          <button type="button" onClick={() => setUnit('SESSION')}>
            por sessão
          </button>
          <button type="button" onClick={() => setUnit('COURSE')}>
            por curso completo
          </button>
        </div>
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
          placeholder="Ex.: sessão de 40 minutos com avaliação"
          onChange={(event) => setScope(event.target.value)}
        />
        <div className="assistant-service-examples" aria-label="Exemplos do que está incluído">
          <button type="button" onClick={() => setScope('Sessão de 40 minutos')}>
            Sessão de 40 minutos
          </button>
          <button type="button" onClick={() => setScope('Avaliação inclusa')}>
            Avaliação inclusa
          </button>
        </div>
      </PopupSection>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
