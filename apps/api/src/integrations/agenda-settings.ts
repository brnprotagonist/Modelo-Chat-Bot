import { createHash } from 'node:crypto';
import { AGENDA_TIME_ZONE } from '@pulso/database';
import type { AgendaSettings, AgendaService, AgendaWeeklyHours } from '@pulso/database';

/**
 * O catálogo publicado não tem coluna de id: o item é identificado pelo nome,
 * que é único no snapshot. O id deriva do nome para continuar o mesmo entre
 * leituras e versões enquanto o serviço não for renomeado.
 */
export function agendaCatalogItemId(name: string): string {
  return `svc_${createHash('sha256').update(`SERVICE\n${name}`).digest('hex').slice(0, 16)}`;
}

export type AgendaCatalogService = {
  catalogItemId: string;
  name: string;
};

export type PublishedCatalogItem = {
  kind: 'SERVICE' | 'PRODUCT';
  name: string;
};

/** Serviços que podem ganhar horário: só os itens SERVICE do catálogo ativo. */
export function publishedCatalogServices(
  entries: readonly PublishedCatalogItem[],
): AgendaCatalogService[] {
  return entries
    .filter((entry) => entry.kind === 'SERVICE')
    .map((entry) => ({ catalogItemId: agendaCatalogItemId(entry.name), name: entry.name }));
}

export type AgendaValidationResult =
  { ok: true; settings: AgendaSettings } | { ok: false; fieldErrors: Record<string, string> };

const hhmmPattern = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function minutesOf(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return hours! * 60 + minutes!;
}

function validTime(value: unknown): value is string {
  return typeof value === 'string' && hhmmPattern.test(value);
}

/**
 * Valida e normaliza o corpo de PUT /api/integrations/google-calendar/settings.
 * Função pura: o catálogo publicado entra como parâmetro e o nome do serviço é
 * sempre o do catálogo, nunca o enviado pelo cliente.
 */
