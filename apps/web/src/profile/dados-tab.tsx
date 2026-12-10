import { type FormEvent, useState } from 'react';
import { saveCompanyProfile, type BusinessHoursDay } from '../api.js';
import { Button, ErrorState, Field, Section } from '../ui/index.js';
import { Feedback, ProfileTabSkeleton, useCompanyProfile } from './shared.js';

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
          <div className="profile-form-grid">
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
          </div>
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
