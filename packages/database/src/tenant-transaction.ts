import type { Pool, PoolClient } from 'pg';
import { setPlatformPrincipal, setTenantPrincipal, type ActorScope } from './principal.js';

/** Identidade atuando dentro de um Tenant, opcionalmente como Operador Pulso em suporte. */
export type TenantActor = {
  authSubject: string;
  tenantId: string;
  scope?: ActorScope;
};

/** Processo interno autorizado pela RLS, sempre limitado a um Tenant quando informado. */
export type TenantWorker =
  | 'ingest'
  | 'sales'
  | 'media'
  | 'notifications'
  | 'lifecycle'
  | 'ai_usage'
  | 'kapso'
  | 'onboarding'
  | 'billing'
  | 'alerts';

export const MEMBERSHIP_PERMISSIONS = [
  'ASSUMIR_CHAT',
  'APROVAR_PAGAMENTOS',
  'VISUALIZAR_ORCAMENTOS',
  'APROVAR_REJEITAR_ORCAMENTOS',
  'GERENCIAR_EQUIPE',
] as const;
export type MembershipPermission = (typeof MEMBERSHIP_PERMISSIONS)[number];

export type MembershipAccess = {
  role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN';
  tenantActive: boolean;
  permissions: MembershipPermission[];
};

/**
 * Resolve o Membership do ator já sob o principal da transação.
 * Devolve `null` quando não há Membership ativo nem autoridade de Operador Pulso.
 */
export async function readMembershipAccess(
  client: PoolClient,
  actor: TenantActor,
): Promise<MembershipAccess | null> {
  if ((actor.scope ?? 'TENANT') === 'PLATFORM_SUPPORT') {
    const platform = await client.query<{ allowed: boolean }>(
      `SELECT app_is_platform_admin() AS allowed`,
    );
    if (platform.rows[0]?.allowed !== true) return null;
    const tenant = await client.query<{ active: boolean }>(
      `SELECT operational_status = 'ACTIVE' AS active FROM tenants WHERE id = $1`,
      [actor.tenantId],
    );
    return {
      role: 'PLATFORM_ADMIN',
      tenantActive: tenant.rows[0]?.active === true,
      permissions: [...MEMBERSHIP_PERMISSIONS],
    };
  }

  const membership = await client.query<{ role: 'OWNER' | 'MEMBER'; tenant_active: boolean }>(
    `SELECT memberships.role, tenants.operational_status = 'ACTIVE' AS tenant_active
     FROM memberships
     JOIN tenants ON tenants.id = memberships.tenant_id
     WHERE memberships.tenant_id = $1 AND memberships.auth_subject = $2 AND memberships.is_active`,
    [actor.tenantId, actor.authSubject],
  );
  const row = membership.rows[0];
  if (!row) return null;
  const permissions = await client.query<{ permission: MembershipPermission }>(
    `SELECT permission FROM membership_permissions
     WHERE tenant_id = $1 AND auth_subject = $2 AND is_active
     ORDER BY permission`,
    [actor.tenantId, actor.authSubject],
  );
  return {
    role: row.role,
    tenantActive: row.tenant_active,
    permissions: permissions.rows.map((item) => item.permission),
  };
}

/** Proprietário do Tenant ou Operador Pulso; único ponto de checagem de papel. */
export async function isOwner(client: PoolClient, actor: TenantActor): Promise<boolean> {
  const access = await readMembershipAccess(client, actor);
  return access?.role === 'PLATFORM_ADMIN' || access?.role === 'OWNER';
}

/** Permissão explícita do Membership, concedida também ao Proprietário e ao Operador Pulso. */
export async function hasPermission(
  client: PoolClient,
  actor: TenantActor,
  required: MembershipPermission | readonly MembershipPermission[],
): Promise<boolean> {
  const access = await readMembershipAccess(client, actor);
  if (!access) return false;
  if (access.role === 'PLATFORM_ADMIN' || access.role === 'OWNER') return true;
  const wanted = typeof required === 'string' ? [required] : required;
  return wanted.some((permission) => access.permissions.includes(permission));
}

