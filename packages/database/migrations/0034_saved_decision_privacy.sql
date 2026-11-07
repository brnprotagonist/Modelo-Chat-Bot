-- Lifecycle reads pending-send state globally, but can only erase within an explicit tenant.
CREATE POLICY conversation_jobs_lifecycle_read ON conversation_jobs
  FOR SELECT USING (
    current_setting('app.worker',true)='lifecycle'
  );
CREATE POLICY conversation_jobs_lifecycle_scrub ON conversation_jobs
  FOR UPDATE USING (
    current_setting('app.worker',true)='lifecycle'
    AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  ) WITH CHECK (
    current_setting('app.worker',true)='lifecycle'
    AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
    AND decision IS NULL AND decision_generation IS NULL
    AND claim_token IS NULL AND processing_generation IS NULL
  );
CREATE POLICY crm_automation_events_lifecycle_read ON crm_automation_events
  FOR SELECT USING (
    current_setting('app.worker',true)='lifecycle'
    AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  );
CREATE POLICY crm_automation_events_lifecycle_scrub ON crm_automation_events
  FOR UPDATE USING (
    current_setting('app.worker',true)='lifecycle'
    AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  ) WITH CHECK (
    current_setting('app.worker',true)='lifecycle'
    AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
    AND decision IS NULL AND status<>'PENDING'
  );

-- Resolve the integration by phone before selecting only its tenant's status.
CREATE POLICY tenant_ingest_select ON tenants FOR SELECT USING (
  current_setting('app.worker',true)='ingest'
  AND id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
);

-- The trusted sales scheduler discovers eligible jobs before it has a tenant.
CREATE POLICY tenant_sales_scheduler_select ON tenants FOR SELECT USING (
  current_setting('app.worker',true)='sales'
  AND NULLIF(current_setting('app.tenant_id',true),'') IS NULL
);

CREATE POLICY messages_sales_outbound_insert ON messages FOR INSERT WITH CHECK (
  current_setting('app.worker',true)='sales'
  AND tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid
  AND direction='OUTBOUND'
);
