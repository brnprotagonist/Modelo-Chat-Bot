import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import {
  disconnectGoogleCalendar,
  disconnectWhatsappNumber,
  isWhatsAppConnectionState,
  loadIntegrations,
  startGoogleCalendarConnection,
  WhatsAppDisconnectError,
  type BusinessHoursDay,
  type CompanyProfile,
  type IntegrationsView,
  type SetupProgress,
  type WhatsAppConnectionState,
  type WhatsAppConnectionView,
  loadCompanyProfile,
  loadSetupProgress,
  saveCompanyProfile,
} from './api.js';
import { ConnectBeforeDialog } from './connect-before.js';
import { AgendaSettingsSection } from './integrations-agenda.js';
import { MetaTasksNotice } from './meta-tasks-notice.js';
import { timeAgo, useNow } from './relative-time.js';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Section,
  Skeleton,
  SkeletonText,
} from './ui/index.js';
import './company-profile.css';

export const profileTabs = [
  { id: 'dados', label: 'Dados' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'integracoes', label: 'Integrações' },
  { id: 'produtos', label: 'Produtos e serviços' },
  { id: 'assistente', label: 'Meu Assistente' },
  { id: 'pagamento', label: 'Pagamento' },
  { id: 'equipe', label: 'Equipe' },
  { id: 'privacidade', label: 'Privacidade' },
  { id: 'assinatura', label: 'Assinatura' },
] as const;

export type ProfileTabId = (typeof profileTabs)[number]['id'];

export function tabFromLocation(): ProfileTabId {
  const fromHash = window.location.hash.slice(1).split('/')[1];
  const fromQuery = new URLSearchParams(window.location.search).get('aba');
  const path = window.location.pathname.replace(/\/+$/, '');
  const value = fromHash || fromQuery || (path === '/conectar' ? 'whatsapp' : undefined);
  return profileTabs.find((tab) => tab.id === value)?.id ?? 'dados';
}

const weekdays = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function weeklyHours(saved: BusinessHoursDay[]): BusinessHoursDay[] {
  return weekdays.map(
    (_, weekday) =>
      saved.find((day) => day.weekday === weekday) ?? {
        weekday,
        open: false,
        opensAt: '08:00',
        closesAt: '18:00',
      },
  );
}

/** Esqueleto de uma aba: as linhas seguem o tamanho real do conteúdo. */
export function ProfileTabSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="profile-skeleton" role="status" aria-label="Carregando">
      <Skeleton width="220px" height="22px" radius="8px" />
      <SkeletonText lines={rows} lineHeight="14px" />
      <Skeleton width="160px" height="40px" radius="10px" />
    </div>
  );
}

/** Feedback de uma aba, dentro do fluxo: nada de cartão em volta. */
function Feedback({ children, tone }: { children: ReactNode; tone: 'error' | 'success' }) {
  return (
    <p className="profile-feedback" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  );
}

function useCompanyProfile() {
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    loadCompanyProfile(controller.signal)
      .then(setProfile)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [attempt]);
  return { profile, setProfile, failed, retry: () => setAttempt((value) => value + 1) };
}