export type TenantTransaction = {
  /** Identidade autenticada antes da escolha do Tenant (ex.: listar Memberships). */
  asIdentity<T>(authSubject: string, fn: (client: PoolClient) => Promise<T>): Promise<T>;
  /** Ator do Tenant ou Operador Pulso em suporte, com o principal fixado na transação. */
  asTenantActor<T>(actor: TenantActor, fn: (client: PoolClient) => Promise<T>): Promise<T>;
  /** Operador Pulso sem Tenant (catálogo da plataforma). */
  asPulsoOperator<T>(authSubject: string, fn: (client: PoolClient) => Promise<T>): Promise<T>;
  /** Operador Pulso atuando num Tenant selecionado, sempre sob a RLS de suporte. */
  asPulsoSupport<T>(
    authSubject: string,
    tenantId: string,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T>;
  /** Portador de um convite, antes de existir identidade ou Membership. */
  asInvitationToken<T>(tokenSha256: string, fn: (client: PoolClient) => Promise<T>): Promise<T>;
  /** Identidade aceitando um convite, sem Tenant escolhido. */
  asInvitationAcceptance<T>(
    tokenSha256: string,
    identity: { authSubject: string; email: string },
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T>;
  /** Worker interno; sem tenantId só a RLS global do worker se aplica. */
  asWorker<T>(
    worker: TenantWorker,
    tenantId: string | null,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T>;
  /** Webhook da Cloud API identificado pelo phone_number_id, antes de resolver o Tenant. */
  asWebhookPhoneNumber<T>(
    phoneNumberId: string,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T>;
  /** Principal legado `app.operator` usado pelo bootstrap da plataforma e pela publicação de Playbook. */
  asLegacyPulsoOperator<T>(
    authSubject: string | null,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T>;
  /** Preparação privilegiada (migrations e bootstrap) sem principal de Tenant, só na conexão administrativa. */
  asDatabaseSetup<T>(fn: (client: PoolClient) => Promise<T>): Promise<T>;
};

/** Configuração local da transação, aplicada com `set_config(name, value, true)`. */
type TransactionSetting = readonly [name: string, value: string];

/**
 * Abre a transação e aplica as configurações locais numa única ida ao banco.
 *
 * Cada ida ao Neon custa centenas de milissegundos em produção; `BEGIN` e cada
 * `set_config` separados somavam até três idas por transação. A consulta simples
 * com várias instruções não aceita parâmetros, então os valores entram como
 * literais escapados pelo próprio driver.
 */
function beginStatement(client: PoolClient, settings: readonly TransactionSetting[]) {
  if (settings.length === 0) return 'BEGIN';
  const calls = settings
    .map(
      ([name, value]) =>
        `set_config(${client.escapeLiteral(name)}, ${client.escapeLiteral(value)}, true)`,
    )
    .join(', ');
  return `BEGIN; SELECT ${calls}`;
}

export function createTenantTransaction(pool: Pool): TenantTransaction {
  async function run<T>(
    configure: ((client: PoolClient) => Promise<void>) | readonly TransactionSetting[],
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      if (typeof configure === 'function') {
        await client.query('BEGIN');
        await configure(client);
      } else {
        await client.query(beginStatement(client, configure));
      }
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    asIdentity(authSubject, fn) {
      return run(async (client) => {
        await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
      }, fn);
    },
    asTenantActor(actor, fn) {
      return run(
        (client) =>
          setTenantPrincipal(client, actor.authSubject, actor.tenantId, actor.scope ?? 'TENANT'),
        fn,
      );
    },
    asPulsoOperator(authSubject, fn) {
      return run((client) => setPlatformPrincipal(client, authSubject), fn);
    },
    asPulsoSupport(authSubject, tenantId, fn) {
      return run(
        (client) => setTenantPrincipal(client, authSubject, tenantId, 'PLATFORM_SUPPORT'),
        fn,
      );
    },
    asInvitationToken(tokenSha256, fn) {
      return run(async (client) => {
        await client.query(`SELECT set_config('app.invite_token_sha256', $1, true)`, [tokenSha256]);
      }, fn);
    },
    asInvitationAcceptance(tokenSha256, identity, fn) {
      return run(async (client) => {
        await client.query(`SELECT set_config('app.invite_token_sha256', $1, true)`, [tokenSha256]);
        await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [
          identity.authSubject,
        ]);
        await client.query(`SELECT set_config('app.auth_email', $1, true)`, [
          identity.email.trim().toLowerCase(),
        ]);
      }, fn);
    },
    asWorker(worker, tenantId, fn) {
      return run(
        tenantId === null
          ? [['app.worker', worker]]
          : [
              ['app.worker', worker],
              ['app.tenant_id', tenantId],
            ],
        fn,
      );
    },
    asWebhookPhoneNumber(phoneNumberId, fn) {
      return run([['app.phone_number_id', phoneNumberId]], fn);
    },
    asLegacyPulsoOperator(authSubject, fn) {
      return run(async (client) => {
        if (authSubject !== null) {
          await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
        }
        await client.query(`SELECT set_config('app.operator', 'pulso', true)`);
      }, fn);
    },
    asDatabaseSetup(fn) {
      return run(async () => {}, fn);
    },
  };
}
