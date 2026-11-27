-- Reserva provisória da agenda por empresa e conversa (#440). A reserva
-- bloqueia a vaga até o limite de capacidade do serviço e expira sem Pix. O
-- evento no Google e a expiração em job ficam para a tarefa seguinte.
CREATE TABLE calendar_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  catalog_item_id text NOT NULL,
  service_name text NOT NULL,
  customer_name text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'AGUARDANDO_PIX'
    CHECK (status IN ('AGUARDANDO_PIX', 'CONFIRMADA', 'EXPIRADA', 'CANCELADA')),
  hold_expires_at timestamptz NOT NULL,
  google_event_id text,
  google_event_removed_at timestamptz,
  idempotency_key text NOT NULL,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  expired_at timestamptz,
  cancelled_at timestamptz,
  CHECK (ends_at > starts_at),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, conversation_id)
    REFERENCES conversations(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX calendar_reservations_slot_idx
  ON calendar_reservations (tenant_id, catalog_item_id, starts_at);

CREATE INDEX calendar_reservations_hold_idx
  ON calendar_reservations (hold_expires_at)
  WHERE status = 'AGUARDANDO_PIX';

ALTER TABLE calendar_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_reservations FORCE ROW LEVEL SECURITY;

CREATE POLICY calendar_reservations_member_read
  ON calendar_reservations
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = calendar_reservations.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

-- O worker comercial cria e move as reservas. Sem `app.tenant_id` fixado ele
-- roda o job de expiração entre empresas; com o tenant fixado, só o vê.
CREATE POLICY calendar_reservations_worker_read
  ON calendar_reservations
  FOR SELECT USING (
    current_setting('app.worker', true) = 'sales'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

CREATE POLICY calendar_reservations_worker_insert
  ON calendar_reservations
  FOR INSERT WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

CREATE POLICY calendar_reservations_worker_update
  ON calendar_reservations
  FOR UPDATE USING (
    current_setting('app.worker', true) = 'sales'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  ) WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND (
      NULLIF(current_setting('app.tenant_id', true), '') IS NULL
      OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

-- O worker precisa do refresh token cifrado para consultar o freeBusy e criar
-- o evento. A API continua decifrando; o banco só entrega o ciphertext.
CREATE POLICY tenant_google_calendar_connections_worker_read
  ON tenant_google_calendar_connections
  FOR SELECT USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND current_setting('app.worker', true) = 'sales'
  );