export function CompanyDataTab() {
  const { profile, setProfile, failed, retry } = useCompanyProfile();
  const [hours, setHours] = useState<BusinessHoursDay[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  if (failed) {
    return (
      <ErrorState
        title="Não foi possível carregar os dados da empresa."
        description="Confira sua conexão e tente de novo."
        onRetry={retry}
      />
    );
  }
  if (!profile) return <ProfileTabSkeleton rows={4} />;

  const days = hours ?? weeklyHours(profile.businessHours);
  const changeDay = (weekday: number, change: Partial<BusinessHoursDay>) =>
    setHours(days.map((day) => (day.weekday === weekday ? { ...day, ...change } : day)));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const saved = await saveCompanyProfile({
        name: String(form.get('name') ?? '').trim(),
        address: String(form.get('address') ?? '').trim(),
        phone: String(form.get('phone') ?? '').trim(),
        businessHours: days,
      });
      setProfile(saved);
      setHours(null);
      setNotice('Dados da empresa salvos.');
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message === 'owner_required'
          ? 'Somente o proprietário pode alterar os dados da empresa.'
          : 'Não foi possível salvar os dados. Confira os campos e tente novamente.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="company-data-form profile-form"
      onSubmit={save}
      data-tour="profile-company-data"
    >
      <Section title="Identificação" meta={profile.canEdit ? undefined : 'Somente leitura'}>
        <p className="profile-hint">
          O horário de atendimento só informa. A IA continua respondendo 24 horas.
        </p>
        <fieldset className="profile-fieldset" disabled={!profile.canEdit || saving}>
          <Field
            label="Nome da empresa"
            id="company-name"
            control={(fieldProps) => (
              <input
                {...fieldProps}
                name="name"
                defaultValue={profile.name}
                maxLength={120}
                required
              />
            )}
          />
          <Field
            label="Endereço"
            id="company-address"
            optional
            control={(fieldProps) => (
              <input
                {...fieldProps}
                name="address"
                defaultValue={profile.address}
                maxLength={300}
              />
            )}
          />
          <Field
            label="Telefone"
            id="company-phone"
            optional
            control={(fieldProps) => (
              <input
                {...fieldProps}
                name="phone"
                type="tel"
                defaultValue={profile.phone}
                maxLength={40}
              />
            )}
          />
        </fieldset>
      </Section>

      <Section title="Horário de atendimento">
        <fieldset
          className="profile-fieldset"
          disabled={!profile.canEdit || saving}
          data-tour="profile-hours"
        >
          <ul className="business-hours">
            {days.map((day) => (
              <li key={day.weekday}>
                <label className="business-hours-day">
                  <input
                    type="checkbox"
                    checked={day.open}
                    onChange={(event) => changeDay(day.weekday, { open: event.target.checked })}
                  />
                  {weekdays[day.weekday]}
                </label>
                {day.open ? (
                  <span className="business-hours-range">
                    <input
                      type="time"
                      aria-label={`${weekdays[day.weekday]} abre às`}
                      value={day.opensAt}
                      required
                      onChange={(event) => changeDay(day.weekday, { opensAt: event.target.value })}
                    />
                    <span>até</span>
                    <input
                      type="time"
                      aria-label={`${weekdays[day.weekday]} fecha às`}
                      value={day.closesAt}
                      required
                      onChange={(event) => changeDay(day.weekday, { closesAt: event.target.value })}
                    />
                  </span>
                ) : (
                  <span className="business-hours-closed">Fechado</span>
                )}
              </li>
            ))}
          </ul>
        </fieldset>
      </Section>

      {error ? <Feedback tone="error">{error}</Feedback> : null}
      {notice ? <Feedback tone="success">{notice}</Feedback> : null}
      <div className="profile-form-actions" data-tour="profile-save">
        {profile.canEdit ? (
          <Button variant="primary" type="submit" disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar dados'}
          </Button>
        ) : (
          <p className="profile-hint">Somente o proprietário pode alterar os dados da empresa.</p>
        )}
      </div>
    </form>
  );
}

const connectionErrors: Record<string, string> = {
  subscription_required: 'Assine a Pulso na aba Assinatura para conectar o WhatsApp.',
  reserve_empty: 'Estamos preparando sua conexão, avisaremos em breve.',
  owner_required: 'Somente o proprietário pode conectar o WhatsApp.',
};

const trialEndedConnectionError =
  'Seu teste grátis acabou. A IA e a conexão ficam pausadas até a assinatura.';

type SetupBilling = SetupProgress & {
  billingEnabled: boolean;
  facts: SetupProgress['facts'] & { trial?: { exempt?: boolean } };
};

function connectionErrorMessage(code: string, setup: SetupBilling | null) {
  if (
    code === 'subscription_required' &&
    setup &&
    !setup.billingEnabled &&
    setup.selfService &&
    setup.facts.trial?.exempt !== true
  ) {
    return trialEndedConnectionError;
  }
  return connectionErrors[code];
}

/** O estado vem da mesma resposta de configurações que o rodapé do menu usa. */
export type WhatsAppSummary = { connected: boolean; integrationCount: number };

export type WhatsAppState = WhatsAppConnectionState;

export const whatsappStates: Record<
  WhatsAppConnectionState,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral'; hint: string }
> = {
  connected: {
    label: 'Conectado',
    tone: 'success',
    hint: 'Número verificado pela Meta. A IA atende por ele quando estiver ligada.',
  },
  attention: {
    label: 'Atenção',
    tone: 'warning',
    hint: 'A conexão precisa de atenção. Veja o motivo e o passo para resolver.',
  },
  disconnected: {
    label: 'Desconectado',
    tone: 'danger',
    hint: 'A conexão caiu. Use Reconectar para voltar a atender.',
  },
  never: {
    label: 'Nenhum número conectado',
    tone: 'neutral',
    hint: 'Nenhum número conectado ainda. Use Conectar o WhatsApp para iniciar a conexão com a Meta.',
  },
};

