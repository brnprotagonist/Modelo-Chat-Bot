import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  disconnectGoogleCalendar,
  loadIntegrations,
  startGoogleCalendarConnection,
  type IntegrationsView,
} from '../api.js';
import {
  GoogleAgendaGuidance,
  GoogleAgendaRevokeHint,
  GoogleAgendaStatus,
} from '../google-agenda-guidance.js';
import { AgendaSettingsSection } from '../integrations-agenda.js';
import { integracoesSubtabs, type IntegracoesSubtabId } from '../integrations-agenda-model.js';
import { nextTabIndex } from '../ui/tabs.js';
import { Button, ConfirmDialog, EmptyState, ErrorState, Section } from '../ui/index.js';
import { Feedback, ProfileTabSkeleton } from './shared.js';

type GoogleNotice = 'connected' | 'error' | 'missing_scopes' | null;

const horariosExplanation = integracoesSubtabs.find((tab) => tab.id === 'horarios')!.explanation;
const servicosExplanation = integracoesSubtabs.find((tab) => tab.id === 'servicos')!.explanation;

function googleNoticeFromLocation(): GoogleNotice {
  const value = new URLSearchParams(window.location.search).get('google');
  return value === 'connected' || value === 'error' || value === 'missing_scopes' ? value : null;
}

