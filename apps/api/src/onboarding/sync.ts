import type { createDatabase } from '@pulso/database';
import {
  createMetaCoexistenceConnector,
  decryptCredential,
  type MetaOnboardingConfig,
} from './meta.js';

export async function initiateCompanySynchronization(
  database: ReturnType<typeof createDatabase>,
  config: MetaOnboardingConfig,
  authSubject: string,
  tenantId: string,
) {
  const provider = createMetaCoexistenceConnector(config);
  for (const kind of ['CONTACTS', 'HISTORY'] as const) {
    const claim = await database.claimCompanyDataSync(authSubject, tenantId, kind);
    if (!claim) continue;
    let result: { outcome: 'ACCEPTED' | 'UNCERTAIN' | 'FAILED'; requestId: string | null };
    try {
      const accessToken = decryptCredential(
        claim.ciphertext,
        config.encryptionKey,
        `${tenantId}:${claim.phoneNumberId}`,
      );
      const receipt = await provider.requestDataSync({
        phoneNumberId: claim.phoneNumberId,
        accessToken,
        kind,
      });
      result = { outcome: 'ACCEPTED', requestId: receipt.requestId };
    } catch (error) {
      result = {
        outcome:
          error instanceof Error && error.message === 'sync_request_rejected'
            ? 'FAILED'
            : 'UNCERTAIN',
        requestId: null,
      };
    }
    // Never retry a one-shot request whose provider outcome is unknown.
    await database.completeCompanyDataSync(authSubject, tenantId, {
      ...result,
      kind,
      generation: claim.generation,
    });
  }
}
