import type { WhatsAppConnectionState, WhatsappConnectionStateView } from '@pulso/database';
import { describeConnectionReason } from './onboarding/connection-reasons.js';

export type WhatsAppConnectionReason = { code: string; title: string; step: string };

/** Contrato do painel para o estado real do canal (contract-400.md). */
export type WhatsAppConnectionView = {
  state: WhatsAppConnectionState;
  checkedAt: string | null;
  reason: WhatsAppConnectionReason | null;
};

/**
 * Última checagem feita nesta execução, por integração. O probe de 15 min e o
 * probe de abrir o painel gravam aqui antes de decidir se vale escrever no
 * banco: o painel mostra a hora real sem acordar o Neon a cada chamada.
 */
export function createConnectionCheckRegistry() {
  const checked = new Map<string, number>();
  return {
    noteChecked(integrationId: string, at: Date) {
      const time = at.getTime();
      if (time > (checked.get(integrationId) ?? 0)) checked.set(integrationId, time);
    },
    lastCheckedAt(integrationId: string | null): Date | null {
      if (!integrationId) return null;
      const time = checked.get(integrationId);
      return time === undefined ? null : new Date(time);
    },
    forget(integrationId: string) {
      checked.delete(integrationId);
    },
  };
}

export type ConnectionCheckRegistry = ReturnType<typeof createConnectionCheckRegistry>;

/** A hora que o painel mostra: a mais nova entre o banco e a memória do processo. */
export function newestCheck(
  databaseCheckedAt: Date | null,
  memoryCheckedAt: Date | null,
): Date | null {
  if (!databaseCheckedAt) return memoryCheckedAt;
  if (!memoryCheckedAt) return databaseCheckedAt;
  return databaseCheckedAt.getTime() >= memoryCheckedAt.getTime()
    ? databaseCheckedAt
    : memoryCheckedAt;
}

export function whatsAppConnectionReason(
  reasonCode: string | null,
): WhatsAppConnectionReason | null {
  if (!reasonCode) return null;
  return { code: reasonCode, ...describeConnectionReason(reasonCode) };
}

/** Estado + hora + motivo no formato do painel. Motivo só existe em atenção e queda. */
export function whatsAppConnectionView(input: {
  state: WhatsAppConnectionState;
  checkedAt: Date | null;
  reasonCode: string | null;
}): WhatsAppConnectionView {
  const needsReason = input.state === 'attention' || input.state === 'disconnected';
  return {
    state: input.state,
    checkedAt: input.checkedAt ? input.checkedAt.toISOString() : null,
    reason: needsReason ? whatsAppConnectionReason(input.reasonCode ?? 'unknown') : null,
  };
}

/** View da empresa a partir do banco, com a hora da memória quando ela for mais nova. */
export async function readWhatsAppConnection(
  database: { getWhatsappConnectionState(tenantId: string): Promise<WhatsappConnectionStateView> },
  registry: ConnectionCheckRegistry,
  tenantId: string,
): Promise<WhatsAppConnectionView> {
  const connection = await database.getWhatsappConnectionState(tenantId);
  return whatsAppConnectionView({
    state: connection.state,
    checkedAt: newestCheck(connection.checkedAt, registry.lastCheckedAt(connection.integrationId)),
    reasonCode: connection.reasonCode,
  });
}
