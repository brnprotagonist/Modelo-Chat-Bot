import type { PoolClient } from 'pg';
import { missingMandatoryAssistantQuestions } from './setup-assistant.js';
import type { TenantTransaction } from './tenant-transaction.js';

export type CompanyCatalogEntry = {
  kind: 'SERVICE' | 'PRODUCT';
  name: string;
  priceCents: number | null;
  chargedBy: string;
  currency?: 'BRL' | undefined;
  scope?: string | undefined;
  durationDays?: number | null | undefined;
};

const legacyUnitChargedBy: Record<string, string> = {
  SESSION: 'por sessão',
  UNIT: 'por unidade',
  COURSE: 'por curso completo',
};

/**
 * Leitura de item de catálogo persistido: versão publicada antiga guarda o
 * enum `unit` em vez de `chargedBy` e não é reescrita (registro imutável).
 * Um item com `unit` e sem `chargedBy` ganha a base correspondente e perde
 * a chave antiga; quem já tem `chargedBy` o mantém.
 */
export function normalizeCatalogEntry<T extends object>(entry: T): T & CompanyCatalogEntry {
  const raw = entry as Record<string, unknown>;
  const { unit, chargedBy, ...rest } = raw;
  const basis =
    typeof chargedBy === 'string'
      ? chargedBy
      : typeof unit === 'string'
        ? (legacyUnitChargedBy[unit] ?? '')
        : '';
  return { ...rest, chargedBy: basis } as T & CompanyCatalogEntry;
}

export function normalizeCatalogEntries<T extends object>(
  entries: readonly T[] | null | undefined,
): Array<T & CompanyCatalogEntry> {
  return (entries ?? []).map((entry) => normalizeCatalogEntry(entry));
}

export function normalizeCompanyConfiguration<T extends object>(
  configuration: T | null | undefined,
): (T & { catalogEntries: CompanyCatalogEntry[] }) | null | undefined {
  if (!configuration || typeof configuration !== 'object') return configuration;
  const raw = configuration as { catalogEntries?: unknown };
  if (!Array.isArray(raw.catalogEntries))
    return configuration as T & { catalogEntries: CompanyCatalogEntry[] };
  return {
    ...configuration,
    catalogEntries: normalizeCatalogEntries(raw.catalogEntries as object[]),
  };
}
/** Resposta da pergunta obrigatória de desconto; `null` enquanto não respondida. */
export type DiscountPolicy = { offered: boolean; maxPercentPix: number | null };
/** Resposta da pergunta obrigatória de parcelamento; `null` enquanto não respondida. */
export type InstallmentsPolicy = {
  offered: boolean;
  maxInstallments: number | null;
  withInterest: boolean | null;
};
/** Resposta da pergunta obrigatória de sinal/entrada; `null` enquanto não respondida. */
export type DepositPolicy = { required: boolean; percent: number | null };

/**
 * Política comercial do Meu Assistente. Cada pergunta obrigatória tem seu
 * próprio objeto: `null` significa pergunta em aberto. A IA só lê a política
 * publicada; o valor nunca é inventado pela conversa do cliente.
 */
export type CommercialPolicy = {
  discount: DiscountPolicy | null;
  installments: InstallmentsPolicy | null;
  deposit: DepositPolicy | null;
};

export type CompanyConfiguration = {
  businessSummary: string;
  pricingPolicy: 'PENDING' | 'QUOTE_REQUIRED' | 'FIXED';
  requiredCustomerData: string;
  handoffRules: string;
  catalogEntries: CompanyCatalogEntry[];
  commercialPolicy?: CommercialPolicy | null | undefined;
  configuratorRevision?: number | null | undefined;
};

export type AssistantDraftInput = {
  assistantName: string;
  personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
  objectiveText: string;
  instructionsText?: string | undefined;
  companyConfiguration?: CompanyConfiguration | null | undefined;
  revision: number;
};

export type AssistantDraft = AssistantDraftInput & {
  companyConfiguration: CompanyConfiguration | null;
  updatedAt: Date;
  state: 'DRAFT';
};
export type PublishedAssistantProfile = Omit<AssistantDraftInput, 'revision'> & {
  version: number;
  draftRevision: number;
  publishedAt: Date;
  /** Display name of the publisher; "Equipe" when the identity is no longer readable. */
  publishedBy: string;
};

