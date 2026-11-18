import { type FormEvent, useEffect, useState } from 'react';
import {
  type BusinessHoursDay,
  type CompanyProfile,
  type SetupProgress,
  loadCompanyProfile,
  loadSetupProgress,
  requestWhatsAppConnection,
  saveCompanyProfile,
} from './api.js';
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

export function ProfileTabList(props: {
  active: ProfileTabId;
  onSelect: (tab: ProfileTabId) => void;
}) {
  return (
    <div className="profile-tabs" role="tablist" aria-label="Abas do Perfil da empresa">
      {profileTabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`profile-tab-${tab.id}`}
          aria-selected={props.active === tab.id}
          className={props.active === tab.id ? 'active' : ''}
          onClick={() => props.onSelect(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function useCompanyProfile() {
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    loadCompanyProfile(controller.signal)
      .then(setProfile)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);
  return { profile, setProfile, failed };
}

export function CompanyDataTab() {
  const { profile, setProfile, failed } = useCompanyProfile();
  const [hours, setHours] = useState<BusinessHoursDay[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  if (failed) {
    return (
      <p className="error settings-feedback" role="alert">
        Não foi possível carregar os dados da empresa.
      </p>
    );
  }
  if (!profile) return <p className="empty-state">Carregando dados da empresa…</p>;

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
    <section className="settings-card" aria-labelledby="company-data-title">
      <div>
        <span className="eyebrow">Dados</span>
        <h2 id="company-data-title">Dados da empresa</h2>
        <p>O horário de atendimento só informa. A IA continua respondendo 24 horas.</p>
      </div>
      {error ? (
        <p className="error settings-feedback" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="settings-feedback" role="status">
          {notice}
        </p>
      ) : null}
      <form className="company-data-form" onSubmit={save}>
        <fieldset disabled={!profile.canEdit || saving}>
          <legend>Identificação</legend>
          <label>
            Nome da empresa
            <input name="name" defaultValue={profile.name} maxLength={120} required />
          </label>
          <label>
            Endereço
            <input name="address" defaultValue={profile.address} maxLength={300} />
          </label>
          <label>
            Telefone
            <input name="phone" type="tel" defaultValue={profile.phone} maxLength={40} />
          </label>
        </fieldset>
        <fieldset disabled={!profile.canEdit || saving}>
          <legend>Horário de atendimento</legend>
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
        {profile.canEdit ? (
          <button type="submit" disabled={saving}>
            Salvar dados
          </button>
        ) : (
          <p>Somente o proprietário pode alterar os dados da empresa.</p>
        )}
      </form>
    </section>
  );
}

const connectionLabels = {
  connected: 'Conectado',
  disconnected: 'Desconectado',
  not_connected: 'Não conectado',
} as const;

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

export function WhatsAppTab() {
  const { profile, failed } = useCompanyProfile();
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
      <p className="error settings-feedback" role="alert">
        Não foi possível carregar o status do WhatsApp.
      </p>
    );
  }
  if (!profile) return <p className="empty-state">Carregando o status do WhatsApp…</p>;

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

  const { status, number } = profile.whatsapp;
  return (
    <section className="settings-card" aria-labelledby="whatsapp-tab-title">
      <div>
        <span className="eyebrow">WhatsApp</span>
        <h2 id="whatsapp-tab-title">Conexão do WhatsApp</h2>
      </div>
      <dl className="whatsapp-status">
        <div>
          <dt>Número</dt>
          <dd>{number ?? 'Nenhum número conectado'}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <span className={`status-chip ${status === 'connected' ? 'info' : 'warning'}`}>
              {connectionLabels[status]}
            </span>
          </dd>
        </div>
      </dl>
      {error ? (
        <p className="error settings-feedback" role="alert">
          {error}
        </p>
      ) : null}
      {setupError ? (
        <p className="error settings-feedback" role="alert">
          {setupError}{' '}
          <button className="secondary" type="button" onClick={() => setSetupAttempt((n) => n + 1)}>
            Tentar de novo
          </button>
        </p>
      ) : null}
      {profile.canEdit ? (
        <button type="button" disabled={connecting} onClick={() => void reconnect()}>
          Reconectar
        </button>
      ) : (
        <p>Somente o proprietário pode reconectar o WhatsApp.</p>
      )}
      <p className="whatsapp-card-tip">
        Recomendado: cadastre um cartão no Gerenciador do WhatsApp da Meta. Assim o número continua
        enviando mensagens quando passar do limite gratuito.
      </p>
    </section>
  );
}
