ALTER TABLE company_onboarding
  ADD COLUMN sync_generation uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN sync_started_at timestamptz,
  ADD COLUMN sync_deadline_at timestamptz,
  ADD COLUMN sync_completed_at timestamptz,
  ADD COLUMN sync_progress integer NOT NULL DEFAULT 0 CHECK (sync_progress BETWEEN 0 AND 100),
  ADD COLUMN history_result text NOT NULL DEFAULT 'PENDING' CHECK (history_result IN ('PENDING', 'COMPLETE', 'DECLINED')),
  ADD COLUMN contacts_sync_state text NOT NULL DEFAULT 'NOT_REQUESTED' CHECK (contacts_sync_state IN ('NOT_REQUESTED', 'REQUESTING', 'ACCEPTED', 'UNCERTAIN', 'FAILED')),
  ADD COLUMN history_sync_state text NOT NULL DEFAULT 'NOT_REQUESTED' CHECK (history_sync_state IN ('NOT_REQUESTED', 'REQUESTING', 'ACCEPTED', 'UNCERTAIN', 'FAILED')),
  ADD COLUMN contacts_sync_request_id text,
  ADD COLUMN history_sync_request_id text,
  ADD COLUMN contacts_sync_requested_at timestamptz,
  ADD COLUMN history_sync_requested_at timestamptz,
  ADD COLUMN sync_failure text;

CREATE TABLE coexistence_sync_events (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('CONTACTS', 'HISTORY', 'DISCONNECTED')),
  progress integer CHECK (progress BETWEEN 0 AND 100),
  error_code integer,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, digest)
);
ALTER TABLE coexistence_sync_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE coexistence_sync_events FORCE ROW LEVEL SECURITY;
CREATE POLICY coexistence_sync_events_ingest ON coexistence_sync_events FOR ALL
  USING (current_setting('app.worker', true) = 'coexistence' AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (current_setting('app.worker', true) = 'coexistence' AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY company_onboarding_coexistence_worker ON company_onboarding FOR ALL
  USING (current_setting('app.worker', true) = 'coexistence' AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (current_setting('app.worker', true) = 'coexistence' AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY company_onboarding_disconnection_lookup ON company_onboarding FOR SELECT
  USING (current_setting('app.worker', true) = 'coexistence'
    AND waba_id = current_setting('app.meta_waba_id', true)
    AND regexp_replace(display_phone_number, '[^0-9]', '', 'g') = current_setting('app.meta_display_phone', true));
CREATE POLICY tenants_coexistence_worker ON tenants FOR ALL
  USING (current_setting('app.worker', true) = 'coexistence' AND id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (current_setting('app.worker', true) = 'coexistence' AND id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Self-service was disabled by default before this migration; incomplete protocol cannot run AI.
UPDATE tenants SET onboarding_ai_enabled = false
WHERE id IN (SELECT tenant_id FROM company_onboarding WHERE sync_completed_at IS NULL);
