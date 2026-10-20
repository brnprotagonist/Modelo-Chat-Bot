import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { AssistantSimulator } from './assistant-simulator.js';

type Personality = 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
type AssistantDraft = {
  assistantName: string;
  personality: Personality;
  objectiveText: string;
  revision: number;
  updatedAt: string;
};
type AssistantSettings = {
  enabled: boolean;
  canEdit: boolean;
  draft: AssistantDraft | null;
  capabilities?: { simulation: boolean; publishing: boolean };
};

const personalities: Array<{ value: Personality; label: string }> = [
  { value: 'FRIENDLY_CLOSE', label: 'simpático e próximo' },
  { value: 'PROFESSIONAL_DIRECT', label: 'profissional e objetivo' },
  { value: 'CASUAL_WELCOMING', label: 'descontraído e acolhedor' },
];
const suggestions = [
  {
    label: 'Orçamento',
    text: 'Entender a necessidade do cliente e coletar os detalhes para solicitar um orçamento.',
  },
  {
    label: 'Agendamento',
    text: 'Entender a necessidade do cliente e coletar suas preferências para solicitar um agendamento.',
  },
  {
    label: 'Atendimento',
    text: 'Acolher o cliente, esclarecer dúvidas com as informações disponíveis e encaminhar o que precisar de atendimento humano.',
  },
];
const endpoint = '/api/settings/assistant';