/**
 * Lê o estado real da API. Uma API antiga não manda `state`: nesse caso o
 * estado vem do `status` legado, como manda o contrato.
 */
export function connectionView(
  source: (Partial<WhatsAppConnectionView> & { status?: string }) | null | undefined,
  summary?: WhatsAppSummary | null,
): WhatsAppConnectionView {
  const legacy: WhatsAppConnectionState =
    source?.status === 'disconnected'
      ? 'disconnected'
      : source?.status === 'connected'
        ? 'connected'
        : summary?.integrationCount
          ? 'attention'
          : 'never';
  return {
    state: isWhatsAppConnectionState(source?.state) ? source.state : legacy,
    checkedAt: typeof source?.checkedAt === 'string' ? source.checkedAt : null,
    reason: source?.reason ?? null,
  };
}

export function whatsappState(
  connection: CompanyProfile['whatsapp'],
  summary?: WhatsAppSummary | null,
): WhatsAppState {
  return connectionView(connection, summary).state;
}

export function whatsappNumberLabel(state: WhatsAppState, number: string | null) {
  if (number) return number;
  return state === 'never' ? 'Nenhum número conectado' : 'Ainda não informado pela Meta';
}

/** O primeiro número se conecta; um número que caiu se reconecta. */
export function connectActionLabel(state: WhatsAppState) {
  return state === 'never' ? 'Conectar o WhatsApp' : 'Reconectar';
}

/** Textos da confirmação de troca de número. */
export const swapNumberConfirmation = {
  title: 'Trocar o número do WhatsApp?',
  text: 'A IA para de responder neste número até você conectar o novo. As conversas e os contatos continuam no painel.',
  confirmLabel: 'Desconectar número',
  cancelLabel: 'Cancelar',
};

export const swapNumberKapsoError =
  'Não foi possível desconectar agora. Tente de novo em alguns minutos.';

/**
 * Só o dono troca o número, e só quando há um número conectado. Todo número do
 * produto entra pela conta Kapso da empresa, então "há número" é o mesmo que
 * "conectado pela Kapso".
 */
export function canSwapWhatsappNumber(
  profile: Pick<CompanyProfile, 'canEdit' | 'whatsapp'>,
  summary?: WhatsAppSummary | null,
) {
  const state = whatsappState(profile.whatsapp, summary);
  return (
    profile.canEdit &&
    Boolean(profile.whatsapp.number) &&
    (state === 'connected' || state === 'attention')
  );
}

/** Hora da última checagem em texto curto: "verificado agora", "há 5 min", "há 2h05", "há 3 dias e 0h00". */
export function connectionCheckLabel(checkedAt: string | null, now = Date.now()) {
  if (!checkedAt) return null;
  const time = Date.parse(checkedAt);
  if (Number.isNaN(time)) return null;
  const ago = timeAgo(now - time, { minUnit: 'minute' });
  return ago ? `verificado ${ago}` : 'verificado agora';
}

/** Rótulo e tom do rodapé: a cor nunca é o único sinal, o texto sempre acompanha. */
export function whatsappFooterStatus(view: WhatsAppConnectionView, now = Date.now()) {
  const { label, tone } = whatsappStates[view.state];
  const checked = connectionCheckLabel(view.checkedAt, now);
  return { tone, text: checked ? `${label} · ${checked}` : label };
}

