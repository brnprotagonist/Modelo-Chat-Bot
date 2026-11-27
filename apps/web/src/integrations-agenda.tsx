import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import {
  AgendaSettingsError,
  loadAgendaSettings,
  saveAgendaSettings,
  type AgendaCatalogService,
  type AgendaSettings,
  type AgendaSettingsView,
} from './api.js';
import { Button, Field, Section, SkeletonText } from './ui/index.js';

const weekdayNames = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

/** Segunda primeiro, domingo por último, como o dono pensa a semana de trabalho. */
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];

type DraftService = {
  catalogItemId: string;
  name: string;
  enabled: boolean;
  durationMinutes: string;
  capacity: string;
};

type DraftBreak = { id: string; start: string; end: string };

type DraftDay = {
  weekday: number;
  open: boolean;
  opensAt: string;
  closesAt: string;
  breaks: DraftBreak[];
};

type Draft = {
  pixHoldMinutes: '15' | '30' | '60';
  services: DraftService[];
  days: DraftDay[];
};

function newBreak(start = '12:00', end = '13:00'): DraftBreak {
  return { id: globalThis.crypto.randomUUID(), start, end };
}

function draftFromSettings(settings: AgendaSettings, catalog: AgendaCatalogService[]): Draft {
  return {
    pixHoldMinutes: String(settings.pixHoldMinutes) as Draft['pixHoldMinutes'],
    services: catalog.map((service) => {
      const saved = settings.services.find((item) => item.catalogItemId === service.catalogItemId);
      return {
        catalogItemId: service.catalogItemId,
        name: service.name,
        enabled: saved !== undefined,
        durationMinutes: saved ? String(saved.durationMinutes) : '30',
        capacity: saved ? String(saved.capacity) : '1',
      };
    }),
    days: weekdayOrder.map((weekday) => {
      const saved = settings.weeklyHours.find((day) => day.weekday === weekday);
      return {
        weekday,
        open: saved !== undefined,
        opensAt: saved?.open ?? '08:00',
        closesAt: saved?.close ?? '18:00',
        breaks: saved?.breaks.map((item) => newBreak(item.start, item.end)) ?? [],
      };
    }),
  };
}

/** Campo vazio vira `null` no JSON; o backend devolve o erro do campo. */
function numberValue(value: string) {
  const trimmed = value.trim();
  return trimmed === '' ? Number.NaN : Number(trimmed);
}

function buildPayload(draft: Draft) {
  const serviceRows = new Map<number, DraftService>();
  const services = draft.services
    .filter((service) => service.enabled)
    .map((service, index) => {
      serviceRows.set(index, service);
      return {
        catalogItemId: service.catalogItemId,
        name: service.name,
        durationMinutes: numberValue(service.durationMinutes),
        capacity: numberValue(service.capacity),
      };
    });

  const dayRows = new Map<number, DraftDay>();
  const weeklyHours = draft.days
    .filter((day) => day.open)
    .map((day, index) => {
      dayRows.set(index, day);
      return {
        weekday: day.weekday,
        open: day.opensAt,
        close: day.closesAt,
        breaks: day.breaks.map((item) => ({ start: item.start, end: item.end })),
      };
    });

  const settings: AgendaSettings = {
    timeZone: 'America/Sao_Paulo',
    pixHoldMinutes: Number(draft.pixHoldMinutes) as AgendaSettings['pixHoldMinutes'],
    weeklyHours,
    services,
  };
  return { settings, serviceRows, dayRows };
}

type MappedAgendaErrors = { fields: Record<string, string>; unmatched: string[] };

/**
 * Traduz os caminhos do `PUT` para as linhas que o dono está vendo. O índice do
 * erro é o do array enviado, não o da linha na tela: serviços desmarcados e dias
 * fechados não entram no payload.
 */
function mapAgendaFieldErrors(
  fieldErrors: Record<string, string>,
  serviceRows: Map<number, DraftService>,
  dayRows: Map<number, DraftDay>,
): MappedAgendaErrors {
  const fields: Record<string, string> = {};
  const unmatched: string[] = [];

  for (const [path, message] of Object.entries(fieldErrors)) {
    const service = /^services\.(\d+)\.(durationMinutes|capacity|catalogItemId|name)$/.exec(path);
    if (service) {
      const row = serviceRows.get(Number(service[1]));
      if (row) {
        fields[`service:${row.catalogItemId}:${service[2]}`] = message;
        continue;
      }
    }

    const interval = /^weeklyHours\.(\d+)\.breaks\.(\d+)\.(start|end)$/.exec(path);
    if (interval) {
      const day = dayRows.get(Number(interval[1]));
      if (day) {
        fields[`day:${day.weekday}:break:${interval[2]}:${interval[3]}`] = message;
        continue;
      }
    }

    const weekly = /^weeklyHours\.(\d+)\.(open|close)$/.exec(path);
    if (weekly) {
      const day = dayRows.get(Number(weekly[1]));
      if (day) {
        fields[`day:${day.weekday}:${weekly[2]}`] = message;
        continue;
      }
    }

    const weeklyBreaks = /^weeklyHours\.(\d+)\.breaks$/.exec(path);
    if (weeklyBreaks) {
      const day = dayRows.get(Number(weeklyBreaks[1]));
      if (day) {
        fields[`day:${day.weekday}:breaks`] = message;
        continue;
      }
    }

    if (path === 'pixHoldMinutes' || path === 'timeZone') {
      fields[path] = message;
      continue;
    }

    unmatched.push(message);
  }

  return { fields, unmatched };
}

function updateService(draft: Draft, catalogItemId: string, change: Partial<DraftService>): Draft {
  return {
    ...draft,
    services: draft.services.map((service) =>
      service.catalogItemId === catalogItemId ? { ...service, ...change } : service,
    ),
  };
}

function updateDay(draft: Draft, weekday: number, change: Partial<DraftDay>): Draft {
  return {
    ...draft,
    days: draft.days.map((day) => (day.weekday === weekday ? { ...day, ...change } : day)),
  };
}

function updateBreak(
  draft: Draft,
  weekday: number,
  breakId: string,
  change: Partial<DraftBreak>,
): Draft {
  return updateDay(draft, weekday, {
    breaks: draft.days
      .find((day) => day.weekday === weekday)!
      .breaks.map((item) => (item.id === breakId ? { ...item, ...change } : item)),
  });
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
export function AgendaSettingsSection() {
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
      <form className="profile-form agenda-form" onSubmit={save} noValidate>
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
                        label="Capacidade"
                        hint="Quantos atendimentos ao mesmo tempo"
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
          <h3 className="profile-subtitle">Horário de funcionamento</h3>
          <ul className="agenda-list">
            {draft.days.map((day) => {
              const name = weekdayNames[day.weekday]!;
              return (
                <li
                  className="agenda-weekday"
                  key={day.weekday}
                  data-testid={`agenda-day-${day.weekday}`}
                >
                  <div className="agenda-weekday-head">
                    <span className="agenda-weekday-name">{name}</span>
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
                  ) : (
                    <span className="agenda-closed">Fechado</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="profile-subsection">
          <h3 className="profile-subtitle">Prazo para o Pix</h3>
          <Field
            label="Prazo para o Pix"
            hint="A reserva é cancelada se o Pix não for confirmado nesse prazo."
            id="agenda-pix-hold"
            error={fieldErrors.pixHoldMinutes}
            control={(props) => (
              <select
                {...props}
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