export function AssistantSettingsCard() {
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [assistantName, setAssistantName] = useState('');
  const [personality, setPersonality] = useState<Personality>('FRIENDLY_CLOSE');
  const [objectiveText, setObjectiveText] = useState('');
  const [revision, setRevision] = useState(0);
  const [conflicted, setConflicted] = useState(false);
  const [reviewed, setReviewed] = useState<AssistantDraft | null>(null);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(getSessionGeneration());
  const current = useCallback(
    () =>
      Boolean(controller.current && !controller.current.signal.aborted) &&
      generation.current === getSessionGeneration(),
    [],
  );

  const load = useCallback(
    async (signal: AbortSignal, review = false) => {
      setLoading(true);
      setLoadError('');
      try {
        const response = await apiFetch(endpoint, { signal });
        if (!current() || signal.aborted) return;
        if (response.status === 403 || response.status === 404) {
          setSettings(null);
          return;
        }
        if (!response.ok) throw new Error('assistant_load_failed');
        const next = (await response.json()) as AssistantSettings;
        if (!current() || signal.aborted) return;
        setSettings(next);
        if (!next.enabled) return;
        if (review) {
          // Reviewing advances the revision only. The user's unsaved text stays intact.
          setReviewed(next.draft);
          setRevision(next.draft?.revision ?? 0);
          setConflicted(false);
          setError('');
          setNotice('Confira a versão salva abaixo e seu texto antes de salvar novamente.');
        } else {
          setAssistantName(next.draft?.assistantName ?? '');
          setPersonality(next.draft?.personality ?? 'FRIENDLY_CLOSE');
          setObjectiveText(next.draft?.objectiveText ?? '');
          setRevision(next.draft?.revision ?? 0);
        }
      } catch {
        if (current() && !signal.aborted) {
          setLoadError(
            'Não foi possível carregar todas as configurações. Verifique sua conexão e tente novamente.',
          );
        }
      } finally {
        if (current() && !signal.aborted) setLoading(false);
      }
    },
    [current],
  );

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  const valid =
    assistantName.trim().length >= 1 &&
    assistantName.length <= 60 &&
    objectiveText.trim().length >= 1 &&
    objectiveText.length <= 2000;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings?.canEdit || saving || loading || conflicted || !valid || !current()) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(endpoint, {
        method: 'PUT',
        signal: controller.current!.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          assistantName: assistantName.trim(),
          personality,
          objectiveText: objectiveText.trim(),
          revision,
        }),
      });
      if (!current()) return;
      if (response.status === 409) {
        setConflicted(true);
        setReviewed(null);
        setError(
          'Este rascunho foi alterado em outra sessão. Revise a versão salva antes de tentar novamente. Seu texto foi preservado.',
        );
        return;
      }
      if (response.status === 403) {
        setSettings((previous) => (previous ? { ...previous, canEdit: false } : previous));
        setError('Você não tem permissão para editar este rascunho. Seu texto foi preservado.');
        return;
      }
      if (response.status === 404) {
        setSettings(null);
        return;
      }
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        if (current())
          setError(failure?.message || 'Não foi possível salvar o rascunho. Tente novamente.');
        return;
      }
      const result = (await response.json()) as { draft: AssistantDraft };
      if (!current()) return;
      setRevision(result.draft.revision);
      setAssistantName(result.draft.assistantName);
      setPersonality(result.draft.personality);
      setObjectiveText(result.draft.objectiveText);
      setSettings((previous) => (previous ? { ...previous, draft: result.draft } : previous));
      setReviewed(null);
      setNotice('Rascunho salvo. O assistente ativo continua igual.');
    } catch {
      if (current())
        setError(
          'Não foi possível salvar. Verifique sua conexão e tente novamente. Seu texto foi preservado.',
        );
    } finally {
      if (current()) setSaving(false);
    }
  }

  if (!settings?.enabled) {
    return loadError ? (
      <div className="settings-feedback" role="alert">
        <p>{loadError}</p>
        <button
          className="secondary"
          type="button"
          disabled={loading}
          onClick={() => controller.current && void load(controller.current.signal)}
        >
          Tentar novamente
        </button>
      </div>
    ) : null;
  }

  return (
    <section className="settings-card assistant-card" aria-labelledby="assistant-title">
      <div className="settings-section-heading">
        <div>
          <span className="eyebrow">Rascunho</span>
          <h2 id="assistant-title">Meu Assistente</h2>
          <p>Defina o nome, a personalidade e o objetivo do seu assistente.</p>
        </div>
        {!opened ? (
          <button type="button" onClick={() => setOpened(true)}>
            Abrir Meu Assistente
          </button>
        ) : null}
      </div>
      {opened ? (
        <form
          className="assistant-form"
          aria-label="Rascunho do assistente"
          aria-busy={saving || loading}
          onSubmit={save}
        >
          <p className="settings-feedback">
            Salvar cria apenas um rascunho. Não publica nem altera o atendimento atual.
          </p>
          {!settings.canEdit ? <p>Somente o proprietário pode editar este rascunho.</p> : null}
          <fieldset disabled={!settings.canEdit || saving || loading}>
            <legend>Perfil do assistente</legend>
            <label>
              Nome do assistente
              <input
                name="assistantName"
                value={assistantName}
                maxLength={60}
                minLength={1}
                required
                onChange={(event) => {
                  setAssistantName(event.target.value);
                  setNotice('');
                }}
              />
            </label>
            <fieldset className="assistant-personalities">
              <legend>Personalidade</legend>
              {personalities.map((item) => (
                <label key={item.value}>
                  <input
                    type="radio"
                    name="personality"
                    value={item.value}
                    checked={personality === item.value}
                    onChange={() => {
                      setPersonality(item.value);
                      setNotice('');
                    }}
                  />
                  {item.label}
                </label>
              ))}
            </fieldset>
            <label>
              Objetivo do assistente
              <textarea
                name="objectiveText"
                value={objectiveText}
                maxLength={2000}
                minLength={1}
                required
                rows={6}
                aria-describedby="assistant-objective-help assistant-objective-count"
                onChange={(event) => {
                  setObjectiveText(event.target.value);
                  setNotice('');
                }}
              />
            </label>
            <small id="assistant-objective-count">{objectiveText.length}/2000 caracteres</small>
            <p id="assistant-objective-help">
              Escreva seu próprio objetivo ou use uma sugestão como ponto de partida. As sugestões
              são editáveis.
            </p>
            <div className="assistant-suggestions" role="group" aria-label="Sugestões de objetivo">
              {suggestions.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setObjectiveText(item.text);
                    setNotice('');
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </fieldset>
          {error ? (
            <p className="error settings-feedback" role="alert">
              {error}
            </p>
          ) : null}
          {loadError ? (
            <p className="error settings-feedback" role="alert">
              {loadError}
            </p>
          ) : null}
          {notice || saving ? (
            <p className="settings-feedback" role="status">
              {saving ? 'Salvando rascunho…' : notice}
            </p>
          ) : null}
          {conflicted && settings.canEdit ? (
            <button
              className="secondary"
              type="button"
              disabled={loading}
              onClick={() => controller.current && void load(controller.current.signal, true)}
            >
              {loading ? 'Carregando versão…' : 'Revisar versão salva'}
            </button>
          ) : null}
          {reviewed ? (
            <section className="settings-feedback" aria-label="Versão salva">
              <strong>Versão salva · revisão {reviewed.revision}</strong>
              <p>{reviewed.assistantName}</p>
              <p>{personalities.find((item) => item.value === reviewed.personality)?.label}</p>
              <p className="assistant-objective-preview">{reviewed.objectiveText}</p>
            </section>
          ) : null}
          {settings.canEdit ? (
            <button type="submit" disabled={!valid || saving || loading || conflicted}>
              {saving ? 'Salvando…' : 'Salvar rascunho'}
            </button>
          ) : null}
        </form>
      ) : null}
      {opened &&
      settings.canEdit &&
      settings.capabilities?.simulation &&
      settings.draft &&
      !saving &&
      !loading &&
      !conflicted &&
      assistantName.trim() === settings.draft.assistantName &&
      personality === settings.draft.personality &&
      objectiveText.trim() === settings.draft.objectiveText ? (
        <AssistantSimulator
          key={settings.draft.revision}
          revision={settings.draft.revision}
          assistantName={settings.draft.assistantName}
        />
      ) : null}
    </section>
  );
}
