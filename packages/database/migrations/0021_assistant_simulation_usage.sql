CREATE TABLE assistant_simulation_usage (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  window_started_at timestamptz NOT NULL DEFAULT date_trunc('hour', now()),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 30),
  active_run uuid,
  lease_until timestamptz,
  last_outcome text CHECK (last_outcome IN ('SUCCESS', 'REJECTED', 'FAILED', 'STALE')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((active_run IS NULL) = (lease_until IS NULL))
);

ALTER TABLE assistant_simulation_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_simulation_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY assistant_simulation_owner ON assistant_simulation_usage FOR ALL USING (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = assistant_simulation_usage.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.role = 'OWNER' AND memberships.is_active
      AND tenants.operational_status = 'ACTIVE'
  )
) WITH CHECK (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  AND EXISTS (
    SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
    WHERE memberships.tenant_id = assistant_simulation_usage.tenant_id
      AND memberships.auth_subject = current_setting('app.auth_subject', true)
      AND memberships.role = 'OWNER' AND memberships.is_active
      AND tenants.operational_status = 'ACTIVE'
  )
);