export function WhatsAppTab({ whatsapp }: { whatsapp: WhatsAppSummary }) {
  const { profile, failed, retry } = useCompanyProfile();
  const now = useNow(30_000);
  const [before, setBefore] = useState(false);
  const [swap, setSwap] = useState(false);
  const [error, setError] = useState('');
  const [setupBilling, setSetupBilling] = useState<SetupBilling | null>(null);
  const [setupError, setSetupError] = useState('');
  const [setupAttempt, setSetupAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setSetupError('');
    loadSetupProgress()
      .then((progress) => {
        if (!active) return;
        if (!progress) {
          setSetupError('Não foi possível carregar o status do teste grátis.');
          return;
        }
        setSetupBilling(progress as SetupBilling);
      })
      .catch(() => {
        if (active) setSetupError('Não foi possível carregar o status do teste grátis.');
      });
    return () => {
      active = false;
    };
  }, [setupAttempt]);

  if (failed) {
    return (
      <ErrorState
        title="Não foi possível carregar o status do WhatsApp."
        description="Confira sua conexão e tente de novo."
        onRetry={retry}
      />
    );
  }
  if (!profile) return <ProfileTabSkeleton rows={3} />;

  function openBefore() {
    setError('');
    setBefore(true);
  }

  /**
   * A troca recarrega o painel: a aba e o rodapé leem o mesmo perfil, e só um
   * carregamento novo garante que os dois mostrem "Nenhum número conectado".
   * Uma falha da Kapso fica só na confirmação, com "Tentar de novo".
   */
  async function swapNumber() {
    try {
      await disconnectWhatsappNumber();
    } catch (cause) {
      const code = cause instanceof WhatsAppDisconnectError ? cause.code : 'failed';
      throw new Error(
        code === 'kapso_error'
          ? swapNumberKapsoError
          : code === 'owner_required'
            ? 'Somente o proprietário pode desconectar o número.'
            : 'Não foi possível desconectar o número. Tente de novo.',
        { cause },
      );
    }
    window.location.reload();
  }

  const view = connectionView(profile.whatsapp, whatsapp);
  const { label, tone, hint } = whatsappStates[view.state];
  const checked = connectionCheckLabel(view.checkedAt, now);
  const showProblem = view.state === 'attention' || view.state === 'disconnected';
  const canSwap = canSwapWhatsappNumber(profile, whatsapp);
  return (
    <Section title="Conexão do WhatsApp">
      <dl className="profile-facts">
        <div>
          <dt>Número</dt>
          <dd>{whatsappNumberLabel(view.state, profile.whatsapp.number)}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <Badge tone={tone}>{label}</Badge>
          </dd>
        </div>
        <div>
          <dt>Última verificação</dt>
          <dd data-testid="whatsapp-checked-at">{checked ?? 'Ainda sem verificação'}</dd>
        </div>
      </dl>
      {showProblem ? (
        <div
          className="whatsapp-connection-reason"
          data-testid="whatsapp-connection-reason"
          role="status"
        >
          <strong>{view.reason?.title ?? 'A conexão precisa de atenção.'}</strong>
          {view.reason?.step ? <span>{view.reason.step}</span> : null}
        </div>
      ) : null}
      <p className="profile-hint">{hint}</p>
      {error ? <Feedback tone="error">{error}</Feedback> : null}
      {setupError ? (
        <Feedback tone="error">
          {setupError}{' '}
          <Button variant="ghost" size="sm" onClick={() => setSetupAttempt((n) => n + 1)}>
            Tentar de novo
          </Button>
        </Feedback>
      ) : null}
      <div className="profile-form-actions">
        {profile.canEdit ? (
          <Button variant={view.state === 'connected' ? 'default' : 'primary'} onClick={openBefore}>
            {connectActionLabel(view.state)}
          </Button>
        ) : (
          <p className="profile-hint">Somente o proprietário pode reconectar o WhatsApp.</p>
        )}
        {canSwap ? <Button onClick={() => setSwap(true)}>Trocar número</Button> : null}
      </div>
      <p className="profile-hint whatsapp-card-tip">
        Responder clientes não tem custo na Meta. A Meta só cobra conversas que a empresa inicia, e
        a Pulso não inicia conversas.
      </p>
      {view.state === 'never' ? null : <MetaTasksNotice collapsed />}
      {before ? (
        <ConnectBeforeDialog
          onClose={() => setBefore(false)}
          onError={setError}
          describeError={(code) => connectionErrorMessage(code, setupBilling)}
        />
      ) : null}
      {swap ? (
        <ConfirmDialog
          title={swapNumberConfirmation.title}
          text={swapNumberConfirmation.text}
          confirmLabel={swapNumberConfirmation.confirmLabel}
          cancelLabel={swapNumberConfirmation.cancelLabel}
          tone="danger"
          onConfirm={swapNumber}
          onClose={() => setSwap(false)}
        />
      ) : null}
    </Section>
  );
}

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
      <Section title="Google Agenda" meta={google.connected ? 'Conectado' : 'Desconectado'}>
        <p className="profile-hint">
          A IA consulta horários livres e cria reservas na sua agenda principal; você recebe as
          notificações no celular pelo app do Google Agenda.
        </p>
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
          </>
        ) : google.available ? (
          <div className="profile-form-actions">
            <Button variant="primary" onClick={() => void connect()} disabled={connecting}>
              {connecting ? 'Abrindo o Google…' : 'Conectar'}
            </Button>
          </div>
        ) : (
          <p className="profile-hint">
            A integração com o Google Agenda está indisponível no momento.
          </p>
        )}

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
