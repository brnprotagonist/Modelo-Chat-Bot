import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import {
  type BusinessHoursDay,
  type CompanyProfile,
  type SetupProgress,
  loadCompanyProfile,
  loadSetupProgress,
  requestWhatsAppConnection,
  saveCompanyProfile,
} from './api.js';
import { Badge, Button, ErrorState, Field, Section, Skeleton, SkeletonText } from './ui/index.js';
import './company-profile.css';

export const profileTabs = [
  { id: 'dados', label: 'Dados' },
  { id: 'whatsapp', label: 'WhatsApp' },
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

type SetupBilling = SetupProgress & { billingEnabled: boolean };

function connectionErrorMessage(code: string, setup: SetupBilling | null) {
  if (code === 'subscription_required' && setup && !setup.billingEnabled && setup.selfService) {
    return trialEndedConnectionError;
  }
  return connectionErrors[code];
}

/** O estado vem da mesma resposta de configurações que o rodapé do menu usa. */
export type WhatsAppSummary = { connected: boolean; integrationCount: number };

export type WhatsAppState =
  'not_configured' | 'waiting_verification' | 'connected' | 'disconnected';

export const whatsappStates: Record<
  WhatsAppState,
  { label: string; tone: 'warning' | 'success' | 'danger'; hint: string }
> = {
  not_configured: {
    label: 'WhatsApp não configurado',
    tone: 'warning',
    hint: 'Nenhum número conectado ainda. Use Reconectar para iniciar a conexão com a Meta.',
  },
  waiting_verification: {
    label: 'WhatsApp aguardando verificação',
    tone: 'warning',
    hint: 'A conexão foi registrada. A Meta ainda verifica o número; ele aparece aqui quando a verificação terminar.',
  },
  connected: {
    label: 'WhatsApp conectado',
    tone: 'success',
    hint: 'Número verificado pela Meta. A IA atende por ele quando estiver ligada.',
  },
  disconnected: {
    label: 'WhatsApp desconectado',
    tone: 'danger',
    hint: 'A conexão caiu. Use Reconectar para voltar a atender.',
  },
};

export function whatsappState(
  summary: WhatsAppSummary,
  connection: CompanyProfile['whatsapp'],
): WhatsAppState {
  if (summary.integrationCount === 0) return 'not_configured';
  if (connection.status === 'disconnected') return 'disconnected';
  if (connection.number) return 'connected';
  return 'waiting_verification';
}

export function whatsappNumberLabel(state: WhatsAppState, number: string | null) {
  if (number) return number;
  return state === 'not_configured' ? 'Nenhum número conectado' : 'Ainda não informado pela Meta';
}

export function WhatsAppTab({ whatsapp }: { whatsapp: WhatsAppSummary }) {
  const { profile, failed, retry } = useCompanyProfile();
  const [connecting, setConnecting] = useState(false);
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

  async function reconnect() {
    setConnecting(true);
    setError('');
    const result = await requestWhatsAppConnection().catch(() => ({ error: 'network' }));
    if ('url' in result) {
      window.location.assign(result.url);
      return;
    }
    setError(
      connectionErrorMessage(result.error, setupBilling) ??
        'Não foi possível abrir a conexão. Tente novamente.',
    );
    setConnecting(false);
  }

  const state = whatsappState(whatsapp, profile.whatsapp);
  const { label, tone, hint } = whatsappStates[state];
  return (
    <Section title="Conexão do WhatsApp" meta={label}>
      <dl className="profile-facts">
        <div>
          <dt>Número</dt>
          <dd>{whatsappNumberLabel(state, profile.whatsapp.number)}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <Badge tone={tone}>{label}</Badge>
          </dd>
        </div>
      </dl>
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
          <Button variant="primary" disabled={connecting} onClick={() => void reconnect()}>
            {connecting ? 'Abrindo…' : 'Reconectar'}
          </Button>
        ) : (
          <p className="profile-hint">Somente o proprietário pode reconectar o WhatsApp.</p>
        )}
      </div>
      <p className="profile-hint whatsapp-card-tip">
        Recomendado: cadastre um cartão no Gerenciador do WhatsApp da Meta. Assim o número continua
        enviando mensagens quando passar do limite gratuito.
      </p>
    </Section>
  );
}
