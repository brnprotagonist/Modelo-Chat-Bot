ALTER TABLE messages
  ADD COLUMN delivery_status text
    CHECK (delivery_status IS NULL OR delivery_status IN ('SENT', 'DELIVERED', 'READ', 'FAILED')),
  ADD COLUMN delivery_status_at timestamptz,
  ADD COLUMN delivery_error_codes integer[] NOT NULL DEFAULT '{}';

CREATE POLICY messages_ingest_delivery_update ON messages
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY quote_versions_ingest_delivery_read ON quote_versions
  FOR SELECT USING (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY quote_versions_ingest_delivery_update ON quote_versions
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY quote_requests_ingest_delivery_read ON quote_requests
  FOR SELECT USING (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY quote_requests_ingest_delivery_update ON quote_requests
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'ingest'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
