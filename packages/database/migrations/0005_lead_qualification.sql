CREATE TABLE opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  commercial_stage text NOT NULL,
  temperature text NOT NULL CHECK (temperature IN ('FRIO', 'MORNO', 'QUENTE')),
  signals jsonb NOT NULL CHECK (jsonb_typeof(signals) = 'array'),
  signal_history jsonb NOT NULL CHECK (jsonb_typeof(signal_history) = 'array'),
  classification_reason text NOT NULL,
  next_best_action text NOT NULL,
  proposed_action text NOT NULL
    CHECK (proposed_action IN ('REPLY_ONLY', 'REQUEST_QUOTE', 'HANDOFF', 'NONE')),
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, conversation_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, conversation_id)
    REFERENCES conversations(tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contact_id)
    REFERENCES contacts(tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX opportunities_temperature_updated_idx
  ON opportunities (tenant_id, temperature, updated_at DESC);

ALTER TABLE opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunities FORCE ROW LEVEL SECURITY;

CREATE POLICY opportunities_worker_all ON opportunities
  FOR ALL
  USING (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY opportunities_tenant_read ON opportunities
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM memberships
      WHERE memberships.tenant_id = opportunities.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
    )
  );
