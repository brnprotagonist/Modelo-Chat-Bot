import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { setTenantPrincipal } from './principal.js';
import {
  crmConfigurationSchema,
  emptyCrmConfiguration,
  parseCrmValue,
  planCrmAutomation,
  readyCrmConfiguration,
  crmStageFor,
  type CrmConfiguration,
  type CrmValue,
} from './crm-policy.js';
import type { ClaimedSalesJob } from './sales.js';

export class CrmConflictError extends Error {}
export class CrmPermissionError extends Error {}
export class CrmValidationError extends Error {}
const acceptedCrmDecision = z.object({
  commercial_stage: z.string(),
  temperature: z.string(),
  facts_learned: z.array(z.object({ key: z.string(), value: z.string() })),
  proposed_action: z.string().optional(),
  handoff: z.object({ requested: z.boolean() }).optional(),
  missing_required_fields: z.array(z.string()).optional(),
});
export function createCrmStore(pool: Pool) {
  async function transaction<T>(
    user: string,
    tenant: string,
    fn: (client: PoolClient, owner: boolean, edit: boolean) => Promise<T>,
  ): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await setTenantPrincipal(c, user, tenant);
      const r = await c.query<{ role: string; editable: boolean }>(
        `SELECT m.role,
        t.operational_status='ACTIVE' AND (m.role='OWNER' OR EXISTS (
          SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.permission='ASSUMIR_CHAT' AND p.is_active)) AS editable
        FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active`,
        [tenant, user],
      );
      const actor = r.rows[0];
      if (!actor) throw new CrmPermissionError();
      const value = await fn(c, actor.role === 'OWNER' && actor.editable, actor.editable);
      await c.query('COMMIT');
      return value;
    } catch (error) {
      await c.query('ROLLBACK');
      throw error;
    } finally {
      c.release();
    }
  }
  async function configuration(c: PoolClient, tenant: string): Promise<CrmConfiguration> {
    const r = await c.query('SELECT configuration,revision FROM crm_settings WHERE tenant_id=$1', [
      tenant,
    ]);
    return r.rows[0]
      ? crmConfigurationSchema.parse({ ...r.rows[0].configuration, revision: r.rows[0].revision })
      : structuredClone(emptyCrmConfiguration);
  }
  async function members(c: PoolClient, tenant: string) {
    const r = await c.query(
      `SELECT m.auth_subject AS id, COALESCE(i.display_name,i.email) AS name FROM memberships m JOIN admin_identities i ON i.auth_subject=m.auth_subject
      WHERE m.tenant_id=$1 AND m.is_active AND (m.role='OWNER' OR EXISTS(SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.is_active AND p.permission='ASSUMIR_CHAT')) ORDER BY m.auth_subject`,
      [tenant],
    );
    return r.rows;
  }
  async function audit(
    c: PoolClient,
    tenant: string,
    user: string,
    action: string,
    target: string,
  ) {
    await c.query(
      `INSERT INTO audit_events (tenant_id,actor_auth_subject,action,target_type,target_id) VALUES($1,$2,$3,'CRM',$4)`,
      [tenant, user, action, target],
    );
  }
  async function lock(c: PoolClient, tenant: string) {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['crm:' + tenant]);
  }
  return {
    async initializeCrm(user: string, tenant: string) {
      return transaction(user, tenant, async (c, owner) => {
        if (!owner) throw new CrmPermissionError();
        await lock(c, tenant);
        const before = await configuration(c, tenant);
        if (before.pipelines.length) return { configuration: before };
        const defaults = readyCrmConfiguration();
        const next = {
          ...before,
          revision: before.revision + 1,
          pipelines: defaults.pipelines,
          automation: {
            ...before.automation,
            stages: true,
            pipelineId: defaults.automation.pipelineId,
          },
        };
        await c.query(
          `INSERT INTO crm_settings(tenant_id,revision,configuration) VALUES($1,$2,$3::jsonb)
          ON CONFLICT(tenant_id) DO UPDATE SET revision=EXCLUDED.revision,configuration=EXCLUDED.configuration,updated_at=now()`,
          [tenant, next.revision, JSON.stringify(next)],
        );
        // Organize existing open cards from accepted sales state, preserving manual choices.
        const opportunities = await c.query(
          'SELECT id,commercial_stage,temperature,proposed_action FROM opportunities WHERE tenant_id=$1 AND result IS NULL',
          [tenant],
        );
        const states = opportunities.rows.flatMap((o) => {
          const mapped = crmStageFor(next, o.commercial_stage, {
            temperature: o.temperature,
            proposed_action: o.proposed_action,
          });
          return mapped ? [{ id: o.id, ...mapped }] : [];
        });
        if (states.length) {
          await c.query(
            `INSERT INTO crm_opportunity_state(tenant_id,opportunity_id,revision,pipeline_id,stage_id)
            SELECT $1,x.id,1,x."pipelineId",x."stageId" FROM jsonb_to_recordset($2::jsonb) AS x(id uuid,"pipelineId" uuid,"stageId" uuid)
            ON CONFLICT(tenant_id,opportunity_id) DO UPDATE SET revision=crm_opportunity_state.revision+1,
              pipeline_id=EXCLUDED.pipeline_id,stage_id=EXCLUDED.stage_id,updated_at=now()
            WHERE NOT crm_opportunity_state.manual_stage`,
            [tenant, JSON.stringify(states)],
          );
        }
        await audit(c, tenant, user, 'CRM_READY_BOARD_INITIALIZED', tenant);
        return { configuration: next };
      });
    },
    async createCrmDemoCards(user: string, tenant: string, pipelineId: string) {
      return transaction(user, tenant, async (c, owner) => {
        if (!owner) throw new CrmPermissionError();
        await lock(c, tenant);
        const config = await configuration(c, tenant);
        const pipeline = config.pipelines.find((p) => p.id === pipelineId && !p.archived);
        if (!pipeline) throw new CrmValidationError('pipeline_required');
        const prior = await c.query('SELECT pipeline_id FROM crm_demo_cards WHERE tenant_id=$1', [
          tenant,
        ]);
        if (prior.rows.some((row) => row.pipeline_id !== pipelineId))
          throw new CrmConflictError('demo_already_exists');
        const stages = pipeline.stages.filter((s) => !s.archived);
        if (!stages.length) throw new CrmValidationError('active_stage_required');
        const examples = [
          ['Ana · demonstração', 'FRIO', 'Primeiro contato recebido.'],
          ['Bruno · demonstração', 'MORNO', 'Necessidade identificada; confirmar o serviço.'],
          ['Carla · demonstração', 'QUENTE', 'Cliente interessado na proposta.'],
          ['Diego · demonstração', 'QUENTE', 'Cliente esclarecendo condições para contratar.'],
          ['Elisa · demonstração', 'MORNO', 'Aguardando atendimento da equipe.'],
        ];
        for (const [i, example] of examples.entries()) {
          const stage = stages[i % stages.length];
          if (!stage) continue;
          await c.query(
            `INSERT INTO crm_demo_cards(tenant_id,sample_key,name,temperature,next_best_action,pipeline_id,stage_id)
            VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(tenant_id,sample_key) DO NOTHING`,
            [tenant, String(i), ...example, pipeline.id, stage.id],
          );
        }
        await audit(c, tenant, user, 'CRM_DEMO_CREATED', tenant);
        return { created: true };
      });
    },
    async removeCrmDemoCards(user: string, tenant: string) {
      return transaction(user, tenant, async (c, owner) => {
        if (!owner) throw new CrmPermissionError();
        await c.query('DELETE FROM crm_demo_cards WHERE tenant_id=$1', [tenant]);
        await audit(c, tenant, user, 'CRM_DEMO_REMOVED', tenant);
        return { removed: true };
      });
    },
    async moveCrmDemoCard(
      user: string,
      tenant: string,
      id: string,
      input: { revision: number; pipelineId: string | null; stageId: string | null },
    ) {
      return transaction(user, tenant, async (c, _owner, edit) => {
        if (!edit) throw new CrmPermissionError();
        await lock(c, tenant);
        const config = await configuration(c, tenant);
        const pipeline = config.pipelines.find((p) => p.id === input.pipelineId && !p.archived);
        if (!pipeline?.stages.some((s) => s.id === input.stageId && !s.archived))
          throw new CrmValidationError('invalid_stage');
        const r = await c.query(
          `UPDATE crm_demo_cards SET pipeline_id=$3,stage_id=$4,revision=revision+1
          WHERE tenant_id=$1 AND id=$2 AND revision=$5 RETURNING revision,pipeline_id AS "pipelineId",stage_id AS "stageId"`,
          [tenant, id, input.pipelineId, input.stageId, input.revision],
        );
        if (!r.rowCount) throw new CrmConflictError();
        await audit(c, tenant, user, 'CRM_DEMO_MOVED', id);
        return r.rows[0];
      });
    },
    async getCrmRuntimeContext(job: ClaimedSalesJob) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(
          "SELECT set_config('app.worker','sales',true),set_config('app.tenant_id',$1,true)",
          [job.tenantId],
        );
        const config = await configuration(c, job.tenantId);
        const fields = config.automation.fields
          ? config.fields
              .filter((f) => f.aiEnabled && !f.archived)
              .map((f) => ({ key: f.key, name: f.name, type: f.type }))
          : [];
        await c.query('COMMIT');
        return fields;
      } catch (error) {
        await c.query('ROLLBACK');
        throw error;
      } finally {
        c.release();
      }
    },
    async applyCrmAutomation(
      job: Pick<ClaimedSalesJob, 'id' | 'tenantId' | 'generation'>,
    ): Promise<boolean> {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(
          "SELECT set_config('app.worker','sales',true),set_config('app.tenant_id',$1,true)",
          [job.tenantId],
        );
        await lock(c, job.tenantId);
        const eventKey = job.id + ':' + job.generation;
        const prior = await c.query(
          "SELECT decision,contact_id,payload FROM crm_automation_events WHERE tenant_id=$1 AND event_key=$2 AND status='PENDING' FOR UPDATE",
          [job.tenantId, eventKey],
        );
        if (!prior.rowCount) {
          await c.query('COMMIT');
          return false;
        }
        const parsed = acceptedCrmDecision.safeParse(prior.rows[0].decision);
        if (!parsed.success) {
          await c.query(
            'UPDATE crm_automation_events SET status=\'SKIPPED\',decision=NULL,payload=\'{"reason":"invalid_saved_decision"}\' WHERE tenant_id=$1 AND event_key=$2',
            [job.tenantId, eventKey],
          );
          await c.query('COMMIT');
          return false;
        }
        const decision = parsed.data;
        const active = await c.query(
          `SELECT o.id AS opportunity_id,o.contact_id,o.result FROM opportunities o JOIN conversations v ON v.tenant_id=o.tenant_id AND v.id=o.conversation_id JOIN tenants t ON t.id=o.tenant_id JOIN conversation_jobs j ON j.tenant_id=o.tenant_id AND j.conversation_id=o.conversation_id
          WHERE o.tenant_id=$1 AND o.result IS NULL AND v.control_state='AI_ACTIVE' AND t.operational_status='ACTIVE' AND j.id=$2 AND j.generation=$3 FOR UPDATE OF v`,
          [job.tenantId, job.id, job.generation],
        );
        const current = active.rows[0];
        if (!current || current.contact_id !== prior.rows[0].contact_id) {
          await c.query(
            'UPDATE crm_automation_events SET status=\'SKIPPED\',decision=NULL,payload=\'{"reason":"conversation_changed"}\' WHERE tenant_id=$1 AND event_key=$2',
            [job.tenantId, eventKey],
          );
          await c.query('COMMIT');
          return false;
        }
        const config = await configuration(c, job.tenantId);
        if (prior.rows[0].payload.configurationRevision !== config.revision) {
          await c.query(
            'UPDATE crm_automation_events SET status=\'SKIPPED\',decision=NULL,payload=\'{"reason":"configuration_changed"}\' WHERE tenant_id=$1 AND event_key=$2',
            [job.tenantId, eventKey],
          );
          await c.query('COMMIT');
          return false;
        }
        if (!Object.values(config.automation).some((value) => value === true)) {
          await c.query(
            'UPDATE crm_automation_events SET status=\'SKIPPED\',decision=NULL,payload=\'{"reason":"automation_disabled"}\' WHERE tenant_id=$1 AND event_key=$2',
            [job.tenantId, eventKey],
          );
          await c.query('COMMIT');
          return false;
        }
        const p = await c.query(
          'SELECT * FROM crm_contact_profiles WHERE tenant_id=$1 AND contact_id=$2 FOR UPDATE',
          [job.tenantId, current.contact_id],
        );
        const o = await c.query(
          'SELECT * FROM crm_opportunity_state WHERE tenant_id=$1 AND opportunity_id=$2 FOR UPDATE',
          [job.tenantId, current.opportunity_id],
        );
        const before = p.rows[0],
          state = o.rows[0];
        const eligible = await c.query<{ id: string }>(
          `SELECT m.auth_subject AS id FROM memberships m WHERE m.tenant_id=$1 AND m.is_active AND (m.role='OWNER' OR EXISTS(SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.permission='ASSUMIR_CHAT' AND p.is_active)) ORDER BY m.auth_subject`,
          [job.tenantId],
        );
        let turn = 0;
        if (
          config.automation.assignment &&
          !state?.assignee_auth_subject &&
          !state?.manual_assignee &&
          eligible.rowCount
        ) {
          const rotation = await c.query(
            `INSERT INTO crm_assignment_rotation(tenant_id,turn) VALUES($1,1) ON CONFLICT(tenant_id) DO UPDATE SET turn=crm_assignment_rotation.turn+1 RETURNING turn-1 AS turn`,
            [job.tenantId],
          );
          turn = Number(rotation.rows[0].turn);
        }
        const plan = planCrmAutomation(
          config,
          decision,
          {
            tags: before?.tags ?? [],
            fields: before?.field_values ?? {},
            manualFields: before?.manual_fields ?? [],
            manualTags: before?.manual_tags ?? [],
            stageId: state?.stage_id ?? null,
            pipelineId: state?.pipeline_id ?? null,
            assignee: state?.assignee_auth_subject ?? null,
            manualStage: state?.manual_stage ?? false,
            manualAssignee: state?.manual_assignee ?? false,
          },
          eligible.rows.map((m) => m.id),
          turn,
        );
        await c.query(
          `INSERT INTO crm_contact_profiles(tenant_id,contact_id,revision,tags,field_values) VALUES($1,$2,1,$3,$4::jsonb)
          ON CONFLICT(tenant_id,contact_id) DO UPDATE SET revision=crm_contact_profiles.revision+1,tags=EXCLUDED.tags,field_values=EXCLUDED.field_values,updated_at=now()
          WHERE crm_contact_profiles.tags IS DISTINCT FROM EXCLUDED.tags OR crm_contact_profiles.field_values IS DISTINCT FROM EXCLUDED.field_values`,
          [job.tenantId, current.contact_id, plan.tags, JSON.stringify(plan.fields)],
        );
        await c.query(
          `INSERT INTO crm_opportunity_state(tenant_id,opportunity_id,revision,pipeline_id,stage_id,assignee_auth_subject) VALUES($1,$2,1,$3,$4,$5)
          ON CONFLICT(tenant_id,opportunity_id) DO UPDATE SET revision=crm_opportunity_state.revision+1,pipeline_id=EXCLUDED.pipeline_id,stage_id=EXCLUDED.stage_id,assignee_auth_subject=EXCLUDED.assignee_auth_subject,updated_at=now()
          WHERE (crm_opportunity_state.pipeline_id,crm_opportunity_state.stage_id,crm_opportunity_state.assignee_auth_subject) IS DISTINCT FROM (EXCLUDED.pipeline_id,EXCLUDED.stage_id,EXCLUDED.assignee_auth_subject)`,
          [job.tenantId, current.opportunity_id, plan.pipelineId, plan.stageId, plan.assignee],
        );
        await c.query(
          "UPDATE crm_automation_events SET status='COMPLETE',decision=NULL,payload=$3::jsonb WHERE tenant_id=$1 AND event_key=$2",
          [
            job.tenantId,
            eventKey,
            JSON.stringify({
              configurationRevision: config.revision,
            }),
          ],
        );
        await c.query('COMMIT');
        return true;
      } catch (error) {
        await c.query('ROLLBACK');
        throw error;
      } finally {
        c.release();
      }
    },
    async getCrm(user: string, tenant: string) {
      return transaction(user, tenant, async (c, owner, edit) => ({
        configuration: await configuration(c, tenant),
        canConfigure: owner,
        canEdit: edit,
        members: await members(c, tenant),
        pendingAutomation: (
          await c.query(
            "SELECT count(*)::int AS count FROM crm_automation_events WHERE tenant_id=$1 AND status='PENDING'",
            [tenant],
          )
        ).rows[0].count as number,
      }));
    },
    async recoverCrmAutomation(user: string, tenant: string): Promise<{ pending: number }> {
      const jobs = await transaction(user, tenant, async (c, _owner, edit) => {
        if (!edit) throw new CrmPermissionError();
        const r = await c.query(
          `SELECT e.job_id AS id,e.generation
          FROM crm_automation_events e
          WHERE e.tenant_id=$1 AND e.status='PENDING' ORDER BY e.created_at LIMIT 50`,
          [tenant],
        );
        return r.rows;
      });
      for (const row of jobs) {
        await this.applyCrmAutomation({
          ...row,
          tenantId: tenant,
          generation: Number(row.generation),
        });
      }
      return { pending: (await this.getCrm(user, tenant)).pendingAutomation };
    },
    async saveCrmConfiguration(user: string, tenant: string, input: CrmConfiguration) {
      return transaction(user, tenant, async (c, owner) => {
        if (!owner) throw new CrmPermissionError();
        await lock(c, tenant);
        const before = await configuration(c, tenant);
        if (before.revision !== input.revision) throw new CrmConflictError();
        const next = crmConfigurationSchema.parse(input);
        // Definitions stay addressable in historical records; archive instead of deleting.
        for (const [oldItems, newItems] of [
          [before.tags, next.tags],
          [before.fields, next.fields],
          [before.pipelines, next.pipelines],
        ] as const) {
          if (oldItems.some((old) => !newItems.some((item) => item.id === old.id)))
            throw new CrmValidationError('archive_instead_of_delete');
        }
        for (const old of before.fields) {
          const replacement = next.fields.find((f) => f.id === old.id)!;
          if (old.type !== replacement.type || old.key !== replacement.key)
            throw new CrmValidationError('field_type_is_immutable');
        }
        for (const old of before.pipelines) {
          const replacement = next.pipelines.find((p) => p.id === old.id)!;
          if (old.stages.some((s) => !replacement.stages.some((n) => n.id === s.id)))
            throw new CrmValidationError('archive_stage_instead_of_delete');
        }
        const eligible = await members(c, tenant);
        if (
          next.automation.assignment &&
          next.automation.assignmentMode === 'DEFAULT' &&
          !eligible.some((m) => m.id === next.automation.defaultAssignee)
        )
          throw new CrmValidationError('invalid_assignee');
        next.revision++;
        await c.query(
          `INSERT INTO crm_settings(tenant_id,revision,configuration) VALUES($1,$2,$3::jsonb)
        ON CONFLICT(tenant_id) DO UPDATE SET revision=EXCLUDED.revision,configuration=EXCLUDED.configuration,updated_at=now()`,
          [tenant, next.revision, JSON.stringify(next)],
        );
        await audit(c, tenant, user, 'CRM_CONFIGURATION_SAVED', tenant);
        return { configuration: next };
      });
    },
    async listCrmContacts(user: string, tenant: string, q: string, cursor: string | null) {
      return transaction(user, tenant, async (c) => {
        const r = await c.query(
          `SELECT a.id,a.display_name AS name,a.whatsapp_user_id AS phone,COALESCE(p.revision,0) AS revision,COALESCE(p.tags,'{}'::uuid[]) AS tags,COALESCE(p.field_values,'{}'::jsonb) AS fields
        FROM contacts a LEFT JOIN crm_contact_profiles p ON p.tenant_id=a.tenant_id AND p.contact_id=a.id
        WHERE a.tenant_id=$1 AND ($2='' OR a.display_name ILIKE '%'||$2||'%' OR a.whatsapp_user_id ILIKE '%'||$2||'%'
          OR ($4<>'' AND a.whatsapp_user_id LIKE '%'||$4||'%')
          OR EXISTS (
            SELECT 1 FROM crm_settings settings,
              jsonb_array_elements(settings.configuration->'tags') tag
            WHERE settings.tenant_id=a.tenant_id
              AND tag->>'id'=ANY(COALESCE(p.tags,'{}'::uuid[])::text[])
              AND tag->>'name' ILIKE '%'||$2||'%'
          )) AND ($3::uuid IS NULL OR a.id>$3::uuid) ORDER BY a.id LIMIT 51`,
          [tenant, q, cursor, /^[+\d().\s-]+$/.test(q) ? q.replace(/\D/g, '') : ''],
        );
        return {
          items: r.rows.slice(0, 50),
          nextCursor: r.rows.length > 50 ? r.rows[49].id : null,
        };
      });
    },
    async createCrmContact(user: string, tenant: string, name: string, phone: string) {
      return transaction(user, tenant, async (c, _owner, edit) => {
        if (!edit) throw new CrmPermissionError();
        const r = await c.query(
          `INSERT INTO contacts(tenant_id,whatsapp_user_id,display_name) VALUES($1,$2,$3)
        ON CONFLICT(tenant_id,whatsapp_user_id) DO UPDATE SET updated_at=contacts.updated_at RETURNING id`,
          [tenant, phone, name],
        );
        await audit(c, tenant, user, 'CRM_CONTACT_CREATED', r.rows[0].id);
        return { id: r.rows[0].id };
      });
    },
    async getCrmContactHistory(user: string, tenant: string, contactId: string) {
      return transaction(user, tenant, async (c) => {
        const contact = await c.query('SELECT id FROM contacts WHERE tenant_id=$1 AND id=$2', [
          tenant,
          contactId,
        ]);
        if (!contact.rowCount) throw new CrmValidationError('contact_not_found');
        const history = await c.query(
          `SELECT o.id,o.conversation_id AS "conversationId",o.commercial_stage AS "commercialStage",o.temperature,o.result,o.started_at AS "startedAt",s.assignee_auth_subject AS assignee
          FROM opportunities o LEFT JOIN crm_opportunity_state s ON s.tenant_id=o.tenant_id AND s.opportunity_id=o.id
          WHERE o.tenant_id=$1 AND o.contact_id=$2 ORDER BY o.started_at DESC,o.id DESC LIMIT 20`,
          [tenant, contactId],
        );
        return { items: history.rows };
      });
    },
    async saveCrmContact(
      user: string,
      tenant: string,
      contactId: string,
      input: {
        revision: number;
        tags: string[];
        fields: Record<string, CrmValue>;
        name?: string | undefined;
      },
    ) {
      return transaction(user, tenant, async (c, _owner, edit) => {
        if (!edit) throw new CrmPermissionError();
        await lock(c, tenant);
        const contact = await c.query(
          'SELECT id FROM contacts WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
          [tenant, contactId],
        );
        if (!contact.rowCount) throw new CrmValidationError('contact_not_found');
        const config = await configuration(c, tenant);
        const r = await c.query(
          'SELECT * FROM crm_contact_profiles WHERE tenant_id=$1 AND contact_id=$2 FOR UPDATE',
          [tenant, contactId],
        );
        const before = r.rows[0];
        if ((before?.revision ?? 0) !== input.revision) throw new CrmConflictError();
        if (input.name !== undefined) {
          if (!input.name.trim() || input.name.length > 120)
            throw new CrmValidationError('invalid_name');
          await c.query(
            'UPDATE contacts SET display_name=$3,display_name_edited=true,updated_at=now() WHERE tenant_id=$1 AND id=$2',
            [tenant, contactId, input.name.trim()],
          );
        }
        const tags = [...new Set(input.tags)];
        if (
          tags.some(
            (id) =>
              !config.tags.some((t) => t.id === id && (!t.archived || before?.tags.includes(id))),
          )
        )
          throw new CrmValidationError('unknown_tag');
        const fields: Record<string, CrmValue> = {};
        for (const [id, value] of Object.entries(input.fields)) {
          const f = config.fields.find((f) => f.id === id);
          const parsed = f ? parseCrmValue(f.type, value) : null;
          if (
            parsed === null ||
            (f?.archived && JSON.stringify(value) !== JSON.stringify(before?.field_values[id]))
          )
            throw new CrmValidationError('invalid_field');
          fields[id] = parsed;
        }
        const manualTags = [
          ...new Set([
            ...(before?.manual_tags ?? []),
            ...(before?.tags ?? []).filter((id: string) => !tags.includes(id)),
          ]),
        ].filter((id) => !tags.includes(id));
        const manualFields = [
          ...new Set([
            ...(before?.manual_fields ?? []),
            ...Object.keys(fields).filter(
              (id) => JSON.stringify(fields[id]) !== JSON.stringify(before?.field_values[id]),
            ),
            ...Object.keys(before?.field_values ?? {}).filter((id) => !(id in input.fields)),
          ]),
        ];
        await c.query(
          `INSERT INTO crm_contact_profiles(tenant_id,contact_id,revision,tags,field_values,manual_fields,manual_tags) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)
        ON CONFLICT(tenant_id,contact_id) DO UPDATE SET revision=EXCLUDED.revision,tags=EXCLUDED.tags,field_values=EXCLUDED.field_values,manual_fields=EXCLUDED.manual_fields,manual_tags=EXCLUDED.manual_tags,updated_at=now()`,
          [
            tenant,
            contactId,
            input.revision + 1,
            tags,
            JSON.stringify(fields),
            manualFields,
            manualTags,
          ],
        );
        await audit(c, tenant, user, 'CRM_CONTACT_UPDATED', contactId);
        return { revision: input.revision + 1 };
      });
    },
    async getCrmBoard(
      user: string,
      tenant: string,
      pipelineId: string | null,
      cursor: string | null = null,
      filters: {
        q?: string | undefined;
        temperature?: string | undefined;
        assignee?: string | undefined;
        unassigned?: boolean | undefined;
      } = {},
    ) {
      return transaction(user, tenant, async (c) => {
        const filterSql = `AND ($4='' OR c.display_name ILIKE '%'||$4||'%' OR c.whatsapp_user_id ILIKE '%'||$4||'%')
          AND ($5::text IS NULL OR o.temperature=$5) AND ($6::text IS NULL OR s.assignee_auth_subject=$6)
          AND (NOT $7::boolean OR s.assignee_auth_subject IS NULL)`;
        const values = [
          filters.q ?? '',
          filters.temperature ?? null,
          filters.assignee ?? null,
          filters.unassigned ?? false,
        ];
        const r = await c.query(
          `SELECT o.id,o.conversation_id AS "conversationId",o.contact_id AS "contactId",c.display_name AS name,c.whatsapp_user_id AS phone,o.result,o.commercial_stage AS "commercialStage",o.temperature,o.next_best_action AS "nextBestAction",v.control_state AS "controlState",COALESCE(p.tags,'{}'::uuid[]) AS tags,COALESCE(s.revision,0) AS revision,s.pipeline_id AS "pipelineId",s.stage_id AS "stageId",s.assignee_auth_subject AS assignee,COALESCE(s.manual_stage,false) AS "manualStage"
        FROM opportunities o JOIN contacts c ON c.tenant_id=o.tenant_id AND c.id=o.contact_id LEFT JOIN crm_contact_profiles p ON p.tenant_id=o.tenant_id AND p.contact_id=o.contact_id LEFT JOIN conversations v ON v.tenant_id=o.tenant_id AND v.id=o.conversation_id LEFT JOIN crm_opportunity_state s ON s.tenant_id=o.tenant_id AND s.opportunity_id=o.id
        WHERE o.tenant_id=$1 AND ($2::uuid IS NULL OR s.pipeline_id=$2 OR s.pipeline_id IS NULL) AND ($3::uuid IS NULL OR o.id>$3::uuid) ${filterSql} ORDER BY o.id LIMIT 51`,
          [tenant, pipelineId, cursor, ...values],
        );
        const totals = await c.query(
          `WITH visible AS (
          SELECT o.id,o.result,s.stage_id,s.assignee_auth_subject FROM opportunities o JOIN contacts c ON c.tenant_id=o.tenant_id AND c.id=o.contact_id
          LEFT JOIN crm_opportunity_state s ON s.tenant_id=o.tenant_id AND s.opportunity_id=o.id
          WHERE o.tenant_id=$1 AND ($2::uuid IS NULL OR s.pipeline_id=$2 OR s.pipeline_id IS NULL) ${filterSql}
        ) SELECT count(*) FILTER(WHERE result IS NULL)::int AS open,
          count(*) FILTER(WHERE assignee_auth_subject IS NOT NULL)::int AS assigned,
          count(*) FILTER(WHERE stage_id IS NULL)::int AS unstaged,
          CASE WHEN EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=$1 AND m.auth_subject=$3 AND m.is_active AND (m.role='OWNER' OR EXISTS(SELECT 1 FROM membership_permissions mp WHERE mp.tenant_id=m.tenant_id AND mp.auth_subject=m.auth_subject AND mp.is_active AND mp.permission IN('VISUALIZAR_ORCAMENTOS','APROVAR_REJEITAR_ORCAMENTOS'))))
            THEN count(*) FILTER(WHERE EXISTS(SELECT 1 FROM quote_requests qr JOIN quote_versions qv ON qv.tenant_id=qr.tenant_id AND qv.quote_request_id=qr.id WHERE qr.tenant_id=$1 AND qr.opportunity_id=visible.id AND qv.send_state='SENT'))::int ELSE NULL END AS "withSentProposal",
          (SELECT COALESCE(jsonb_object_agg(stage_id,n),'{}'::jsonb) FROM (SELECT stage_id,count(*)::int AS n FROM visible WHERE stage_id IS NOT NULL GROUP BY stage_id) counts) AS "stageCounts"
          FROM visible`,
          [tenant, pipelineId, user, ...values],
        );
        return {
          items: r.rows.slice(0, 50),
          demoItems: (
            await c.query(
              `SELECT id,name,temperature,next_best_action AS "nextBestAction",pipeline_id AS "pipelineId",stage_id AS "stageId",revision,true AS "isDemo",'{}'::uuid[] AS tags,NULL AS assignee,NULL AS result,NULL AS "controlState",NULL AS "conversationId",'' AS phone FROM crm_demo_cards WHERE tenant_id=$1 AND ($2::uuid IS NULL OR pipeline_id=$2) AND ($3='' OR name ILIKE '%'||$3||'%') AND ($4::text IS NULL OR temperature=$4) AND $5::text IS NULL ORDER BY sample_key`,
              [
                tenant,
                pipelineId,
                filters.q ?? '',
                filters.temperature ?? null,
                filters.assignee ?? null,
              ],
            )
          ).rows,
          demoCount: (
            await c.query('SELECT count(*)::int AS n FROM crm_demo_cards WHERE tenant_id=$1', [
              tenant,
            ])
          ).rows[0].n as number,
          nextCursor: r.rows.length > 50 ? r.rows[49].id : null,
          summary: totals.rows[0] as {
            open: number;
            assigned: number;
            unstaged: number;
            withSentProposal: number | null;
            stageCounts: Record<string, number>;
          },
        };
      });
    },
    async saveCrmOpportunity(
      user: string,
      tenant: string,
      opportunityId: string,
      input: {
        revision: number;
        pipelineId: string | null;
        stageId: string | null;
        assignee: string | null;
        automaticStage?: boolean | undefined;
      },
    ) {
      return transaction(user, tenant, async (c, _owner, edit) => {
        if (!edit) throw new CrmPermissionError();
        await lock(c, tenant);
        const o = await c.query(
          'SELECT id,result,commercial_stage,temperature,proposed_action FROM opportunities WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
          [tenant, opportunityId],
        );
        if (!o.rowCount) throw new CrmValidationError('opportunity_not_found');
        const config = await configuration(c, tenant);
        if (input.automaticStage) {
          if (!config.automation.stages || o.rows[0].result)
            throw new CrmValidationError('automation_unavailable');
          const stage = crmStageFor(config, o.rows[0].commercial_stage, {
            temperature: o.rows[0].temperature,
            proposed_action: o.rows[0].proposed_action,
          });
          if (!stage) throw new CrmValidationError('stage_not_mapped');
          input = { ...input, ...stage };
        }
        const pipeline = config.pipelines.find((p) => p.id === input.pipelineId && !p.archived);
        if (
          input.pipelineId &&
          (!pipeline || !pipeline.stages.some((s) => s.id === input.stageId && !s.archived))
        )
          throw new CrmValidationError('invalid_stage');
        if (!input.pipelineId && input.stageId) throw new CrmValidationError('invalid_stage');
        if (input.assignee && !(await members(c, tenant)).some((m) => m.id === input.assignee))
          throw new CrmValidationError('invalid_assignee');
        const r = await c.query(
          'SELECT * FROM crm_opportunity_state WHERE tenant_id=$1 AND opportunity_id=$2 FOR UPDATE',
          [tenant, opportunityId],
        );
        if ((r.rows[0]?.revision ?? 0) !== input.revision) throw new CrmConflictError();
        const updated = await c.query(
          `INSERT INTO crm_opportunity_state(tenant_id,opportunity_id,revision,pipeline_id,stage_id,assignee_auth_subject,manual_stage,manual_assignee) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(tenant_id,opportunity_id) DO UPDATE SET revision=EXCLUDED.revision,pipeline_id=EXCLUDED.pipeline_id,stage_id=EXCLUDED.stage_id,assignee_auth_subject=EXCLUDED.assignee_auth_subject,manual_stage=EXCLUDED.manual_stage,manual_assignee=EXCLUDED.manual_assignee,updated_at=now()
        RETURNING revision,pipeline_id AS "pipelineId",stage_id AS "stageId",assignee_auth_subject AS assignee,manual_stage AS "manualStage"`,
          [
            tenant,
            opportunityId,
            input.revision + 1,
            input.pipelineId,
            input.stageId,
            input.assignee,
            !input.automaticStage &&
              Boolean(
                r.rows[0]?.manual_stage ||
                (r.rows[0]?.pipeline_id ?? null) !== input.pipelineId ||
                (r.rows[0]?.stage_id ?? null) !== input.stageId,
              ),
            Boolean(
              r.rows[0]?.manual_assignee ||
              (r.rows[0]?.assignee_auth_subject ?? null) !== input.assignee,
            ),
          ],
        );
        await audit(c, tenant, user, 'CRM_OPPORTUNITY_UPDATED', opportunityId);
        return updated.rows[0] as {
          revision: number;
          pipelineId: string | null;
          stageId: string | null;
          assignee: string | null;
          manualStage: boolean;
        };
      });
    },
  };
}