export function validateAgendaSettings(
  input: unknown,
  catalog: readonly AgendaCatalogService[],
): AgendaValidationResult {
  if (!isRecord(input)) return { ok: false, fieldErrors: { settings: 'Configuração inválida.' } };

  const fieldErrors: Record<string, string> = {};
  const add = (field: string, message: string) => {
    if (!(field in fieldErrors)) fieldErrors[field] = message;
  };

  if (input.timeZone !== undefined && input.timeZone !== AGENDA_TIME_ZONE) {
    add('timeZone', 'Fuso horário inválido.');
  }

  const pixHoldMinutes = input.pixHoldMinutes;
  if (pixHoldMinutes !== 15 && pixHoldMinutes !== 30 && pixHoldMinutes !== 60) {
    add('pixHoldMinutes', 'Escolha 15, 30 ou 60 minutos.');
  }

  const weeklyHours: AgendaWeeklyHours[] = [];
  if (!Array.isArray(input.weeklyHours)) {
    add('weeklyHours', 'Informe o horário de funcionamento.');
  } else {
    const weekdays = new Set<number>();
    input.weeklyHours.forEach((raw, index) => {
      const prefix = `weeklyHours.${index}`;
      const before = Object.keys(fieldErrors).length;
      if (!isRecord(raw)) {
        add(prefix, 'Horário inválido.');
        return;
      }

      const weekday = raw.weekday;
      if (!isInteger(weekday) || weekday < 0 || weekday > 6) {
        add(`${prefix}.weekday`, 'Dia da semana inválido.');
      } else if (weekdays.has(weekday)) {
        add(`${prefix}.weekday`, 'Dia da semana repetido.');
      } else {
        weekdays.add(weekday);
      }

      const open = validTime(raw.open) ? raw.open : null;
      const close = validTime(raw.close) ? raw.close : null;
      if (!open) add(`${prefix}.open`, 'Horário inválido.');
      if (!close) add(`${prefix}.close`, 'Horário inválido.');
      if (open && close && minutesOf(open) >= minutesOf(close)) {
        add(`${prefix}.close`, 'O fechamento deve ser depois da abertura.');
      }

      const breaks: Array<{ start: string; end: string }> = [];
      if (raw.breaks !== undefined && !Array.isArray(raw.breaks)) {
        add(`${prefix}.breaks`, 'Intervalos inválidos.');
      } else if (Array.isArray(raw.breaks)) {
        raw.breaks.forEach((rawBreak, breakIndex) => {
          const breakPrefix = `${prefix}.breaks.${breakIndex}`;
          if (!isRecord(rawBreak)) {
            add(breakPrefix, 'Intervalo inválido.');
            return;
          }
          const start = validTime(rawBreak.start) ? rawBreak.start : null;
          const end = validTime(rawBreak.end) ? rawBreak.end : null;
          if (!start) add(`${breakPrefix}.start`, 'Horário inválido.');
          if (!end) add(`${breakPrefix}.end`, 'Horário inválido.');
          if (!start || !end) return;
          if (minutesOf(start) >= minutesOf(end)) {
            add(`${breakPrefix}.end`, 'O fim do intervalo deve ser depois do início.');
            return;
          }
          const startMinutes = minutesOf(start);
          const endMinutes = minutesOf(end);
          if (open && close) {
            if (startMinutes < minutesOf(open) || endMinutes > minutesOf(close)) {
              add(
                `${breakPrefix}.${startMinutes < minutesOf(open) ? 'start' : 'end'}`,
                'O intervalo deve ficar dentro do funcionamento.',
              );
              return;
            }
          }
          for (const previous of breaks) {
            if (startMinutes < minutesOf(previous.end) && minutesOf(previous.start) < endMinutes) {
              add(`${breakPrefix}.start`, 'Intervalos não podem se sobrepor.');
              return;
            }
          }
          breaks.push({ start, end });
        });
      }

      if (Object.keys(fieldErrors).length === before) {
        weeklyHours.push({
          weekday: weekday as number,
          open: open!,
          close: close!,
          breaks,
        });
      }
    });
  }

  const services: AgendaService[] = [];
  if (!Array.isArray(input.services)) {
    add('services', 'Informe os serviços.');
  } else {
    const catalogNames = new Map(catalog.map((item) => [item.catalogItemId, item.name]));
    const seen = new Set<string>();
    input.services.forEach((raw, index) => {
      const prefix = `services.${index}`;
      const before = Object.keys(fieldErrors).length;
      if (!isRecord(raw)) {
        add(prefix, 'Serviço inválido.');
        return;
      }

      const catalogItemId = raw.catalogItemId;
      if (typeof catalogItemId !== 'string' || !catalogNames.has(catalogItemId)) {
        add(`${prefix}.catalogItemId`, 'Serviço não encontrado no catálogo publicado.');
      } else if (seen.has(catalogItemId)) {
        add(`${prefix}.catalogItemId`, 'Serviço repetido.');
      } else {
        seen.add(catalogItemId);
      }

      const durationMinutes = raw.durationMinutes;
      if (!isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 720) {
        add(`${prefix}.durationMinutes`, 'A duração deve ser entre 5 e 720 minutos.');
      }

      const capacity = raw.capacity;
      if (!isInteger(capacity) || capacity < 1 || capacity > 50) {
        add(`${prefix}.capacity`, 'A capacidade deve ser entre 1 e 50.');
      }

      if (Object.keys(fieldErrors).length === before) {
        services.push({
          catalogItemId: catalogItemId as string,
          name: catalogNames.get(catalogItemId as string)!,
          durationMinutes: durationMinutes as number,
          capacity: capacity as number,
        });
      }
    });
  }

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return {
    ok: true,
    settings: {
      timeZone: AGENDA_TIME_ZONE,
      pixHoldMinutes: pixHoldMinutes as AgendaSettings['pixHoldMinutes'],
      weeklyHours,
      services,
    },
  };
}

export type AgendaServiceSetting = {
  name: string;
  previousName: string | null;
  scheduled: boolean;
  durationMinutes: number | null;
  capacity: number | null;
};

export type AgendaServiceSettingValidation =
  { ok: true; value: AgendaServiceSetting } | { ok: false; fieldErrors: Record<string, string> };