const fields = `assistant_name AS "assistantName", personality,
  objective_text AS "objectiveText", instructions_text AS "instructionsText", company_configuration AS "companyConfiguration", revision, updated_at AS "updatedAt", state`;

export function createAssistantStore(transactions: TenantTransaction) {
  async function hasIntegratedPublishedProfile(client: PoolClient, tenantId: string) {
    const result = await client.query(
      `SELECT 1 FROM assistant_profile_active a
      JOIN assistant_profile_versions p ON p.tenant_id=a.tenant_id AND p.version=a.version
      WHERE a.tenant_id=$1 AND p.company_configuration IS NOT NULL`,
      [tenantId],
    );
    return result.rowCount === 1;
  }
  return {
    async getPublishedAssistantProfile(authSubject: string, tenantId: string) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const member = await client.query(
          `SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
           WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active
           AND t.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (member.rowCount !== 1) return { status: 'forbidden' as const };
        // A publisher can be another active member of this tenant. The team-read
        // policy on admin_identities needs this flag, and the tenant principal keeps
        // the join restricted to identities that belong to the current tenant.
        await client.query(`SELECT set_config('app.team_manager', 'true', true)`);
        const active = await client.query<{ version: number }>(
          `SELECT version FROM assistant_profile_active WHERE tenant_id=$1`,
          [tenantId],
        );
        const history = await client.query<PublishedAssistantProfile>(
          `SELECT p.version,p.draft_revision AS "draftRevision",p.assistant_name AS "assistantName",
           p.personality,p.objective_text AS "objectiveText",p.instructions_text AS "instructionsText",
           p.company_configuration AS "companyConfiguration",p.published_at AS "publishedAt",
           COALESCE(NULLIF(btrim(i.display_name),''),'Equipe') AS "publishedBy"
           FROM assistant_profile_versions p
           LEFT JOIN admin_identities i ON i.auth_subject=p.published_by_auth_subject
           WHERE p.tenant_id=$1 ORDER BY p.version DESC LIMIT 30`,
          [tenantId],
        );
        const normalizedHistory = history.rows.map((row) => ({
          ...row,
          companyConfiguration: normalizeCompanyConfiguration(row.companyConfiguration),
        }));
        return {
          status: 'ok' as const,
          version: active.rows[0]?.version ?? 0,
          profile: normalizedHistory.find((row) => row.version === active.rows[0]?.version) ?? null,
          history: normalizedHistory,
        };
      });
    },
    async publishAssistantProfile(
      authSubject: string,
      tenantId: string,
      expectedVersion: number,
      draftRevision: number | null,
      restoreVersion: number | null,
      correlationId: string | null,
      configuratorRevision?: number,
    ) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const owner = await client.query(
          `SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
           WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active AND m.role='OWNER'
           AND t.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (owner.rowCount !== 1) return { status: 'forbidden' as const };
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [tenantId]);
        if (configuratorRevision !== undefined) {
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
            tenantId + ':configurator',
          ]);
          const session = await client.query<{ revision: number }>(
            'SELECT revision FROM assistant_configurator_sessions WHERE tenant_id=$1',
            [tenantId],
          );
          if (session.rows[0]?.revision !== configuratorRevision)
            return { status: 'conflict' as const };
        }
        const active = await client.query<{ version: number }>(
          `SELECT version FROM assistant_profile_active WHERE tenant_id=$1`,
          [tenantId],
        );
        if ((active.rows[0]?.version ?? 0) !== expectedVersion)
          return { status: 'conflict' as const };
        const source =
          restoreVersion === null
            ? await client.query<AssistantDraft>(
                `SELECT ${fields} FROM assistant_drafts WHERE tenant_id=$1 AND revision=$2`,
                [tenantId, draftRevision],
              )
            : await client.query<AssistantDraft>(
                `SELECT assistant_name AS "assistantName",personality,objective_text AS "objectiveText",
               instructions_text AS "instructionsText",company_configuration AS "companyConfiguration",draft_revision AS revision
               FROM assistant_profile_versions WHERE tenant_id=$1 AND version=$2`,
                [tenantId, restoreVersion],
              );
        const sourceDraft = source.rows[0];
        if (!sourceDraft) return { status: 'conflict' as const };
        const draft: AssistantDraft = {
          ...sourceDraft,
          companyConfiguration:
            normalizeCompanyConfiguration(sourceDraft.companyConfiguration) ?? null,
        };
        if (restoreVersion === null) {
          const tenant = await client.query<{ name: string }>(
            'SELECT name FROM tenants WHERE id=$1',
            [tenantId],
          );
          const missing = missingMandatoryAssistantQuestions({
            companyName: tenant.rows[0]?.name ?? null,
            assistantName: draft.assistantName,
            objectiveText: draft.objectiveText,
            configuration: draft.companyConfiguration,
          });
          if (missing.length) return { status: 'incomplete' as const, missing };
        }
        if (
          (await hasIntegratedPublishedProfile(client, tenantId)) &&
          draft.companyConfiguration === null
        )
          return {
            status: 'conflict' as const,
            reason: 'integrated_configuration_requires_joint_publication' as const,
          };
        const savedConfiguratorRevision = draft.companyConfiguration?.configuratorRevision;
        if (restoreVersion === null && savedConfiguratorRevision != null) {
          if (
            configuratorRevision !== undefined &&
            configuratorRevision !== savedConfiguratorRevision
          )
            return { status: 'conflict' as const };
          if (configuratorRevision === undefined) {
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
              tenantId + ':configurator',
            ]);
            const session = await client.query<{ revision: number }>(
              'SELECT revision FROM assistant_configurator_sessions WHERE tenant_id=$1',
              [tenantId],
            );
            if (session.rows[0]?.revision !== savedConfiguratorRevision)
              return { status: 'conflict' as const };
          }
        }
        const version = expectedVersion + 1;
        await client.query(
          `INSERT INTO assistant_profile_versions
           (tenant_id,version,draft_revision,assistant_name,personality,objective_text,instructions_text,company_configuration,published_by_auth_subject)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
          [
            tenantId,
            version,
            draft.revision,
            draft.assistantName,
            draft.personality,
            draft.objectiveText,
            draft.instructionsText ?? '',
            draft.companyConfiguration === null ? null : JSON.stringify(draft.companyConfiguration),
            authSubject,
          ],
        );
        // Both immutable versions and active pointers commit together under the tenant lock.
        let catalogVersion: number | null = null;
        if (draft.companyConfiguration !== null) {
          const catalog = await client.query<{ version: number }>(
            'SELECT version FROM assistant_catalog_active WHERE tenant_id=$1',
            [tenantId],
          );
          catalogVersion = (catalog.rows[0]?.version ?? 0) + 1;
          await client.query(
            `INSERT INTO assistant_catalog_versions (tenant_id,version,entries,published_by_auth_subject)
            VALUES ($1,$2,$3::jsonb,$4)`,
            [
              tenantId,
              catalogVersion,
              JSON.stringify(draft.companyConfiguration.catalogEntries),
              authSubject,
            ],
          );
          await client.query(
            `INSERT INTO assistant_catalog_active (tenant_id,version) VALUES ($1,$2)
            ON CONFLICT (tenant_id) DO UPDATE SET version=EXCLUDED.version,activated_at=now()`,
            [tenantId, catalogVersion],
          );
          await client.query(
            `INSERT INTO audit_events (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
            VALUES ($1,$2,$3,'ASSISTANT_CATALOG',$1,$4)`,
            [
              tenantId,
              authSubject,
              restoreVersion === null
                ? 'ASSISTANT_CATALOG_PUBLISHED'
                : 'ASSISTANT_CATALOG_ROLLED_BACK',
              correlationId,
            ],
          );
        }
        await client.query(
          `INSERT INTO assistant_profile_active (tenant_id,version) VALUES ($1,$2)
           ON CONFLICT (tenant_id) DO UPDATE SET version=EXCLUDED.version,activated_at=now()`,
          [tenantId, version],
        );
        await client.query(
          `INSERT INTO audit_events (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
           VALUES ($1,$2,$3,'ASSISTANT_PROFILE',$1,$4)`,
          [
            tenantId,
            authSubject,
            restoreVersion === null
              ? 'ASSISTANT_PROFILE_PUBLISHED'
              : 'ASSISTANT_PROFILE_ROLLED_BACK',
            correlationId,
          ],
        );
        return { status: 'ok' as const, version, catalogVersion };
      });
    },
    async getAssistantCatalog(authSubject: string, tenantId: string) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const member = await client.query(
          `SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
          WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active
          AND t.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (member.rowCount !== 1) return { status: 'forbidden' as const };
        const result = await client.query<{
          version: number;
          entries: Array<{
            kind: 'SERVICE' | 'PRODUCT';
            name: string;
            priceCents: number | null;
            chargedBy: string;
            scope?: string | undefined;
            durationDays?: number | null | undefined;
          }>;
        }>(
          `SELECT a.version, v.entries FROM assistant_catalog_active a
          JOIN assistant_catalog_versions v ON v.tenant_id=a.tenant_id AND v.version=a.version
          WHERE a.tenant_id=$1`,
          [tenantId],
        );
        const history = await client.query<{
          version: number;
          entries: (typeof result.rows)[number]['entries'];
        }>(
          `SELECT version,entries FROM assistant_catalog_versions
           WHERE tenant_id=$1 ORDER BY version DESC LIMIT 30`,
          [tenantId],
        );
        return {
          status: 'ok' as const,
          version: result.rows[0]?.version ?? 0,
          entries: normalizeCatalogEntries(result.rows[0]?.entries),
          history: history.rows.map((row) => ({
            ...row,
            entries: normalizeCatalogEntries(row.entries),
          })),
        };
      });
    },
    async publishAssistantCatalog(
      authSubject: string,
      tenantId: string,
      expectedVersion: number,
      entries: Array<{
        kind: 'SERVICE' | 'PRODUCT';
        name: string;
        priceCents: number | null;
        chargedBy: string;
        scope?: string | undefined;
        durationDays?: number | null | undefined;
      }>,
      correlationId: string | null,
    ) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const actor = await client.query(
          `SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
            WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active AND m.role='OWNER'
            AND t.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (actor.rowCount !== 1) return { status: 'forbidden' as const };
        // Serialize concurrent publications, including the first one.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [tenantId]);
        if (await hasIntegratedPublishedProfile(client, tenantId))
          return {
            status: 'conflict' as const,
            reason: 'integrated_configuration_requires_joint_publication' as const,
          };
        const current = await client.query<{ version: number }>(
          `SELECT version FROM assistant_catalog_active WHERE tenant_id=$1`,
          [tenantId],
        );
        if ((current.rows[0]?.version ?? 0) !== expectedVersion)
          return { status: 'conflict' as const };
        const version = expectedVersion + 1;
        const normalizedEntries = normalizeCatalogEntries(entries);
        await client.query(
          `INSERT INTO assistant_catalog_versions (tenant_id,version,entries,published_by_auth_subject)
           VALUES ($1,$2,$3::jsonb,$4)`,
          [tenantId, version, JSON.stringify(normalizedEntries), authSubject],
        );
        await client.query(
          `INSERT INTO assistant_catalog_active (tenant_id,version) VALUES ($1,$2)
           ON CONFLICT (tenant_id) DO UPDATE SET version=EXCLUDED.version,activated_at=now()`,
          [tenantId, version],
        );
        await client.query(
          `INSERT INTO audit_events (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
           VALUES ($1,$2,'ASSISTANT_CATALOG_PUBLISHED','ASSISTANT_CATALOG',$1,$3)`,
          [tenantId, authSubject, correlationId],
        );
        return { status: 'ok' as const, version, entries: normalizedEntries };
      });
    },
    async restoreAssistantCatalog(
      authSubject: string,
      tenantId: string,
      expectedVersion: number,
      restoreVersion: number,
      correlationId: string | null,
    ) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const owner = await client.query(
          `SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
           WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active AND m.role='OWNER'
             AND t.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (owner.rowCount !== 1) return { status: 'forbidden' as const };
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [tenantId]);
        if (await hasIntegratedPublishedProfile(client, tenantId))
          return {
            status: 'conflict' as const,
            reason: 'integrated_configuration_requires_joint_publication' as const,
          };
        const active = await client.query<{ version: number }>(
          `SELECT version FROM assistant_catalog_active WHERE tenant_id=$1`,
          [tenantId],
        );
        if ((active.rows[0]?.version ?? 0) !== expectedVersion)
          return { status: 'conflict' as const };
        const original = await client.query<{
          entries: Array<{
            kind: 'SERVICE' | 'PRODUCT';
            name: string;
            priceCents: number | null;
            chargedBy: string;
            scope?: string | undefined;
            durationDays?: number | null | undefined;
          }>;
        }>(`SELECT entries FROM assistant_catalog_versions WHERE tenant_id=$1 AND version=$2`, [
          tenantId,
          restoreVersion,
        ]);
        if (!original.rows[0]) return { status: 'conflict' as const };
        const version = expectedVersion + 1;
        const restoredEntries = normalizeCatalogEntries(original.rows[0].entries);
        await client.query(
          `INSERT INTO assistant_catalog_versions(tenant_id,version,entries,published_by_auth_subject)
           VALUES ($1,$2,$3::jsonb,$4)`,
          [tenantId, version, JSON.stringify(restoredEntries), authSubject],
        );
        await client.query(
          `UPDATE assistant_catalog_active SET version=$2,activated_at=now() WHERE tenant_id=$1`,
          [tenantId, version],
        );
        await client.query(
          `INSERT INTO audit_events(tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
           VALUES ($1,$2,'ASSISTANT_CATALOG_ROLLED_BACK','ASSISTANT_CATALOG',$1,$3)`,
          [tenantId, authSubject, correlationId],
        );
        return { status: 'ok' as const, version, entries: restoredEntries };
      });
    },
    async reserveAssistantSimulation(authSubject: string, tenantId: string, revision: number) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const owner = await client.query(
          `SELECT 1 FROM memberships JOIN tenants ON tenants.id=memberships.tenant_id
          WHERE memberships.tenant_id=$1 AND memberships.auth_subject=$2 AND memberships.is_active AND memberships.role='OWNER'
            AND tenants.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (owner.rowCount !== 1) return { status: 'forbidden' as const };
        const draft = await client.query<AssistantDraft>(
          `SELECT ${fields} FROM assistant_drafts
          WHERE tenant_id=$1 AND revision=$2`,
          [tenantId, revision],
        );
        if (!draft.rows[0]) return { status: 'stale' as const };
        const permission = `EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
          JOIN assistant_drafts d ON d.tenant_id=m.tenant_id
          WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active AND m.role='OWNER'
            AND t.operational_status='ACTIVE' AND d.revision=$3)`;
        const lease = await client.query<{ runId: string; attempts: number }>(
          `INSERT INTO assistant_simulation_usage
          (tenant_id,window_started_at,attempts,active_run,lease_until)
          SELECT $1,date_trunc('hour',now()),1,gen_random_uuid(),now()+interval '2 minutes' WHERE ${permission}
          ON CONFLICT (tenant_id) DO UPDATE SET
            window_started_at=date_trunc('hour',now()),
            attempts=CASE WHEN assistant_simulation_usage.window_started_at < date_trunc('hour',now()) THEN 1 ELSE assistant_simulation_usage.attempts+1 END,
            active_run=EXCLUDED.active_run,lease_until=EXCLUDED.lease_until,updated_at=now()
          WHERE (assistant_simulation_usage.lease_until IS NULL OR assistant_simulation_usage.lease_until < now())
            AND (assistant_simulation_usage.window_started_at < date_trunc('hour',now()) OR assistant_simulation_usage.attempts < 30)
            AND ${permission}
          RETURNING active_run AS "runId",attempts`,
          [tenantId, authSubject, revision],
        );
        if (!lease.rows[0]) return { status: 'limited' as const };
        const playbook = await client.query<{
          version: string;
          contentMarkdown: string;
          sourceRefs: string[];
        }>(
          `SELECT p.version,p.content_markdown AS "contentMarkdown",p.source_refs AS "sourceRefs"
          FROM active_playbooks a JOIN playbook_versions p ON p.tenant_id=a.tenant_id AND p.id=a.playbook_version_id
          WHERE a.tenant_id=$1`,
          [tenantId],
        );
        const catalog = await client.query<{
          version: number;
          entries: Array<{
            kind: 'SERVICE' | 'PRODUCT';
            name: string;
            priceCents: number | null;
            chargedBy: string;
            scope?: string | undefined;
            durationDays?: number | null | undefined;
          }>;
        }>(
          `SELECT a.version,v.entries FROM assistant_catalog_active a
            JOIN assistant_catalog_versions v ON v.tenant_id=a.tenant_id AND v.version=a.version
            WHERE a.tenant_id=$1`,
          [tenantId],
        );
        await client.query(
          `INSERT INTO audit_events (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
          VALUES ($1,$2,'ASSISTANT_SIMULATION_STARTED','ASSISTANT_DRAFT',$1,$3)`,
          [tenantId, authSubject, lease.rows[0].runId],
        );
        const draftRow = draft.rows[0];
        return {
          status: 'ok' as const,
          draft: {
            ...draftRow,
            companyConfiguration:
              normalizeCompanyConfiguration(draftRow.companyConfiguration) ?? null,
          },
          playbook: playbook.rows[0] ?? null,
          catalog: catalog.rows[0]
            ? {
                ...catalog.rows[0],
                entries: normalizeCatalogEntries(catalog.rows[0].entries),
              }
            : null,
          runId: lease.rows[0].runId,
          remaining: 30 - lease.rows[0].attempts,
        };
      });
    },
    async finishAssistantSimulation(
      authSubject: string,
      tenantId: string,
      runId: string,
      outcome: 'SUCCESS' | 'REJECTED' | 'FAILED' | 'STALE',
    ) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const result = await client.query(
          `UPDATE assistant_simulation_usage SET active_run=NULL,lease_until=NULL,
          last_outcome=$4,updated_at=now() WHERE tenant_id=$1 AND active_run=$3
          AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
            WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active AND m.role='OWNER' AND t.operational_status='ACTIVE')`,
          [tenantId, authSubject, runId, outcome],
        );
        if (result.rowCount !== 1) return false;
        await client.query(
          `INSERT INTO audit_events (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
          VALUES ($1,$2,$3,'ASSISTANT_DRAFT',$1,$4)`,
          [tenantId, authSubject, `ASSISTANT_SIMULATION_${outcome}`, runId],
        );
        return true;
      });
    },
    async listAssistantSuggestions(authSubject: string, tenantId: string) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const result = await client.query<{
          id: string;
          instructionsText: string;
          authoredBy: string;
          createdAt: Date;
        }>(
          `SELECT s.id,s.instructions_text AS "instructionsText",
             s.authored_by_auth_subject AS "authoredBy",s.created_at AS "createdAt"
           FROM assistant_guidance_suggestions s
           JOIN memberships m ON m.tenant_id=s.tenant_id AND m.auth_subject=$2
           JOIN tenants t ON t.id=s.tenant_id
           WHERE s.tenant_id=$1 AND m.is_active AND t.operational_status='ACTIVE'
             AND (m.role='OWNER' OR s.authored_by_auth_subject=$2)
           ORDER BY s.created_at DESC,s.id DESC LIMIT 30`,
          [tenantId, authSubject],
        );
        return result.rows;
      });
    },
    async suggestAssistantGuidance(
      authSubject: string,
      tenantId: string,
      instructionsText: string,
      correlationId: string | null,
    ) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const result = await client.query<{ id: string }>(
          `INSERT INTO assistant_guidance_suggestions
           (tenant_id,authored_by_auth_subject,instructions_text)
           SELECT $1,$2,$3 WHERE EXISTS (
             SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
             WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active AND t.operational_status='ACTIVE'
           ) AND (
             SELECT count(*) FROM assistant_guidance_suggestions
             WHERE tenant_id=$1 AND authored_by_auth_subject=$2
               AND created_at >= now()-interval '1 hour'
           ) < 10 RETURNING id`,
          [tenantId, authSubject, instructionsText],
        );
        if (!result.rows[0]) return { status: 'limited' as const };
        await client.query(
          `INSERT INTO audit_events (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
           VALUES ($1,$2,'ASSISTANT_GUIDANCE_SUGGESTED','ASSISTANT_GUIDANCE_SUGGESTION',$3,$4)`,
          [tenantId, authSubject, result.rows[0].id, correlationId],
        );
        return { status: 'ok' as const, id: result.rows[0].id };
      });
    },
    async getAssistantDraft(authSubject: string, tenantId: string) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        const actor = await client.query<{ role: string }>(
          `SELECT memberships.role FROM memberships
          JOIN tenants ON tenants.id=memberships.tenant_id
          WHERE tenant_id=$1 AND auth_subject=$2 AND is_active AND tenants.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (!actor.rows[0]) return { status: 'forbidden' as const, draft: null, canEdit: false };
        const result = await client.query<AssistantDraft>(
          `SELECT ${fields} FROM assistant_drafts WHERE tenant_id=$1`,
          [tenantId],
        );
        const draftRow = result.rows[0] ?? null;
        return {
          status: 'ok' as const,
          draft: draftRow
            ? {
                ...draftRow,
                companyConfiguration:
                  normalizeCompanyConfiguration(draftRow.companyConfiguration) ?? null,
              }
            : null,
          canEdit: actor.rows[0].role === 'OWNER',
        };
      });
    },
    async saveAssistantDraft(
      authSubject: string,
      tenantId: string,
      input: AssistantDraftInput,
      correlationId: string | null = null,
    ) {
      return transactions.asTenantActor({ authSubject, tenantId }, async (client) => {
        // Do not row-lock membership/tenant here: PostgreSQL also applies their
        // UPDATE policies to locking SELECTs, which would deny ordinary owners.
        const actor = await client.query(
          `SELECT 1 FROM memberships
          JOIN tenants ON tenants.id=memberships.tenant_id
          WHERE memberships.tenant_id=$1 AND memberships.auth_subject=$2 AND memberships.is_active AND memberships.role='OWNER'
            AND tenants.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (actor.rowCount !== 1) return { status: 'forbidden' as const };
        // Recheck authority in the actual write statement, even for connections
        // with BYPASSRLS. No changes to membership or tenant policies are needed.
        const ownerAtWrite = `EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
          WHERE m.tenant_id=$1 AND m.auth_subject=$5 AND m.is_active AND m.role='OWNER'
            AND t.operational_status='ACTIVE')`;
        // INSERT revision=0 and UPDATE expected revision use one atomic statement;
        // a concurrent first save cannot overwrite the newly inserted revision.
        const result =
          input.revision === 0
            ? await client.query<AssistantDraft>(
                `INSERT INTO assistant_drafts
              (tenant_id,assistant_name,personality,objective_text,instructions_text,company_configuration,updated_by_auth_subject)
              SELECT $1,$2,$3,$4,COALESCE($6,''),$7::jsonb,$5 WHERE ${ownerAtWrite}
              ON CONFLICT (tenant_id) DO NOTHING RETURNING ${fields}`,
                [
                  tenantId,
                  input.assistantName,
                  input.personality,
                  input.objectiveText,
                  authSubject,
                  input.instructionsText ?? null,
                  input.companyConfiguration == null
                    ? null
                    : JSON.stringify(input.companyConfiguration),
                ],
              )
            : await client.query<AssistantDraft>(
                `UPDATE assistant_drafts
              SET assistant_name=$2,personality=$3,objective_text=$4,instructions_text=COALESCE($7,instructions_text),updated_by_auth_subject=$5,
                company_configuration=CASE WHEN $8::boolean THEN $9::jsonb ELSE company_configuration END,
                revision=revision+1,updated_at=now()
              WHERE tenant_id=$1 AND revision=$6 AND ${ownerAtWrite} RETURNING ${fields}`,
                [
                  tenantId,
                  input.assistantName,
                  input.personality,
                  input.objectiveText,
                  authSubject,
                  input.revision,
                  input.instructionsText ?? null,
                  input.companyConfiguration !== undefined,
                  input.companyConfiguration == null
                    ? null
                    : JSON.stringify(input.companyConfiguration),
                ],
              );
        if (!result.rows[0]) return { status: 'conflict' as const };
        await client.query(
          `INSERT INTO audit_events
          (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
          VALUES ($1,$2,'ASSISTANT_DRAFT_SAVED','ASSISTANT_DRAFT',$1,$3)`,
          [tenantId, authSubject, correlationId],
        );
        const savedRow = result.rows[0];
        return {
          status: 'ok' as const,
          draft: {
            ...savedRow,
            companyConfiguration:
              normalizeCompanyConfiguration(savedRow.companyConfiguration) ?? null,
          },
        };
      });
    },
  };
}
