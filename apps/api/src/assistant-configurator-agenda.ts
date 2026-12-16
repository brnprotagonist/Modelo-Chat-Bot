import { z } from 'zod';
import type { AgendaService, AgendaSettings } from '@pulso/database';
import {
  validateAgendaSettings,
  type AgendaCatalogService,
} from './integrations/agenda-settings.js';

const capacityActionSchema = z
  .object({
    catalogItemId: z.string().trim().max(80).nullable().default(null),
    serviceName: z.string().trim().max(200).nullable().default(null),
    capacity: z.number().int().min(0).max(1000).nullable().default(null),
  })
  .strict();

export type AgendaCapacityAction = z.infer<typeof capacityActionSchema>;

export type ConfiguratorAgendaContext = {
  connected: boolean;
  services: AgendaService[];
  catalogServices: AgendaCatalogService[];
};

export type AgendaCapacityOutcome =
  | { kind: 'none' }
  | { kind: 'disconnected' }
  | { kind: 'invalid_capacity' }
  | { kind: 'unknown_service' }
  | { kind: 'ambiguous_service'; names: string[] }
  | { kind: 'missing_duration'; name: string }
  | { kind: 'cannot_save' }
  | { kind: 'saved'; service: AgendaService; settings: AgendaSettings };

export function agendaCapacityFrom(output: unknown): AgendaCapacityAction | null {
  const parsed = z
    .object({ agendaCapacity: capacityActionSchema.nullable().nullish() })
    .passthrough()
    .safeParse(output);
  if (!parsed.success || !parsed.data.agendaCapacity) return null;
  return parsed.data.agendaCapacity;
}

function normalizedName(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function nameMatches(query: string, name: string) {
  const wanted = normalizedName(query);
  const candidate = normalizedName(name);
  if (!wanted || !candidate) return false;
  return candidate === wanted || candidate.includes(wanted) || wanted.includes(candidate);
}

/**
 * Aplica a capacidade pedida pela conversa a um serviço já configurado na
 * agenda. Função pura: sem conexão Google, serviço ambíguo ou fora da agenda,
 * nada é alterado e a resposta orienta o dono.
 */
export function resolveAgendaCapacity(
  action: AgendaCapacityAction,
  context: ConfiguratorAgendaContext,
  settings: AgendaSettings,
): AgendaCapacityOutcome {
  if (!context.connected) return { kind: 'disconnected' };
  const capacity = action.capacity;
  if (capacity === null || !Number.isInteger(capacity) || capacity < 1 || capacity > 50) {
    return { kind: 'invalid_capacity' };
  }
  const byId = action.catalogItemId
    ? settings.services.find((service) => service.catalogItemId === action.catalogItemId)
    : undefined;
  let target = byId;
  if (!target) {
    const query = action.serviceName ?? '';
    const matches = query
      ? settings.services.filter((service) => nameMatches(query, service.name))
      : [];
    if (matches.length > 1) return { kind: 'ambiguous_service', names: matches.map((s) => s.name) };
    target = matches[0];
    if (!target) {
      const inCatalog = query
        ? context.catalogServices.find((service) => nameMatches(query, service.name))
        : undefined;
      return inCatalog
        ? { kind: 'missing_duration', name: inCatalog.name }
        : { kind: 'unknown_service' };
    }
  }
  const validated = validateAgendaSettings(
    {
      ...settings,
      services: settings.services.map((service) =>
        service.catalogItemId === target.catalogItemId ? { ...service, capacity } : service,
      ),
    },
    context.catalogServices,
  );
  if (!validated.ok) return { kind: 'cannot_save' };
  return {
    kind: 'saved',
    service: { ...target, capacity },
    settings: validated.settings,
  };
}

function listNames(names: string[]) {
  return names.join(', ');
}

export function agendaCapacityReply(
  outcome: AgendaCapacityOutcome,
  settings: AgendaSettings,
): string | null {
  switch (outcome.kind) {
    case 'none':
      return null;
    case 'saved':
      return `Clientes por horário de ${outcome.service.name} atualizado para ${outcome.service.capacity}.`;
    case 'disconnected':
      return 'Para configurar a agenda, conecte o Google Agenda em Perfil da empresa > Integrações. Assim que a conexão estiver ativa, eu ajusto os Clientes por horário dos serviços. Nada foi alterado.';
    case 'invalid_capacity':
      return 'Clientes por horário precisa ser um número inteiro de 1 a 50. Nada foi alterado.';
    case 'ambiguous_service':
      return `Mais de um serviço combina com esse nome (${listNames(outcome.names)}). Qual deles devo ajustar? Nada foi alterado.`;
    case 'unknown_service': {
      const names = settings.services.map((service) => service.name);
      return names.length
        ? `Não encontrei esse serviço na agenda. Me diga qual devo ajustar: ${listNames(names)}. Nada foi alterado.`
        : 'A agenda ainda não tem serviços com duração. Marque o serviço em Perfil da empresa > Integrações e informe a duração; depois eu ajusto os Clientes por horário. Nada foi alterado.';
    }
    case 'missing_duration':
      return `${outcome.name} ainda não está na agenda. Marque "Precisa de horário" e informe a duração dele em Perfil da empresa > Integrações; depois eu ajusto os Clientes por horário. Nada foi alterado.`;
    case 'cannot_save':
      return 'Não consegui atualizar os Clientes por horário agora. Confira a agenda em Perfil da empresa > Integrações. Nada foi alterado.';
  }
}
