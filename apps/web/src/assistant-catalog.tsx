import { useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { AssistantServiceList } from './assistant-service-list.js';
import { AssistantServicePanel } from './assistant-service-panel.js';
import { Button, ErrorState, Icon, Popup, Skeleton, SkeletonText, useConfirm } from './ui/index.js';
import './assistant-catalog.css';

export type Item = {
  kind: 'SERVICE' | 'PRODUCT';
  name: string;
  priceCents: number | null;
  unit: 'UNSPECIFIED' | 'SESSION' | 'UNIT' | 'COURSE';
  scope?: string;
  durationDays?: number | null;
};
const endpoint = '/api/settings/assistant/catalog';
const catalogLimit = 20;
const sameName = (a: string, b: string) =>
  a.toLocaleLowerCase('pt-BR') === b.toLocaleLowerCase('pt-BR');

/**
 * Catálogo publicado da empresa. Adicionar e editar usam o mesmo pop-up do
 * Meu Assistente; o WhatsApp só muda quando o dono confirma a publicação.
 */
export function AssistantCatalog({
  proposals = [],
  highlightName = '',
}: {
  proposals?: Item[];
  /** Serviço recém-adicionado que pisca na lista por alguns segundos. */
  highlightName?: string;
}) {
  const confirm = useConfirm();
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
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [serviceText, setServiceText] = useState('');
  const serviceSubmit = useRef<() => void>(() => {});
  const [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [flashing, setFlashing] = useState('');
  useEffect(() => {
    if (highlightName) setFlashing(highlightName);
  }, [highlightName]);
  useEffect(() => {
    if (!flashing) return;
    const timer = setTimeout(() => setFlashing(''), 2400);
    return () => clearTimeout(timer);
  }, [flashing]);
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
        setEntries(data.entries);
        setPublished(data.entries);
        setHistory(data.history ?? []);
      } catch {
        if (!c.signal.aborted && generation === getSessionGeneration()) setFailed(true);
      } finally {
        if (!c.signal.aborted && generation === getSessionGeneration()) setLoading(false);
      }
    })();
    return () => c.abort();
  }, [attempt]);

  function openService(index: number | 'new') {
    setServiceText('');
    setError('');
    setEditing(index);
  }
  function saveService(entry: Item) {
    const edited = typeof editing === 'number' ? entries[editing] : undefined;
    const next: Item = {
      ...entry,
      ...(edited?.durationDays && entry.unit === 'COURSE'
        ? { durationDays: edited.durationDays }
        : {}),
    };
    setEntries((items) =>
      edited ? items.map((item, index) => (index === editing ? next : item)) : [...items, next],
    );
    setEditing(null);
    setServiceText('');
    setConfirmed(false);
    setFlashing(entry.name);
    setNotice(
      edited
        ? `Serviço "${entry.name}" atualizado. Publique para valer no WhatsApp.`
        : `Serviço "${entry.name}" adicionado. Publique para valer no WhatsApp.`,
    );
  }
  async function removeService(index: number) {
    const item = entries[index];
    if (!item) return;
    const accepted = await confirm({
      title: `Remover "${item.name}"?`,
      text: 'O serviço sai da lista. O WhatsApp só muda quando você publicar.',
      confirmLabel: 'Remover',
      tone: 'danger',
    });
    if (!accepted) return;
    setEntries((items) => items.filter((_, position) => position !== index));
    setConfirmed(false);
    setNotice(`Serviço "${item.name}" removido. Publique para valer no WhatsApp.`);
  }
  function importProposals() {
    const merged = [...entries];
    for (const item of proposals) {
      const proposal: Item = {
        kind: item.kind,
        name: item.name,
        priceCents: item.priceCents,
        unit: item.unit,
      };
      const index = merged.findIndex((entry) => sameName(entry.name, proposal.name));
      if (index >= 0) merged[index] = proposal;
      else merged.push(proposal);
    }
    if (merged.length > catalogLimit) {
      setError(`O catálogo permite até ${catalogLimit} itens. Revise antes de importar.`);
      return;
    }
    setEntries(merged);
    setConfirmed(false);
    setNotice('Propostas preparadas. Revise os valores e confirme a publicação abaixo.');
  }
  async function publish() {
    if (!confirmed || busy || !changed) return;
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
  const full = entries.length >= catalogLimit;
  const editedItem = typeof editing === 'number' ? entries[editing] : undefined;
  return (
    <section className="settings-card assistant-catalog" aria-labelledby="assistant-catalog-title">
      <header className="assistant-catalog-head">
        <div>
          <h3 id="assistant-catalog-title">Produtos e serviços da empresa</h3>
          <p>
            Ensine à IA o que sua empresa oferece. Ela só repete o preço que você publicar aqui.
          </p>
          <small role="status">Versão ativa: {version || 'nenhuma'}</small>
        </div>
        {canEdit ? (
          <Button variant="primary" disabled={full || busy} onClick={() => openService('new')}>
            <Icon name="plus" />
            Adicionar serviço
          </Button>
        ) : null}
      </header>
      {canEdit && full ? (
        <p className="assistant-catalog-hint">
          O catálogo chegou ao limite de {catalogLimit} itens. Remova um para adicionar outro.
        </p>
      ) : null}
      {canEdit && proposals.length ? (
        <div className="assistant-catalog-card">
          <p>
            A conversa propôs {proposals.length} itens. Confira cada nome, preço e unidade. A
            confirmação e publicação deste catálogo continuam separadas do perfil.
          </p>
          <Button variant="soft" disabled={busy} onClick={importProposals}>
            Preparar propostas para revisão
          </Button>
        </div>
      ) : null}
      <AssistantServiceList
        services={entries}
        highlightName={flashing}
        canEdit={canEdit && !busy}
        label="Serviços do catálogo"
        onAdd={() => openService('new')}
        onEdit={(index) => openService(index)}
        onRemove={(index) => void removeService(index)}
      />
      {canEdit && changed ? (
        <section className="assistant-catalog-card is-pending" aria-label="Publicar catálogo">
          <strong>
            <Icon name="alert" />
            Alterações ainda não publicadas
          </strong>
          <p>O WhatsApp continua com a versão {version || 'anterior'} até você publicar.</p>
          <label className="assistant-catalog-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Confirmo os preços e autorizo a publicação deste catálogo no WhatsApp desta empresa.
          </label>
          <div className="assistant-catalog-actions">
            <Button variant="primary" disabled={!confirmed || busy} onClick={() => void publish()}>
              <Icon name="rocket" />
              {busy ? 'Publicando...' : 'Publicar catálogo no WhatsApp'}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setEntries(published);
                setConfirmed(false);
                setNotice('Alterações descartadas.');
              }}
            >
              Descartar alterações
            </Button>
          </div>
        </section>
      ) : null}
      {canEdit && history.some((x) => x.version !== version) ? (
        <section className="assistant-catalog-card" aria-label="Histórico do catálogo">
          <strong>
            <Icon name="history" />
            Restaurar catálogo anterior
          </strong>
          <label className="assistant-catalog-field">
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
          <label className="assistant-catalog-check">
            <input
              type="checkbox"
              checked={restoreApproved}
              onChange={(e) => setRestoreApproved(e.target.checked)}
            />
            Confirmo recuperar os preços e serviços desta versão para o WhatsApp.
          </label>
          <div className="assistant-catalog-actions">
            <Button
              variant="soft"
              disabled={!restoreApproved || !restoreVersion || busy}
              onClick={() => void restore()}
            >
              Recuperar versão anterior
            </Button>
          </div>
        </section>
      ) : null}
      {canEdit && version > 0 && published.length > 0 ? (
        <section className="assistant-catalog-card" aria-label="Preparar atendimento da empresa">
          <strong>
            <Icon name="shield" />
            Preparar meu atendimento
          </strong>
          <p>
            Após publicar perfil e serviços, prepare a base segura. Isso não conecta o WhatsApp nem
            ativa a IA automaticamente.
          </p>
          <label className="assistant-catalog-check">
            <input
              type="checkbox"
              checked={prepareConfirmed}
              onChange={(e) => setPrepareConfirmed(e.target.checked)}
            />
            Confirmo que revisei o perfil e o catálogo publicados desta empresa.
          </label>
          <div className="assistant-catalog-actions">
            <Button
              variant="soft"
              disabled={!prepareConfirmed || busy || changed}
              onClick={() => void prepareAssistant()}
            >
              Preparar atendimento seguro
            </Button>
          </div>
          {prepareMessage ? <p role="status">{prepareMessage}</p> : null}
        </section>
      ) : null}
      {notice ? (
        <p className="assistant-catalog-notice" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      {editing !== null ? (
        <Popup
          title={editedItem ? 'Editar serviço' : 'Adicionar serviço'}
          icon="tag"
          description="Conte com suas palavras; a IA preenche e você confere."
          size="wide"
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button variant="primary" onClick={() => serviceSubmit.current()}>
                <Icon name="check" />
                Salvar serviço
              </Button>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                Cancelar
              </Button>
            </>
          }
        >
          <AssistantServicePanel
            key={editing}
            text={serviceText}
            onTextChange={setServiceText}
            existingNames={entries.filter((_, index) => index !== editing).map((item) => item.name)}
            {...(editedItem ? { initial: editedItem } : {})}
            onSave={saveService}
            submitRef={serviceSubmit}
          />
        </Popup>
      ) : null}
    </section>
  );
}
