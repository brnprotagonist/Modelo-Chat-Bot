import type { PoolClient } from 'pg';
import type { ActorScope } from './principal.js';
import { readMembershipAccess, type TenantTransaction } from './tenant-transaction.js';

export const TOUR_SCREENS = [
  'hoje',
  'conversas',
  'crm',
  'assistente',
  'assistente/testar',
  'assistente/publicar',
  'perfil',
  'perfil/whatsapp',
] as const;

export type TourScreen = (typeof TOUR_SCREENS)[number];

export function isTourScreen(value: string): value is TourScreen {
  return (TOUR_SCREENS as readonly string[]).includes(value);
}

async function readSeen(
  client: PoolClient,
  tenantId: string,
  authSubject: string,
): Promise<TourScreen[]> {
  const result = await client.query<{ screen: TourScreen }>(
    `SELECT screen FROM tour_views
     WHERE tenant_id = $1 AND auth_subject = $2`,
    [tenantId, authSubject],
  );
  const seen = new Set(result.rows.map((row) => row.screen));
  return TOUR_SCREENS.filter((screen) => seen.has(screen));
}

/**
 * Estado do tour por usuário e tela. A tela só aparece na primeira visita de
 * cada integrante; "Rever o tour" apaga a linha daquela tela.
 */
export function createTourStore(transactions: TenantTransaction) {
  async function run(
    authSubject: string,
    tenantId: string,
    scope: ActorScope,
    fn: (client: PoolClient) => Promise<TourScreen[]>,
  ): Promise<TourScreen[]> {
    if (scope !== 'TENANT') throw new Error('Tour views are limited to tenant members');
    return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
      const access = await readMembershipAccess(client, { authSubject, tenantId, scope });
      if (!access?.tenantActive) throw new Error('Tour views tenant membership was not found');
      return fn(client);
    });
  }

  return {
    listTourViews(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<TourScreen[]> {
      return run(authSubject, tenantId, scope, (client) => readSeen(client, tenantId, authSubject));
    },

    markTourSeen(
      authSubject: string,
      tenantId: string,
      screen: TourScreen,
      scope: ActorScope = 'TENANT',
    ): Promise<TourScreen[]> {
      return run(authSubject, tenantId, scope, async (client) => {
        await client.query(
          `INSERT INTO tour_views (tenant_id, auth_subject, screen)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, auth_subject, screen) DO NOTHING`,
          [tenantId, authSubject, screen],
        );
        return readSeen(client, tenantId, authSubject);
      });
    },

    resetTourView(
      authSubject: string,
      tenantId: string,
      screen: TourScreen,
      scope: ActorScope = 'TENANT',
    ): Promise<TourScreen[]> {
      return run(authSubject, tenantId, scope, async (client) => {
        await client.query(
          `DELETE FROM tour_views
           WHERE tenant_id = $1 AND auth_subject = $2 AND screen = $3`,
          [tenantId, authSubject, screen],
        );
        return readSeen(client, tenantId, authSubject);
      });
    },
  };
}
