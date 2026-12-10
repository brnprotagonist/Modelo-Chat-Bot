import { useEffect, useState } from 'react';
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
import { Button, ConfirmDialog, EmptyState, ErrorState, Section } from '../ui/index.js';
import { Feedback, ProfileTabSkeleton } from './shared.js';

type GoogleNotice = 'connected' | 'error' | 'missing_scopes' | null;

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
    <>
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
      {google.connected ? <AgendaSettingsSection /> : null}
    </>
  );
}
