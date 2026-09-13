ALTER TABLE messages
  ADD CONSTRAINT messages_tenant_id_unique UNIQUE (tenant_id, id);

CREATE TABLE message_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  message_id uuid NOT NULL,
  external_media_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('IMAGE', 'AUDIO', 'DOCUMENT')),
  mime_type text,
  filename text,
  caption text,
  source_sha256 text,
  storage_key text NOT NULL,
  storage_status text NOT NULL DEFAULT 'PENDING'
    CHECK (storage_status IN ('PENDING', 'STORED', 'DELETED')),
  processing_status text NOT NULL DEFAULT 'PENDING'
    CHECK (processing_status IN ('PENDING', 'PROCESSED')),
  transcript text,
  observation jsonb CHECK (observation IS NULL OR jsonb_typeof(observation) = 'object'),
  stored_at timestamptz,
  processed_at timestamptz,
  raw_deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, message_id),
  UNIQUE (tenant_id, external_media_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, message_id)
    REFERENCES messages(tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX message_media_processing_idx
  ON message_media (tenant_id, processing_status, created_at)
  WHERE processing_status = 'PENDING';

CREATE INDEX message_media_raw_retention_idx
  ON message_media (tenant_id, storage_status, created_at)
  WHERE storage_status = 'STORED';

ALTER TABLE message_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_media FORCE ROW LEVEL SECURITY;

CREATE POLICY message_media_ingest ON message_media
  FOR INSERT WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY message_media_sales_worker_all ON message_media
  FOR ALL
  USING (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY message_media_media_worker_all ON message_media
  FOR ALL
  USING (current_setting('app.worker', true) = 'media')
  WITH CHECK (current_setting('app.worker', true) = 'media');

CREATE POLICY message_media_tenant_read ON message_media
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = message_media.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
    )
  );

CREATE POLICY opportunities_media_worker_select ON opportunities
  FOR SELECT USING (current_setting('app.worker', true) = 'media');

CREATE POLICY messages_media_worker_select ON messages
  FOR SELECT USING (current_setting('app.worker', true) = 'media');
