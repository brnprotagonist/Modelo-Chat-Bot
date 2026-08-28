ALTER TABLE whatsapp_integrations
  ADD CONSTRAINT whatsapp_integrations_tenant_phone_unique UNIQUE (tenant_id, phone_number_id);

CREATE POLICY tenant_sales_worker_select ON tenants
  FOR SELECT USING (
    current_setting('app.worker', true) = 'sales'
    AND id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

ALTER TABLE messages
  ADD COLUMN direction text NOT NULL DEFAULT 'INBOUND'
  CHECK (direction IN ('INBOUND', 'OUTBOUND'));

CREATE TABLE playbook_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  version text NOT NULL,
  content_markdown text NOT NULL,
  content_sha256 text NOT NULL,
  source_refs jsonb NOT NULL CHECK (jsonb_typeof(source_refs) = 'array'),
  published_by text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, version),
  UNIQUE (tenant_id, id)
);

CREATE TABLE active_playbooks (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  playbook_version_id uuid NOT NULL,
  activated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, playbook_version_id)
    REFERENCES playbook_versions(tenant_id, id)
    ON DELETE RESTRICT
);

CREATE FUNCTION reject_playbook_version_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'published playbook versions are immutable';
END;
$$;

CREATE TRIGGER playbook_versions_immutable
BEFORE UPDATE OR DELETE ON playbook_versions
FOR EACH ROW EXECUTE FUNCTION reject_playbook_version_mutation();

CREATE TABLE conversation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  phone_number_id text NOT NULL,
  latest_external_message_id text NOT NULL,
  generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
  processed_generation bigint NOT NULL DEFAULT 0 CHECK (processed_generation >= 0),
  processing_generation bigint,
  claim_token uuid,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  decision jsonb,
  decision_generation bigint,
  send_state text NOT NULL DEFAULT 'NONE'
    CHECK (send_state IN ('NONE', 'SENDING', 'SENT', 'UNCERTAIN')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, conversation_id),
  FOREIGN KEY (tenant_id, conversation_id)
    REFERENCES conversations(tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, phone_number_id)
    REFERENCES whatsapp_integrations(tenant_id, phone_number_id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, latest_external_message_id)
    REFERENCES messages(tenant_id, external_message_id)
    ON DELETE CASCADE
);

CREATE INDEX conversation_jobs_ready_idx
  ON conversation_jobs (available_at, updated_at)
  WHERE processed_generation < generation;

ALTER TABLE playbook_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE playbook_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY playbook_versions_operator_all ON playbook_versions
  FOR ALL
  USING (current_setting('app.operator', true) = 'pulso')
  WITH CHECK (current_setting('app.operator', true) = 'pulso');
CREATE POLICY playbook_versions_tenant_read ON playbook_versions
  FOR SELECT USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = playbook_versions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
    )
  );

ALTER TABLE active_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE active_playbooks FORCE ROW LEVEL SECURITY;
CREATE POLICY active_playbooks_operator_all ON active_playbooks
  FOR ALL
  USING (current_setting('app.operator', true) = 'pulso')
  WITH CHECK (current_setting('app.operator', true) = 'pulso');
CREATE POLICY active_playbooks_tenant_read ON active_playbooks
  FOR SELECT USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = active_playbooks.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
    )
  );

ALTER TABLE conversation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY conversation_jobs_worker_all ON conversation_jobs
  FOR ALL
  USING (current_setting('app.worker', true) = 'sales')
  WITH CHECK (current_setting('app.worker', true) = 'sales');