/**
 * Valida o ajuste de UM serviço vindo do pop-up "Adicionar serviço". O serviço
 * ainda pode estar só no rascunho do catálogo, por isso a identificação é pelo
 * nome (o id deriva dele, como no catálogo publicado) e não há consulta ao
 * catálogo publicado aqui.
 */
export function validateAgendaServiceSetting(input: unknown): AgendaServiceSettingValidation {
  if (!isRecord(input)) return { ok: false, fieldErrors: { setting: 'Configuração inválida.' } };

  const fieldErrors: Record<string, string> = {};
  const add = (field: string, message: string) => {
    if (!(field in fieldErrors)) fieldErrors[field] = message;
  };

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length < 2 || name.length > 100) add('name', 'Informe o nome do serviço.');

  let previousName: string | null = null;
  if (input.previousName !== undefined && input.previousName !== null) {
    if (typeof input.previousName !== 'string' || input.previousName.trim().length > 100) {
      add('previousName', 'Serviço inválido.');
    } else {
      previousName = input.previousName.trim() || null;
    }
  }

  const scheduled = input.scheduled === true;
  if (input.scheduled !== undefined && typeof input.scheduled !== 'boolean') {
    add('scheduled', 'Informe se o serviço precisa de horário.');
  }

  let durationMinutes: number | null = null;
  let capacity: number | null = null;
  if (scheduled && !('scheduled' in fieldErrors)) {
    if (
      !isInteger(input.durationMinutes) ||
      input.durationMinutes < 5 ||
      input.durationMinutes > 720
    ) {
      add('durationMinutes', 'A duração deve ser entre 5 e 720 minutos.');
    } else {
      durationMinutes = input.durationMinutes;
    }
    if (!isInteger(input.capacity) || input.capacity < 1 || input.capacity > 50) {
      add('capacity', 'Clientes por horário deve ser entre 1 e 50.');
    } else {
      capacity = input.capacity;
    }
  }

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return { ok: true, value: { name, previousName, scheduled, durationMinutes, capacity } };
}

/**
 * Insere, atualiza ou remove a linha de um serviço na configuração salva,
 * preservando o restante (prazo do Pix, horários e demais serviços). Renomear
 * troca a linha do nome anterior pela do nome novo.
 */
export function applyAgendaServiceSetting(
  settings: AgendaSettings,
  value: AgendaServiceSetting,
): AgendaSettings {
  const catalogItemId = agendaCatalogItemId(value.name);
  const previousId = value.previousName ? agendaCatalogItemId(value.previousName) : null;
  const services: AgendaService[] = [];
  let placed = false;
  for (const service of settings.services) {
    if (service.catalogItemId === previousId && previousId !== catalogItemId) continue;
    if (service.catalogItemId === catalogItemId) {
      if (value.scheduled && !placed) {
        services.push({
          catalogItemId,
          name: value.name,
          durationMinutes: value.durationMinutes!,
          capacity: value.capacity!,
        });
        placed = true;
      }
      continue;
    }
    services.push(service);
  }
  if (value.scheduled && !placed) {
    services.push({
      catalogItemId,
      name: value.name,
      durationMinutes: value.durationMinutes!,
      capacity: value.capacity!,
    });
  }
  return { ...settings, services };
}

/**
 * PUT completo da agenda: as linhas do catálogo publicado são substituídas
 * pelas enviadas, mas as linhas salvas de serviços ainda só no rascunho ficam
 * intactas, para salvar Horários antes de publicar não apagar a duração e a
 * capacidade marcadas no "Adicionar serviço".
 */
export function preserveDraftOnlyAgendaServices(
  current: AgendaSettings,
  incoming: AgendaSettings,
  catalog: readonly AgendaCatalogService[],
): AgendaSettings {
  const publishedNames = new Set(catalog.map((item) => item.name));
  const incomingIds = new Set(incoming.services.map((service) => service.catalogItemId));
  const draftOnly = current.services.filter(
    (service) => !publishedNames.has(service.name) && !incomingIds.has(service.catalogItemId),
  );
  return { ...incoming, services: [...incoming.services, ...draftOnly] };
}
