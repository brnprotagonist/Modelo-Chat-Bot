-- A mídia que o provedor não entrega precisa de estado próprio: sem isso ela
-- fica PENDING para sempre e o painel só sabe dizer "Arquivo não disponível".
ALTER TABLE message_media
  DROP CONSTRAINT message_media_storage_status_check,
  ADD CONSTRAINT message_media_storage_status_check
    CHECK (storage_status IN ('PENDING', 'STORED', 'DELETED', 'FAILED')),
  ADD COLUMN download_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN download_failed_at timestamptz,
  ADD COLUMN download_error text;

CREATE INDEX message_media_download_retry_idx
  ON message_media (tenant_id, download_failed_at)
  WHERE storage_status = 'PENDING';
