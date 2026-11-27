-- Configuração da agenda por empresa (#438). Só é gravada com o Google Agenda
-- conectado; a API valida o catálogo publicado antes de chegar aqui. Cada
-- serviço guarda o id estável do item publicado e o nome vigente na gravação.
CREATE TABLE google_calendar_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  pix_hold_minutes int NOT NULL DEFAULT 30
    CHECK (pix_hold_minutes IN (15, 30, 60)),
  weekly_hours jsonb NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(weekly_hours) = 'array'),
  services jsonb NOT NULL DEFAULT '[]'
    CHECK (jsonb_typeof(services) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT
);

ALTER TABLE google_calendar_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_calendar_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY google_calendar_settings_member_read
  ON google_calendar_settings
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_settings.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_id)
  );

CREATE POLICY google_calendar_settings_owner_insert
  ON google_calendar_settings
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_settings.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

CREATE POLICY google_calendar_settings_owner_update
  ON google_calendar_settings
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_settings.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = google_calendar_settings.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.role = 'OWNER'
        AND memberships.is_active
    )
  );

-- A reserva e a oferta de horários rodam no worker comercial, sem identidade
-- de usuário: ele lê só a configuração da empresa fixada na transação.
CREATE POLICY google_calendar_settings_worker_read
  ON google_calendar_settings
  FOR SELECT USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND current_setting('app.worker', true) = 'sales'
  );
