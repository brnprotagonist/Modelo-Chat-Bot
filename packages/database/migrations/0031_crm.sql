-- CRM complements existing contacts/opportunities. 0028-0030 are reserved for
-- the independent coexistence branch; no coexistence tables are required here.
CREATE TABLE crm_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK(revision>0),
  configuration jsonb NOT NULL CHECK(jsonb_typeof(configuration)='object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE crm_contact_profiles (
  tenant_id uuid NOT NULL, contact_id uuid NOT NULL,
  revision integer NOT NULL CHECK(revision>0),
  tags uuid[] NOT NULL DEFAULT '{}',
  field_values jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(field_values)='object'),
  manual_fields uuid[] NOT NULL DEFAULT '{}', manual_tags uuid[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,contact_id),
  FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE,
  CHECK(cardinality(tags)<=100 AND cardinality(manual_tags)<=100 AND cardinality(manual_fields)<=40)
);
CREATE TABLE crm_opportunity_state (
  tenant_id uuid NOT NULL, opportunity_id uuid NOT NULL,
  revision integer NOT NULL CHECK(revision>0),
  pipeline_id uuid,stage_id uuid,assignee_auth_subject text,
  manual_stage boolean NOT NULL DEFAULT false,manual_assignee boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,opportunity_id),
  FOREIGN KEY(tenant_id,opportunity_id) REFERENCES opportunities(tenant_id,id) ON DELETE CASCADE,
  CHECK((pipeline_id IS NULL)=(stage_id IS NULL))
);
CREATE INDEX crm_opportunity_pipeline ON crm_opportunity_state(tenant_id,pipeline_id,stage_id);
ALTER TABLE conversation_jobs ADD CONSTRAINT conversation_jobs_crm_tenant_id UNIQUE(tenant_id,id);
CREATE TABLE crm_automation_events (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  job_id uuid NOT NULL,
  generation bigint NOT NULL,
  event_key text NOT NULL CHECK(event_key=job_id::text||':'||generation::text),
  status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','COMPLETE','SKIPPED')),
  decision jsonb,
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,event_key),
  FOREIGN KEY(tenant_id,job_id) REFERENCES conversation_jobs(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX crm_pending_events ON crm_automation_events(tenant_id,created_at) WHERE status='PENDING';

CREATE TABLE crm_assignment_rotation (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  turn bigint NOT NULL DEFAULT 0 CHECK(turn>=0)
);
DO $crm$
DECLARE table_name text; tenant_guard text; member_guard text; editor_guard text; worker_guard text; writer text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['crm_settings','crm_contact_profiles','crm_opportunity_state','crm_automation_events','crm_assignment_rotation'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',table_name);
    tenant_guard := format('%I.tenant_id=NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid',table_name);
    member_guard := format('EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=%I.tenant_id AND m.auth_subject=current_setting(''app.auth_subject'',true) AND m.is_active)',table_name);
    worker_guard := format('(current_setting(''app.worker'',true)=''sales'' AND EXISTS(SELECT 1 FROM tenants t WHERE t.id=%I.tenant_id AND t.operational_status=''ACTIVE''))',table_name);
    editor_guard := format('EXISTS(SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.tenant_id=%I.tenant_id AND m.auth_subject=current_setting(''app.auth_subject'',true) AND m.is_active AND t.operational_status=''ACTIVE'' AND (m.role=''OWNER'' OR EXISTS(SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.permission=''ASSUMIR_CHAT'' AND p.is_active)))',table_name);
    EXECUTE format('CREATE POLICY crm_read ON %I FOR SELECT USING (%s AND (%s OR %s))',table_name,tenant_guard,CASE WHEN table_name='crm_automation_events' THEN editor_guard ELSE member_guard END,worker_guard);
    IF table_name='crm_settings' THEN
      writer:=format('EXISTS(SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.tenant_id=%I.tenant_id AND m.auth_subject=current_setting(''app.auth_subject'',true) AND m.is_active AND m.role=''OWNER'' AND t.operational_status=''ACTIVE'')',table_name);
    ELSIF table_name IN ('crm_automation_events','crm_assignment_rotation') THEN writer:=worker_guard;
    ELSE writer:='('||editor_guard||' OR '||worker_guard||')'; END IF;
    EXECUTE format('CREATE POLICY crm_insert ON %I FOR INSERT WITH CHECK(%s AND %s)',table_name,tenant_guard,writer);
    EXECUTE format('CREATE POLICY crm_update ON %I FOR UPDATE USING(%s AND %s) WITH CHECK(%s AND %s)',table_name,tenant_guard,writer,tenant_guard,writer);
  END LOOP;
END $crm$;

CREATE POLICY memberships_crm_worker_read ON memberships FOR SELECT USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND current_setting('app.worker',true)='sales'
);
-- Row locking requires UPDATE visibility as well as SELECT under FORCE RLS.
CREATE POLICY conversations_crm_worker_read ON conversations FOR SELECT USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND current_setting('app.worker',true)='sales'
);
CREATE POLICY conversations_crm_worker_lock ON conversations FOR UPDATE USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND current_setting('app.worker',true)='sales'
) WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND current_setting('app.worker',true)='sales');
CREATE POLICY membership_permissions_crm_worker_read ON membership_permissions FOR SELECT USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND current_setting('app.worker',true)='sales'
);

CREATE POLICY contacts_crm_insert ON contacts FOR INSERT WITH CHECK (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND
  EXISTS(SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
    WHERE m.tenant_id=contacts.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
      AND m.is_active AND t.operational_status='ACTIVE'
      AND (m.role='OWNER' OR EXISTS(SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.is_active AND p.permission='ASSUMIR_CHAT')))
);
CREATE POLICY contacts_crm_update ON contacts FOR UPDATE USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND
  EXISTS(SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
    WHERE m.tenant_id=contacts.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true)
      AND m.is_active AND t.operational_status='ACTIVE'
      AND (m.role='OWNER' OR EXISTS(SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.is_active AND p.permission='ASSUMIR_CHAT')))
) WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