function connectedAtLabel(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Aba Integrações. O backend devolve só o estado da conta do Google; o token
 * fica no servidor cifrado e nunca chega ao navegador.
 */
export function IntegrationsTab() {
  const [view, setView] = useState<IntegrationsView | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [notice] = useState<GoogleNotice>(googleNoticeFromLocation);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [subtab, setSubtab] = useState<IntegracoesSubtabId>('google');
  const subtabList = useRef<HTMLDivElement>(null);

  function moveSubtabFocus(event: KeyboardEvent<HTMLButtonElement>, id: IntegracoesSubtabId) {
    const next = nextTabIndex(
      integracoesSubtabs.length,
      integracoesSubtabs.findIndex((tab) => tab.id === id),
      event.key,
    );
    const target = next >= 0 ? integracoesSubtabs[next] : undefined;
    if (!target) return;
    event.preventDefault();
    setSubtab(target.id);
    subtabList.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  useEffect(() => {
    if (!notice) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('google');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [notice]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setFailed(false);
    setForbidden(false);
    loadIntegrations(controller.signal)
      .then((loaded) => {
        if (!active) return;
        if (loaded === null) setForbidden(true);
        else setView(loaded);
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt]);

  if (forbidden) {
    return (
      <EmptyState
        title="Somente o proprietário gerencia as integrações."
        description="Peça ao proprietário para conectar o Google Agenda da empresa."
      />
    );
  }
  if (failed) {
    return (
      <ErrorState
        title="Não foi possível carregar as integrações."
        description="Confira sua conexão e tente de novo."
        onRetry={() => setAttempt((value) => value + 1)}
      />
    );
  }
  if (!view) return <ProfileTabSkeleton rows={3} />;

  const google = view.googleCalendar;
  const connectedAt = connectedAtLabel(google.connectedAt);

  async function connect() {
    setError('');
    setSuccess('');
    setConnecting(true);
    try {
      const result = await startGoogleCalendarConnection();
      if ('url' in result) {
        window.location.assign(result.url);
        return;
      }
      setError(
        result.error === 'google_calendar_unavailable'
          ? 'A integração com o Google Agenda está indisponível no momento.'
          : 'Não foi possível iniciar a conexão com o Google Agenda. Tente de novo.',
      );
    } catch {
      setError('Não foi possível iniciar a conexão com o Google Agenda. Tente de novo.');
    }
    setConnecting(false);
  }

  async function disconnect() {
    setError('');
    setSuccess('');
    try {
      await disconnectGoogleCalendar();
      setSuccess('Google Agenda desconectado.');
      setAttempt((value) => value + 1);
    } catch {
      throw new Error('Não foi possível desconectar o Google Agenda. Tente de novo.');
    }
  }

  return (
    <div className="integracoes-root">
      <div
        className="ui-underline-tabs integracoes-tabs"
        role="tablist"
        aria-label="Integrações"
        aria-orientation="horizontal"
        ref={subtabList}
      >
        {integracoesSubtabs.map((tab) => (
          <button
            key={tab.id}
            className="ui-underline-tab"
            type="button"
            role="tab"
            id={`integracoes-tab-${tab.id}`}
            aria-selected={subtab === tab.id}
            aria-controls={`integracoes-panel-${tab.id}`}
            tabIndex={subtab === tab.id ? 0 : -1}
            onClick={() => setSubtab(tab.id)}
            onKeyDown={(event) => moveSubtabFocus(event, tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id="integracoes-panel-google"
        aria-labelledby="integracoes-tab-google"
        tabIndex={0}
        hidden={subtab !== 'google'}
      >
        <p className="profile-hint integracoes-explicacao">
          {integracoesSubtabs.find((tab) => tab.id === 'google')!.explanation}
        </p>
        <Section
          title="Google Agenda"
          meta={google.available ? (google.connected ? 'Conectado' : 'Desconectado') : undefined}
        >
          {google.available ? <GoogleAgendaStatus connected={google.connected} /> : null}
          {!google.available ? (
            <p className="profile-hint">
              A integração com o Google Agenda está indisponível no momento.
            </p>
          ) : null}
          {notice === 'connected' ? (
            <Feedback tone="success">Google Agenda conectado.</Feedback>
          ) : null}
          {notice === 'missing_scopes' ? (
            <Feedback tone="error">Permita o acesso à agenda para conectar.</Feedback>
          ) : null}
          {notice === 'error' ? (
            <Feedback tone="error">
              Não foi possível conectar o Google Agenda. Tente de novo.
            </Feedback>
          ) : null}
          {error ? <Feedback tone="error">{error}</Feedback> : null}
          {success ? <Feedback tone="success">{success}</Feedback> : null}

          {google.connected ? (
            <>
              <dl className="profile-facts">
                <div>
                  <dt>Conta conectada</dt>
                  <dd>{google.accountEmail ?? 'Não informada'}</dd>
                </div>
                {connectedAt ? (
                  <div>
                    <dt>Conectada em</dt>
                    <dd>{connectedAt}</dd>
                  </div>
                ) : null}
              </dl>
              <div className="profile-form-actions">
                <Button onClick={() => setConfirming(true)}>Desconectar</Button>
              </div>
              <GoogleAgendaRevokeHint />
            </>
          ) : google.available ? (
            <>
              <GoogleAgendaGuidance />
              <div className="profile-form-actions">
                <Button variant="primary" onClick={() => void connect()} disabled={connecting}>
                  {connecting ? 'Abrindo o Google…' : 'Conectar'}
                </Button>
              </div>
            </>
          ) : null}

          {confirming ? (
            <ConfirmDialog
              title="Desconectar o Google Agenda?"
              text="A IA deixa de consultar horários e criar reservas na sua agenda. Você pode conectar de novo quando quiser."
              confirmLabel="Desconectar"
              cancelLabel="Cancelar"
              tone="danger"
              onConfirm={disconnect}
              onClose={() => setConfirming(false)}
            />
          ) : null}
        </Section>
      </div>

      {google.connected ? (
        <div hidden={subtab === 'google'}>
          <AgendaSettingsSection
            horariosActive={subtab !== 'servicos'}
            servicosActive={subtab === 'servicos'}
          />
        </div>
      ) : (
        <>
          <div
            role="tabpanel"
            id="integracoes-panel-horarios"
            aria-labelledby="integracoes-tab-horarios"
            tabIndex={0}
            hidden={subtab !== 'horarios'}
          >
            <p className="profile-hint integracoes-explicacao">{horariosExplanation}</p>
            <p className="profile-hint">
              Conecte o Google Agenda na aba “Google Agenda” para marcar os dias e horários de
              atendimento.
            </p>
          </div>
          <div
            role="tabpanel"
            id="integracoes-panel-servicos"
            aria-labelledby="integracoes-tab-servicos"
            tabIndex={0}
            hidden={subtab !== 'servicos'}
          >
            <p className="profile-hint integracoes-explicacao">{servicosExplanation}</p>
            <p className="profile-hint">
              Conecte o Google Agenda na aba “Google Agenda” para escolher os serviços com horário.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
