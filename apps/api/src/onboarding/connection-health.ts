import type { createDatabase, WhatsappHealthProbeTarget } from '@pulso/database';
import type { KapsoClient } from '../kapso/client.js';
import { decryptSecret } from '../kapso/crypto.js';
import {
  classifyPhoneHealth,
  classifyProbeFailure,
  type HealthProbeLimiter,
  type PhoneHealthClassification,
} from '../kapso/health.js';

type Database = ReturnType<typeof createDatabase>;

export type IntegrationHealthProbeDeps = {
  database: Database;
  client: KapsoClient;
  encryptionKey: Buffer;
  /** Um limitador por processo, compartilhado por tudo que sonda a Kapso. */
  limiter: HealthProbeLimiter;
};

export type IntegrationHealthProbeTarget = {
  tenantId: string;
  /** Chave da integração: `whatsapp_integrations.phone_number_id`. */
  integrationId: string;
  phoneNumberId: string;
  /** Chave do projeto Kapso, usada para limitar a taxa da sonda. */
  kapsoProjectId: string;
};

/**
 * Alvo da varredura de saúde. Linhas sem conta Kapso ou sem número da Kapso
 * não têm como ser sondadas e ficam de fora.
 */
export function healthProbeTargetFromIntegration(
  target: WhatsappHealthProbeTarget,
): IntegrationHealthProbeTarget | null {
  if (!target.phoneNumberId || !target.kapsoProjectId) return null;
  return {
    tenantId: target.tenantId,
    integrationId: target.integrationId,
    phoneNumberId: target.phoneNumberId,
    kapsoProjectId: target.kapsoProjectId,
  };
}

/**
 * Sonda a saúde real do número na Kapso e grava o resultado na integração. Um
 * probe saudável não revive um número que um evento marcou como caído: o banco
 * só limpa `disconnected_at` num evento de reconexão. Falha da própria sonda
 * vira `attention`/`probe_error`, nunca queda.
 */
export async function probeIntegrationHealth(
  deps: IntegrationHealthProbeDeps,
  target: IntegrationHealthProbeTarget,
): Promise<PhoneHealthClassification> {
  const account = await deps.database.getKapsoAccountByProjectId(target.kapsoProjectId);
  if (!account) return { status: 'attention', reasonCode: 'probe_error' };
  const apiKey = decryptSecret(account.apiKeyCiphertext, deps.encryptionKey);

  try {
    const health = await deps.limiter.schedule(target.kapsoProjectId, () =>
      deps.client.getPhoneNumberHealth(apiKey, target.phoneNumberId),
    );
    const classified = classifyPhoneHealth(health);
    await deps.database.recordWhatsappHealth({
      tenantId: target.tenantId,
      integrationId: target.integrationId,
      status: classified.status,
      checks: health,
      checkedAt: new Date(),
      reasonCode: classified.reasonCode,
    });
    return classified;
  } catch (error) {
    const failure = classifyProbeFailure(error);
    if (failure.retryAfterSeconds !== null) {
      deps.limiter.backoff(target.kapsoProjectId, failure.retryAfterSeconds);
    }
    await deps.database.recordWhatsappHealth({
      tenantId: target.tenantId,
      integrationId: target.integrationId,
      status: failure.status,
      checks: null,
      checkedAt: new Date(),
      reasonCode: failure.reasonCode,
    });
    return { status: failure.status, reasonCode: failure.reasonCode };
  }
}
