import type { AgendaCatalogService, AgendaSettings } from './api.js';

export type IntegracoesSubtabId = 'google' | 'horarios' | 'servicos';

/** Rótulo do painel para a capacidade da agenda: um horário é de um cliente (uma reserva), venham 1 ou 30 pessoas. */
export const clientesPorHorarioLabel = 'Clientes por horário';

export const clientesPorHorarioHelp =
  'Quase sempre 1: quando um cliente reserva, o horário fica ocupado, venha 1 pessoa ou 30. Aumente só se você atende clientes diferentes ao mesmo tempo, como um lava-jato com 3 boxes.';

export const conectarGoogleAgendaLine =
  'Conecte o Google Agenda em Perfil da empresa > Integrações para marcar horários.';

/** Sub-abas de Integrações, na ordem em que o dono as encontra. */
export const integracoesSubtabs: { id: IntegracoesSubtabId; label: string; explanation: string }[] =
  [
    {
      id: 'google',
      label: 'Google Agenda',
      explanation:
        '1. Conecte a agenda do Google onde você quer receber as reservas. 2. A IA marca cada reserva nessa agenda. 3. Você recebe o aviso no celular pelo app do Google Agenda.',
    },
    {
      id: 'horarios',
      label: 'Horários',
      explanation:
        '1. Marque os dias e horários em que você atende. 2. A IA só oferece horários dentro deles.',
    },
    {
      id: 'servicos',
      label: 'Serviços com horário',
      explanation:
        '1. Escolha os serviços que precisam de horário marcado. 2. Informe quanto tempo cada um dura. 3. A IA oferece só horários livres na sua agenda.',
    },
  ];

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

export type Draft = {
  pixHoldMinutes: '15' | '30' | '60';
  services: DraftService[];
  days: DraftDay[];
};

export function newBreak(start = '12:00', end = '13:00'): DraftBreak {
  return { id: globalThis.crypto.randomUUID(), start, end };
}

export function draftFromSettings(
  settings: AgendaSettings,
  catalog: AgendaCatalogService[],
): Draft {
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

export function buildPayload(draft: Draft) {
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
export function mapAgendaFieldErrors(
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

export function updateService(
  draft: Draft,
  catalogItemId: string,
  change: Partial<DraftService>,
): Draft {
  return {
    ...draft,
    services: draft.services.map((service) =>
      service.catalogItemId === catalogItemId ? { ...service, ...change } : service,
    ),
  };
}

export function updateDay(draft: Draft, weekday: number, change: Partial<DraftDay>): Draft {
  return {
    ...draft,
    days: draft.days.map((day) => (day.weekday === weekday ? { ...day, ...change } : day)),
  };
}

export function updateBreak(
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
