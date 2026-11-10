CREATE TABLE ai_usage_policies (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  monthly_call_limit integer CHECK (monthly_call_limit BETWEEN 0 AND 1000000),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_usage_calls (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  source text NOT NULL CHECK (source IN ('SALES','SIMULATION','CONFIGURATOR_TEXT','CONFIGURATOR_AUDIO','MEDIA_TRANSCRIPTION','MEDIA_INTERPRETATION')),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED','STARTED','SUCCEEDED','FAILED','CANCELLED')),
  reserved_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz NOT NULL DEFAULT now() + interval '60 seconds',
  started_at timestamptz,
  finished_at timestamptz,
  input_tokens bigint CHECK (input_tokens BETWEEN 0 AND 9007199254740991),
  output_tokens bigint CHECK (output_tokens BETWEEN 0 AND 9007199254740991),
  cost_micro_usd bigint CHECK (cost_micro_usd BETWEEN 0 AND 9007199254740991),
  provider_calls integer CHECK (provider_calls BETWEEN 0 AND 1000000),
  CHECK (date_trunc('month',period_start::timestamp)::date = period_start),
  CHECK (
    (status IN ('RESERVED','CANCELLED') AND started_at IS NULL)
    OR (status IN ('STARTED','SUCCEEDED','FAILED') AND started_at IS NOT NULL)
  ),
  CHECK ((status IN ('SUCCEEDED','FAILED','CANCELLED')) = (finished_at IS NOT NULL))
);
CREATE INDEX ai_usage_calls_tenant_period ON ai_usage_calls(tenant_id,period_start);
CREATE INDEX ai_usage_calls_reservations ON ai_usage_calls(tenant_id,lease_until) WHERE status='RESERVED';

ALTER TABLE ai_usage_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_calls FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_ai_usage_worker ON tenants FOR SELECT USING (
  current_setting('app.worker',true)='ai_usage'
  AND id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
);

CREATE POLICY ai_usage_policies_read ON ai_usage_policies FOR SELECT USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  AND (
    current_setting('app.worker',true)='ai_usage'
    OR EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
      WHERE m.tenant_id=ai_usage_policies.tenant_id
      AND m.auth_subject=current_setting('app.auth_subject',true)
      AND m.is_active AND t.operational_status='ACTIVE')
    OR app_platform_supports_tenant(tenant_id)
  )
);
CREATE POLICY ai_usage_policies_owner ON ai_usage_policies FOR ALL USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
    WHERE m.tenant_id=ai_usage_policies.tenant_id
    AND m.auth_subject=current_setting('app.auth_subject',true)
    AND m.role='OWNER' AND m.is_active AND t.operational_status='ACTIVE')
) WITH CHECK (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
    WHERE m.tenant_id=ai_usage_policies.tenant_id
    AND m.auth_subject=current_setting('app.auth_subject',true)
    AND m.role='OWNER' AND m.is_active AND t.operational_status='ACTIVE')
);
CREATE POLICY ai_usage_policies_initialize ON ai_usage_policies FOR INSERT WITH CHECK (
  current_setting('app.worker',true)='ai_usage'
  AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  AND monthly_call_limit IS NULL AND revision=0
);

CREATE POLICY ai_usage_calls_read ON ai_usage_calls FOR SELECT USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  AND (
    current_setting('app.worker',true)='ai_usage'
    OR EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
      WHERE m.tenant_id=ai_usage_calls.tenant_id
      AND m.auth_subject=current_setting('app.auth_subject',true)
      AND m.is_active AND t.operational_status='ACTIVE')
    OR app_platform_supports_tenant(tenant_id)
  )
);
CREATE POLICY ai_usage_calls_insert ON ai_usage_calls FOR INSERT WITH CHECK (
  current_setting('app.worker',true)='ai_usage'
  AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  AND status='RESERVED'
  AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=tenant_id AND t.operational_status='ACTIVE')
);
CREATE POLICY ai_usage_calls_update ON ai_usage_calls FOR UPDATE USING (
  current_setting('app.worker',true)='ai_usage'
  AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
) WITH CHECK (
  current_setting('app.worker',true)='ai_usage'
  AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
);
