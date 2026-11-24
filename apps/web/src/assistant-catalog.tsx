import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { Button, ErrorState, PopupSection, Skeleton, SkeletonText } from './ui/index.js';

export type Item = {
  kind: 'SERVICE' | 'PRODUCT';
  name: string;
  priceCents: number | null;
  unit: 'UNSPECIFIED' | 'SESSION' | 'UNIT' | 'COURSE';
  scope?: string;
  durationDays?: number | null;
};
export function readCatalogExample(
  text: string,
): (Pick<Item, 'name' | 'unit'> & { priceCents: number }) | null {
  const m = text
    .trim()
    .match(
      /(?:estou fazendo|passamos a oferecer|oferecemos|comecei a vender|vendo|temos)\s+(.+?)\s+(?:por|a)\s*(?:r\$\s*)?(\d{1,6})(?:[,.](\d{2}))?\s*(?:r\$)?(?:\s*(?:por\s+)?(sess[aã]o|unidade|curso))?\.?$/iu,
    );
  if (!m) return null;
  const name = m[1]?.trim() ?? '';
  const priceCents = Number(m[2]) * 100 + Number(m[3] ?? 0);
  if (!/^[\p{L}\p{N} .,&/()-]{2,100}$/u.test(name) || priceCents < 100 || priceCents > 100_000_000)
    return null;
  return {
    name,
    priceCents,
    unit: m[4]
      ? /sess/iu.test(m[4])
        ? 'SESSION'
        : /curso/iu.test(m[4])
          ? 'COURSE'
          : 'UNIT'
      : 'UNSPECIFIED',
  };
}
const endpoint = '/api/settings/assistant/catalog';
const interpretEndpoint = endpoint + '/interpret';
const reais = (cents: number | null) =>
  cents === null
    ? 'Sob consulta'
    : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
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
export function AssistantCatalog({
  proposals = [],
  draftEntries,
  onDraftEntriesChange,
  highlightName = '',
}: {
  proposals?: Array<Item & { currency: 'BRL' }>;
  draftEntries?: Item[];
  onDraftEntriesChange?: (entries: Array<Item & { currency: 'BRL' }>) => void;
  /** Serviço recém-adicionado que pisca na lista por alguns segundos. */
  highlightName?: string;
}) {
  const draftMode = Boolean(onDraftEntriesChange);
  const latestDraftEntries = useRef(draftEntries);
  latestDraftEntries.current = draftEntries;
  const [visible, setVisible] = useState(false),
    [canEdit, setCanEdit] = useState(false),
    [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true),
    [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0);
  const [entries, setEntries] = useState<Item[]>([]),
    [published, setPublished] = useState<Item[]>([]);
  const [history, setHistory] = useState<Array<{ version: number; entries: Item[] }>>([]);
  const [restoreVersion, setRestoreVersion] = useState(0);
  const [restoreApproved, setRestoreApproved] = useState(false);
  const [prepareConfirmed, setPrepareConfirmed] = useState(false);
  const [prepareMessage, setPrepareMessage] = useState('');
  const [sentence, setSentence] = useState(''),
    [name, setName] = useState(''),
    [price, setPrice] = useState('');
  const [kind, setKind] = useState<Item['kind']>('SERVICE'),
    [unit, setUnit] = useState<Item['unit']>('UNSPECIFIED');
  const [scope, setScope] = useState('');
  const [durationDays, setDurationDays] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [flashing, setFlashing] = useState('');
  useEffect(() => {
    if (!highlightName) return;
    setFlashing(highlightName);
    const timer = setTimeout(() => setFlashing(''), 2400);
    return () => clearTimeout(timer);
  }, [highlightName]);
  useEffect(() => {
    const c = new AbortController(),
      generation = getSessionGeneration();
    setLoading(true);
    setFailed(false);
    void (async () => {
      try {
        const response = await apiFetch(endpoint, { signal: c.signal });
        if (c.signal.aborted || generation !== getSessionGeneration()) return;
        if (!response.ok) {
          // 404/403 significa que o catálogo não está disponível nesta
          // instalação; esconder é intencional. Falha de servidor não some.
          if (response.status !== 404 && response.status !== 403) setFailed(true);
          return;
        }
        const data = (await response.json()) as {
          version: number;
          entries: Item[];
          history: Array<{ version: number; entries: Item[] }>;
          canEdit: boolean;
        };
        if (c.signal.aborted || generation !== getSessionGeneration()) return;
        setVisible(true);
        setCanEdit(data.canEdit);
        setVersion(data.version);
        setEntries(latestDraftEntries.current ?? data.entries);
        setPublished(latestDraftEntries.current ?? data.entries);
        setHistory(data.history ?? []);
      } catch {
        if (!c.signal.aborted && generation === getSessionGeneration()) setFailed(true);
      } finally {
        if (!c.signal.aborted && generation === getSessionGeneration()) setLoading(false);
      }
    })();
    return () => c.abort();
  }, [attempt]);
  useEffect(() => {
    if (!draftEntries) return;
    setEntries(draftEntries);
    setPublished(draftEntries);
  }, [draftEntries]);
  function interpret() {
    const v = readCatalogExample(sentence);
    if (!v) {
      setNotice('Preencha o nome e o preço abaixo.');
      return;
    }
    setName(v.name);
    setPrice((v.priceCents / 100).toFixed(2).replace('.', ','));
    setUnit(v.unit);
    setNotice('Confira o preço e a unidade antes de adicionar.');
  }
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const clean = name.trim(),
      raw = price.trim();
    const validCurrency = !raw || /^\d{1,7}(?:[,.]\d{1,2})?$/.test(raw);
    const cents = raw && validCurrency ? Math.round(Number(raw.replace(',', '.')) * 100) : null;
    if (
      !/^[\p{L}\p{N} .,&/()-]{2,100}$/u.test(clean) ||
      (editingIndex === null && entries.length >= 20) ||
      !validCurrency ||
      (draftMode && raw && unit === 'UNSPECIFIED') ||
      (durationDays &&
        (!/^\d+$/.test(durationDays) || Number(durationDays) < 1 || Number(durationDays) > 365)) ||
      (cents !== null && (!Number.isSafeInteger(cents) || cents < 100 || cents > 100_000_000)) ||
      entries.some(
        (x, index) =>
          index !== editingIndex &&
          x.name.toLocaleLowerCase('pt-BR') === clean.toLocaleLowerCase('pt-BR'),
      )
    ) {
      setError('Corrija nome, preço ou item duplicado.');
      return;
    }
    const editedItem: Item = {
      kind,
      name: clean,
      priceCents: cents,
      unit,
      ...(scope.trim() ? { scope: scope.trim() } : {}),
      ...(unit === 'COURSE' && durationDays ? { durationDays: Number(durationDays) } : {}),
    };
    setEntries((items) =>
      editingIndex === null
        ? [...items, editedItem]
        : items.map((item, index) => (index === editingIndex ? editedItem : item)),
    );
    setEditingIndex(null);
    setName('');
    setPrice('');
    setSentence('');
    setScope('');
    setDurationDays('');
    setUnit('UNSPECIFIED');
    setError('');
    setNotice(
      draftMode
        ? 'Item preparado. Aplique ao rascunho para salvar e testar antes de publicar.'
        : 'Item preparado. Publique para que a IA possa usá-lo no WhatsApp.',
    );
    setConfirmed(false);
  }
  async function publish() {
    if ((!draftMode && !confirmed) || busy || JSON.stringify(entries) === JSON.stringify(published))
      return;
    if (draftMode && onDraftEntriesChange) {
      onDraftEntriesChange(entries.map((item) => ({ ...item, currency: 'BRL' as const })));
      setPublished(entries);
      setNotice(
        'Serviços aplicados ao rascunho. Salve para testar e publique junto da configuração quando estiver pronto.',
      );
      return;
    }
    const generation = getSessionGeneration();
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(endpoint, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: version, entries, confirmed: true }),
      });
      if (generation !== getSessionGeneration()) return;
      if (!response.ok) {
        setError(
          response.status === 409
            ? 'Catálogo alterado em outra sessão. Recarregue o painel.'
            : 'Publicação não confirmada. Seus dados permanecem nesta tela.',
        );
        return;
      }
      const data = (await response.json()) as { version: number; entries: Item[] };
      setVersion(data.version);
      setEntries(data.entries);
      setPublished(data.entries);
      setHistory((old) => [{ version: data.version, entries: data.entries }, ...old]);
      setConfirmed(false);
      setNotice('Versão ' + data.version + ' publicada para esta empresa.');
    } catch {
      if (generation === getSessionGeneration())
        setError('Falha de conexão. Nenhuma publicação confirmada.');
    } finally {
      if (generation === getSessionGeneration()) setBusy(false);
    }
  }
  async function restore() {
    if (!canEdit || !restoreApproved || !restoreVersion || busy || restoreVersion === version)
      return;
    const generation = getSessionGeneration();
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(endpoint + '/rollback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: version, restoreVersion, confirmed: true }),
      });
      if (generation !== getSessionGeneration()) return;
      if (!response.ok) {
        setError(
          response.status === 409
            ? 'Catálogo alterado. Recarregue o painel.'
            : 'Falha ao restaurar catálogo.',
        );
        return;
      }
      const data = (await response.json()) as { version: number; entries: Item[] };
      setVersion(data.version);
      setEntries(data.entries);
      setPublished(data.entries);
      setHistory((old) => [{ version: data.version, entries: data.entries }, ...old]);
      setConfirmed(false);
      setRestoreApproved(false);
      setRestoreVersion(0);
      setNotice('Catálogo restaurado: versão ' + data.version);
    } catch {
      if (generation === getSessionGeneration()) setError('Confira a versão ativa ao recarregar.');
    } finally {
      if (generation === getSessionGeneration()) setBusy(false);
    }
  }
  async function prepareAssistant() {
    if (!prepareConfirmed || busy || !canEdit || changed || !published.length) return;
    const generation = getSessionGeneration();
    setBusy(true);
    setPrepareMessage('');
    try {
      const response = await apiFetch('/api/settings/assistant/prepare-base', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      });
      if (generation !== getSessionGeneration()) return;
      setPrepareMessage(
        response.ok
          ? 'Atendimento preparado. A IA só será ativada depois dos demais requisitos da conexão.'
          : response.status === 409
            ? 'Publique também o perfil do assistente antes de preparar o atendimento.'
            : 'Não foi possível preparar o atendimento. Verifique suas permissões.',
      );
    } catch {
      if (generation === getSessionGeneration())
        setPrepareMessage('Falha de conexão. Confira o estado.');
    } finally {
      if (generation === getSessionGeneration()) setBusy(false);
    }
  }
  if (failed) {
    return (
      <ErrorState
        title="Não foi possível carregar o catálogo"
        description="Confira sua conexão e tente de novo."
        onRetry={() => setAttempt((value) => value + 1)}
      />
    );
  }
  if (loading) {
    return (
      <div className="profile-skeleton" role="status" aria-label="Carregando catálogo">
        <Skeleton width="220px" height="22px" radius="8px" />
        <SkeletonText lines={4} lineHeight="14px" />
        <Skeleton width="160px" height="40px" radius="10px" />
      </div>
    );
  }
  if (!visible) return null;
  const changed = JSON.stringify(entries) !== JSON.stringify(published);
  return (
    <section className="settings-card assistant-catalog" aria-labelledby="assistant-catalog-title">
      <h3 id="assistant-catalog-title">Produtos e serviços da empresa</h3>
      <p>
        {draftMode
          ? 'Revise os serviços que entram na configuração. Salve o rascunho para testar; a publicação será feita junto do perfil.'
          : 'Ensine à IA o que sua empresa oferece. Confira preço e unidade; apenas o catálogo confirmado vai para o WhatsApp.'}
      </p>
      <small role="status">
        {draftMode
          ? 'Serviços do rascunho de configuração'
          : `Versão ativa: ${version || 'nenhuma'}`}
      </small>
      {canEdit && proposals.length && !draftMode ? (
        <div className="settings-feedback">
          <p>
            A conversa propôs {proposals.length} itens. Confira cada nome, preço e unidade. A
            confirmação e publicação deste catálogo continuam separadas do perfil.
          </p>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              const merged = [...entries];
              for (const item of proposals) {
                const proposal: Item = {
                  kind: item.kind,
                  name: item.name,
                  priceCents: item.priceCents,
                  unit: item.unit,
                };
                const index = merged.findIndex(
                  (item) =>
                    item.name.toLocaleLowerCase('pt-BR') ===
                    proposal.name.toLocaleLowerCase('pt-BR'),
                );
                if (index >= 0) merged[index] = proposal;
                else merged.push(proposal);
              }
              if (merged.length > 20) {
                setError('O catálogo permite até 20 itens. Revise antes de importar.');
                return;
              }
              setEntries(merged);
              setConfirmed(false);
              setNotice('Propostas preparadas. Revise os valores e confirme a publicação abaixo.');
            }}
          >
            Preparar propostas para revisão
          </button>
        </div>
      ) : null}
      {canEdit ? (
        <>
          <label>
            Conte a novidade em suas palavras
            <textarea
              rows={2}
              maxLength={250}
              value={sentence}
              placeholder="Eu agora estou fazendo depilação a laser por 150R$"
              onChange={(e) => setSentence(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="secondary"
            disabled={!sentence.trim()}
            onClick={interpret}
          >
            Interpretar sem IA
          </button>
          <form onSubmit={add}>
            <label>
              Tipo
              <select value={kind} onChange={(e) => setKind(e.target.value as Item['kind'])}>
                <option value="SERVICE">Serviço</option>
                <option value="PRODUCT">Produto</option>
              </select>
            </label>
            <label>
              Nome
              <input
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Preço em reais (deixe vazio se precisar de orçamento)
              <input
                inputMode="decimal"
                placeholder="150,00"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <label>
              Base do preço
              <select value={unit} onChange={(e) => setUnit(e.target.value as Item['unit'])}>
                <option value="UNSPECIFIED">Não informada</option>
                <option value="SESSION">Por sessão</option>
                <option value="UNIT">Por unidade</option>
                <option value="COURSE">Por curso completo</option>
              </select>
            </label>
            <label>
              O que está incluído (opcional)
              <input
                maxLength={500}
                value={scope}
                onChange={(event) => setScope(event.target.value)}
              />
            </label>
            {unit === 'COURSE' ? (
              <label>
                Duração do curso em dias (opcional)
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={durationDays}
                  onChange={(event) => setDurationDays(event.target.value)}
                />
              </label>
            ) : null}
            <button type="submit">
              {editingIndex === null
                ? 'Adicionar à prévia do catálogo'
                : 'Atualizar serviço no rascunho'}
            </button>
            {editingIndex !== null ? (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEditingIndex(null);
                  setName('');
                  setPrice('');
                  setScope('');
                  setDurationDays('');
                  setUnit('UNSPECIFIED');
                }}
              >
                Cancelar edição do serviço
              </button>
            ) : null}
          </form>
        </>
      ) : null}
      <h4>Catálogo {changed ? '(alterações no editor)' : draftMode ? 'do rascunho' : 'atual'}</h4>
      <ul className="assistant-guidance-list">
        {entries.map((item, i) => (
          <li
            key={item.name + '-' + i}
            className={
              flashing &&
              flashing.toLocaleLowerCase('pt-BR') === item.name.toLocaleLowerCase('pt-BR')
                ? 'is-new'
                : undefined
            }
          >
            <strong>{item.name}</strong> — {reais(item.priceCents)}{' '}
            {item.unit === 'SESSION'
              ? 'por sessão'
              : item.unit === 'UNIT'
                ? 'por unidade'
                : item.unit === 'COURSE'
                  ? 'por curso completo'
                  : '(base não informada)'}{' '}
            {item.durationDays ? ` · ${item.durationDays} dias` : ''}
            {item.scope ? ` · ${item.scope}` : ''}
            {canEdit ? (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEditingIndex(i);
                  setKind(item.kind);
                  setName(item.name);
                  setUnit(item.unit);
                  setPrice(
                    item.priceCents === null
                      ? ''
                      : (item.priceCents / 100).toFixed(2).replace('.', ','),
                  );
                  setScope(item.scope ?? '');
                  setDurationDays(item.durationDays?.toString() ?? '');
                  setNotice(
                    'Edite os dados acima e atualize o serviço antes de aplicar ao rascunho.',
                  );
                }}
              >
                Editar serviço
              </button>
            ) : null}
            {canEdit ? (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEntries((old) => old.filter((_, index) => index !== i));
                  setEditingIndex(null);
                  setConfirmed(false);
                }}
              >
                Remover
              </button>
            ) : null}
          </li>
        ))}
        {!entries.length ? <li>Nenhum item cadastrado.</li> : null}
      </ul>
      {canEdit && changed ? (
        <>
          {!draftMode ? (
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              Confirmo os preços e autorizo a publicação deste catálogo no WhatsApp desta empresa.
            </label>
          ) : null}
          <button type="button" disabled={(!draftMode && !confirmed) || busy} onClick={publish}>
            {draftMode
              ? 'Aplicar serviços ao rascunho'
              : busy
                ? 'Publicando...'
                : 'Publicar catálogo no WhatsApp'}
          </button>
        </>
      ) : null}
      {canEdit && !draftMode && history.some((x) => x.version !== version) ? (
        <section aria-label="Histórico do catálogo">
          <h4>Restaurar catálogo anterior</h4>
          <label>
            Versão aprovada
            <select
              value={restoreVersion}
              onChange={(e) => {
                setRestoreVersion(Number(e.target.value));
                setRestoreApproved(false);
              }}
            >
              <option value={0}>Selecione uma versão</option>
              {history
                .filter((x) => x.version !== version)
                .map((x) => (
                  <option key={x.version} value={x.version}>
                    Versão {x.version} ({x.entries.length} itens)
                  </option>
                ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={restoreApproved}
              onChange={(e) => setRestoreApproved(e.target.checked)}
            />
            Confirmo recuperar os preços e serviços desta versão para o WhatsApp.
          </label>
          <button
            type="button"
            className="secondary"
            disabled={!restoreApproved || !restoreVersion || busy}
            onClick={() => void restore()}
          >
            Recuperar versão anterior
          </button>
        </section>
      ) : null}
      {canEdit && version > 0 && published.length > 0 ? (
        <section aria-label="Preparar atendimento da empresa">
          <h4>Preparar meu atendimento</h4>
          <p>
            Após publicar perfil e serviços, prepare a base segura. Isso não conecta o WhatsApp nem
            ativa a IA automaticamente.
          </p>
          <label>
            <input
              type="checkbox"
              checked={prepareConfirmed}
              onChange={(e) => setPrepareConfirmed(e.target.checked)}
            />
            Confirmo que revisei o perfil e o catálogo publicados desta empresa.
          </label>
          <button
            type="button"
            className="secondary"
            disabled={!prepareConfirmed || busy || changed}
            onClick={() => void prepareAssistant()}
          >
            Preparar atendimento seguro
          </button>
          {prepareMessage ? <p role="status">{prepareMessage}</p> : null}
        </section>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
