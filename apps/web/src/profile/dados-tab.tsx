import { type FormEvent, useState } from 'react';
import { saveCompanyProfile, type BusinessHoursDay } from '../api.js';
import { Button, ErrorState, Field } from '../ui/index.js';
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
      <section className="perfil-block">
        <div className="perfil-block-head">
          <div>
            <h2>Identificação</h2>
            <p>O horário de atendimento só informa. A IA continua respondendo 24 horas.</p>
          </div>
          {profile.canEdit ? null : <span className="ui-badge">Somente leitura</span>}
        </div>
        <fieldset className="profile-fieldset" disabled={!profile.canEdit || saving}>
          <div className="form-grid">
            <Field
              label="Nome da empresa"
              id="company-name"
              control={(fieldProps) => (
                <input
                  {...fieldProps}
                  className="ui-input"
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
                  className="ui-input"
                  name="address"
                  defaultValue={profile.address}
                  maxLength={300}
                  placeholder="Rua, número, cidade"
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
                  className="ui-input"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  defaultValue={profile.phone}
                  maxLength={40}
                  placeholder="(00) 00000-0000"
                />
              )}
            />
          </div>
        </fieldset>
      </section>

      <section className="perfil-block">
        <div className="perfil-block-head">
          <div>
            <h2>Horário de atendimento</h2>
            <p>A IA usa para responder "vocês abrem sábado?".</p>
          </div>
        </div>
        <fieldset
          className="profile-fieldset"
          disabled={!profile.canEdit || saving}
          data-tour="profile-hours"
        >
          <div className="hours">
            {days.map((day) => (
              <div className="hours-row" key={day.weekday}>
                <strong>{weekdays[day.weekday]}</strong>
                <label className="perfil-switch">
                  <input
                    type="checkbox"
                    aria-label={weekdays[day.weekday]}
                    checked={day.open}
                    onChange={(event) => changeDay(day.weekday, { open: event.target.checked })}
                  />
                  <span className="perfil-switch-track" aria-hidden="true" />
                </label>
                <div className="times">
                  {day.open ? (
                    <>
                      <label className="sr-only" htmlFor={`opens-${day.weekday}`}>
                        {weekdays[day.weekday]} abre às
                      </label>
                      <input
                        className="ui-input tnum"
                        id={`opens-${day.weekday}`}
                        type="time"
                        value={day.opensAt}
                        required
                        onChange={(event) =>
                          changeDay(day.weekday, { opensAt: event.target.value })
                        }
                      />
                      <span>até</span>
                      <label className="sr-only" htmlFor={`closes-${day.weekday}`}>
                        {weekdays[day.weekday]} fecha às
                      </label>
                      <input
                        className="ui-input tnum"
                        id={`closes-${day.weekday}`}
                        type="time"
                        value={day.closesAt}
                        required
                        onChange={(event) =>
                          changeDay(day.weekday, { closesAt: event.target.value })
                        }
                      />
                    </>
                  ) : (
                    <span className="perfil-closed">Fechado</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
      </section>

      {error ? <Feedback tone="error">{error}</Feedback> : null}
      {notice ? <Feedback tone="success">{notice}</Feedback> : null}
      <div className="perfil-save" data-tour="profile-save">
        {profile.canEdit ? (
          <Button variant="primary" type="submit" disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar alterações'}
          </Button>
        ) : (
          <p className="profile-hint">Somente o proprietário pode alterar os dados da empresa.</p>
        )}
      </div>
    </form>
  );
}
