import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import {
  AgendaSettingsError,
  loadAgendaSettings,
  saveAgendaSettings,
  type AgendaSettingsView,
} from './api.js';
import {
  buildPayload,
  clientesPorHorarioHelp,
  clientesPorHorarioLabel,
  draftFromSettings,
  integracoesSubtabs,
  mapAgendaFieldErrors,
  newBreak,
  updateBreak,
  updateDay,
  updateService,
  type Draft,
} from './integrations-agenda-model.js';
import { Button, Field, Section, SkeletonText } from './ui/index.js';

const weekdayNames = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const horariosSteps = integracoesSubtabs.find((tab) => tab.id === 'horarios')!.steps;
const servicosSteps = integracoesSubtabs.find((tab) => tab.id === 'servicos')!.steps;

/** Passos da sub-aba de Integrações como lista ordenada, um item por passo. */
export function IntegracoesExplanation({ steps }: { steps: string[] }) {
  return (
    <ol className="profile-hint integracoes-explicacao">
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

function AgendaFeedback({ children, tone }: { children: ReactNode; tone: 'error' | 'success' }) {
  return (
    <p className="profile-feedback" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  );
}

/**
 * Configuração da agenda dentro da aba Integrações (#438). Só é montada com o
 * Google conectado; o backend recusa as rotas sem conexão e esconde a seção.
 */
export function AgendaSettingsSection(props: { horariosActive: boolean; servicosActive: boolean }) {
  const [view, setView] = useState<AgendaSettingsView | null>(null);
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [unmatchedErrors, setUnmatchedErrors] = useState<string[]>([]);
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setFailed(false);
    loadAgendaSettings(controller.signal)
      .then((loaded) => {
        if (!active) return;
        if (!loaded) {
          setHidden(true);
          return;
        }
        setView(loaded);
        setDraft(draftFromSettings(loaded.settings, loaded.catalogServices));
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt]);

  if (hidden) return null;

  if (failed) {
    return (
      <Section title="Agenda">
        <AgendaFeedback tone="error">
          Não foi possível carregar a configuração da agenda.{' '}
          <Button variant="ghost" size="sm" onClick={() => setAttempt((value) => value + 1)}>
            Tentar de novo
          </Button>
        </AgendaFeedback>
      </Section>
    );
  }

  if (!view || !draft) {
    return (
      <Section title="Agenda">
        <div className="profile-skeleton" role="status" aria-label="Carregando a agenda">
          <SkeletonText lines={4} />
        </div>
      </Section>
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setNotice('');
    setFieldErrors({});
    setUnmatchedErrors([]);
    setSaveError('');
    const { settings, serviceRows, dayRows } = buildPayload(draft!);
    try {
      const saved = await saveAgendaSettings(settings);
      setDraft(draftFromSettings(saved, view!.catalogServices));
      setNotice('Agenda salva.');
    } catch (cause) {
      if (cause instanceof AgendaSettingsError && cause.code === 'validation') {
        const mapped = mapAgendaFieldErrors(cause.fieldErrors, serviceRows, dayRows);
        setFieldErrors(mapped.fields);
        setUnmatchedErrors(mapped.unmatched);
      } else if (cause instanceof AgendaSettingsError && cause.code === 'google_not_connected') {
        setHidden(true);
      } else {
        setSaveError('Não foi possível salvar a agenda. Confira os campos e tente novamente.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section title="Agenda">
      {draft.services.length > 0 && !draft.services.some((service) => service.enabled) ? (
        <AgendaFeedback tone="error">
          Nenhum serviço tem horário marcado. Sem isso, a IA não oferece horários aos seus clientes.
          Marque os serviços em Serviços com horário e salve.
        </AgendaFeedback>
      ) : null}
      <form className="profile-form agenda-form" onSubmit={save} noValidate>
        <div
          role="tabpanel"
          id="integracoes-panel-servicos"
          aria-labelledby="integracoes-tab-servicos"
          tabIndex={0}
          hidden={!props.servicosActive}
        >
          <IntegracoesExplanation steps={servicosSteps} />
          <div className="profile-subsection">
            <h3 className="profile-subtitle">Serviços com horário</h3>
            <p className="profile-hint">
              Marque os serviços que precisam de um horário na agenda e informe quanto tempo cada um
              ocupa.
            </p>
            {draft.services.length === 0 ? (
              <p className="profile-hint">
                Publique um serviço no catálogo para configurar os horários da agenda.
              </p>
            ) : (
              <ul className="agenda-list">
                {draft.services.map((service) => (
                  <li
                    className="agenda-service"
                    key={service.catalogItemId}
                    data-testid="agenda-service"
                  >
                    <div className="agenda-service-head">
                      <span className="agenda-service-name">{service.name}</span>
                      <label className="agenda-service-toggle">
                        <input
                          type="checkbox"
                          aria-label={`Precisa de horário para ${service.name}`}
                          checked={service.enabled}
                          disabled={saving}
                          onChange={(event) =>
                            setDraft(
                              updateService(draft, service.catalogItemId, {
                                enabled: event.target.checked,
                              }),
                            )
                          }
                        />
                        Precisa de horário
                      </label>
                    </div>
                    {fieldErrors[`service:${service.catalogItemId}:catalogItemId`] ? (
                      <p className="ui-field-error" role="alert">
                        {fieldErrors[`service:${service.catalogItemId}:catalogItemId`]}
                      </p>
                    ) : null}
                    {service.enabled ? (
                      <div className="agenda-service-fields">
                        <Field
                          label="Duração (min)"
                          id={`agenda-duration-${service.catalogItemId}`}
                          error={fieldErrors[`service:${service.catalogItemId}:durationMinutes`]}
                          control={(props) => (
                            <input
                              {...props}
                              type="number"
                              min={5}
                              max={720}
                              inputMode="numeric"
                              value={service.durationMinutes}
                              disabled={saving}
                              onChange={(event) =>
                                setDraft(
                                  updateService(draft, service.catalogItemId, {
                                    durationMinutes: event.target.value,
                                  }),
                                )
                              }
                            />
                          )}
                        />
                        <Field
                          label={clientesPorHorarioLabel}
                          hint={clientesPorHorarioHelp}
                          id={`agenda-capacity-${service.catalogItemId}`}
                          error={fieldErrors[`service:${service.catalogItemId}:capacity`]}
                          control={(props) => (
                            <input
                              {...props}
                              type="number"
                              min={1}
                              max={50}
                              inputMode="numeric"
                              value={service.capacity}
                              disabled={saving}
                              onChange={(event) =>
                                setDraft(
                                  updateService(draft, service.catalogItemId, {
                                    capacity: event.target.value,
                                  }),
                                )
                              }
                            />
                          )}
                        />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="profile-subsection">
            <h3 className="profile-subtitle">Prazo para o Pix</h3>
            <Field
              label="Prazo"
              hint="A reserva é cancelada se o Pix não for confirmado nesse prazo."
              id="agenda-pix-hold"
              error={fieldErrors.pixHoldMinutes}
              control={(fieldProps) => (
                <select
                  {...fieldProps}
                  value={draft.pixHoldMinutes}
                  disabled={saving}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      pixHoldMinutes: event.target.value as Draft['pixHoldMinutes'],
                    })
                  }
                >
                  <option value="15">15 minutos</option>
                  <option value="30">30 minutos</option>
                  <option value="60">60 minutos</option>
                </select>
              )}
            />
          </div>
        </div>

        <div
          role="tabpanel"
          id="integracoes-panel-horarios"
          aria-labelledby="integracoes-tab-horarios"
          tabIndex={0}
          hidden={!props.horariosActive}
        >
          <IntegracoesExplanation steps={horariosSteps} />
          <div className="profile-subsection">
            <h3 className="profile-subtitle">Horário de funcionamento</h3>
            <ul className="agenda-list">
              {draft.days.map((day) => {
                const name = weekdayNames[day.weekday]!;
                return (
                  <li
                    className={
                      day.open ? 'agenda-weekday' : 'agenda-weekday agenda-weekday--closed'
                    }
                    key={day.weekday}
                    data-testid={`agenda-day-${day.weekday}`}
                  >
                    <div className="agenda-weekday-head">
                      <span className="agenda-weekday-day">
                        <span className="agenda-weekday-name">{name}</span>
                        {day.open ? null : <span className="agenda-closed">Fechado</span>}
                      </span>
                      <label className="agenda-open">
                        <input
                          type="checkbox"
                          aria-label={`${name} aberto`}
                          checked={day.open}
                          disabled={saving}
                          onChange={(event) =>
                            setDraft(updateDay(draft, day.weekday, { open: event.target.checked }))
                          }
                        />
                        Aberto
                      </label>
                    </div>
                    {day.open ? (
                      <div className="agenda-times">
                        <Field
                          label="Abre"
                          id={`agenda-open-${day.weekday}`}
                          error={fieldErrors[`day:${day.weekday}:open`]}
                          control={(props) => (
                            <input
                              {...props}
                              type="time"
                              aria-label={`${name} abre às`}
                              value={day.opensAt}
                              disabled={saving}
                              onChange={(event) =>
                                setDraft(
                                  updateDay(draft, day.weekday, { opensAt: event.target.value }),
                                )
                              }
                            />
                          )}
                        />
                        <Field
                          label="Fecha"
                          id={`agenda-close-${day.weekday}`}
                          error={fieldErrors[`day:${day.weekday}:close`]}
                          control={(props) => (
                            <input
                              {...props}
                              type="time"
                              aria-label={`${name} fecha às`}
                              value={day.closesAt}
                              disabled={saving}
                              onChange={(event) =>
                                setDraft(
                                  updateDay(draft, day.weekday, { closesAt: event.target.value }),
                                )
                              }
                            />
                          )}
                        />
                        <div className="agenda-breaks">
                          {day.breaks.map((item, index) => (
                            <div className="agenda-break" key={item.id}>
                              <Field
                                label="Início"
                                id={`agenda-break-${item.id}-start`}
                                error={fieldErrors[`day:${day.weekday}:break:${index}:start`]}
                                control={(props) => (
                                  <input
                                    {...props}
                                    type="time"
                                    aria-label={`${name} intervalo ${index + 1} início`}
                                    value={item.start}
                                    disabled={saving}
                                    onChange={(event) =>
                                      setDraft(
                                        updateBreak(draft, day.weekday, item.id, {
                                          start: event.target.value,
                                        }),
                                      )
                                    }
                                  />
                                )}
                              />
                              <Field
                                label="Fim"
                                id={`agenda-break-${item.id}-end`}
                                error={fieldErrors[`day:${day.weekday}:break:${index}:end`]}
                                control={(props) => (
                                  <input
                                    {...props}
                                    type="time"
                                    aria-label={`${name} intervalo ${index + 1} fim`}
                                    value={item.end}
                                    disabled={saving}
                                    onChange={(event) =>
                                      setDraft(
                                        updateBreak(draft, day.weekday, item.id, {
                                          end: event.target.value,
                                        }),
                                      )
                                    }
                                  />
                                )}
                              />
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Remover intervalo ${index + 1} de ${name}`}
                                disabled={saving}
                                onClick={() =>
                                  setDraft(
                                    updateDay(draft, day.weekday, {
                                      breaks: day.breaks.filter((entry) => entry.id !== item.id),
                                    }),
                                  )
                                }
                              >
                                Remover
                              </Button>
                            </div>
                          ))}
                          {fieldErrors[`day:${day.weekday}:breaks`] ? (
                            <p className="ui-field-error" role="alert">
                              {fieldErrors[`day:${day.weekday}:breaks`]}
                            </p>
                          ) : null}
                          <div>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={saving}
                              onClick={() =>
                                setDraft(
                                  updateDay(draft, day.weekday, {
                                    breaks: [...day.breaks, newBreak()],
                                  }),
                                )
                              }
                            >
                              Adicionar intervalo
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {saveError ? <AgendaFeedback tone="error">{saveError}</AgendaFeedback> : null}
        {unmatchedErrors.length > 0 ? (
          <AgendaFeedback tone="error">{unmatchedErrors.join(' ')}</AgendaFeedback>
        ) : null}
        {notice ? <AgendaFeedback tone="success">{notice}</AgendaFeedback> : null}
        <div className="profile-form-actions">
          <Button variant="primary" type="submit" disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar agenda'}
          </Button>
        </div>
      </form>
    </Section>
  );
}
