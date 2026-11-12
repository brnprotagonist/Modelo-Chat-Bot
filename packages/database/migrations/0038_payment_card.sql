-- Card "Comprovante enviado": texto padrão de Pagamento não identificado e
-- envio idempotente da mensagem que recusa o comprovante.
CREATE TABLE tenant_payment_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  not_identified_message text NOT NULL
    CHECK (length(btrim(not_identified_message)) BETWEEN 1 AND 2000),
  updated_by_auth_subject text NOT NULL
    REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenant_payment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_payment_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_payment_settings_member_read ON tenant_payment_settings
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_payment_settings.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
    )
    OR app_platform_supports_tenant(tenant_payment_settings.tenant_id)
  );

CREATE POLICY tenant_payment_settings_authorized_write ON tenant_payment_settings
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.tenant_id = tenant_payment_settings.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = tenant_payment_settings.tenant_id
              AND membership_permissions.auth_subject = memberships.auth_subject
              AND membership_permissions.is_active
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
          )
        )
    )
    OR app_platform_supports_tenant(tenant_payment_settings.tenant_id)
  )
  WITH CHECK (
    updated_by_auth_subject = current_setting('app.auth_subject', true)
    AND (
      EXISTS (
        SELECT 1 FROM memberships
        WHERE memberships.tenant_id = tenant_payment_settings.tenant_id
          AND memberships.auth_subject = current_setting('app.auth_subject', true)
          AND memberships.is_active
          AND (
            memberships.role = 'OWNER'
            OR EXISTS (
              SELECT 1 FROM membership_permissions
              WHERE membership_permissions.tenant_id = tenant_payment_settings.tenant_id
                AND membership_permissions.auth_subject = memberships.auth_subject
                AND membership_permissions.is_active
                AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
            )
          )
      )
      OR app_platform_supports_tenant(tenant_payment_settings.tenant_id)
    )
  );

-- Quem aprova pagamentos recusa o comprovante. A RLS de messages exige
-- ASSUMIR_CHAT ou APROVAR_REJEITAR_ORCAMENTOS, permissões que esse papel não tem.
CREATE POLICY messages_payment_approver_insert ON messages
  FOR INSERT WITH CHECK (
    direction = 'OUTBOUND'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND (
      EXISTS (
        SELECT 1 FROM memberships
        WHERE memberships.tenant_id = messages.tenant_id
          AND memberships.auth_subject = current_setting('app.auth_subject', true)
          AND memberships.is_active
          AND EXISTS (
            SELECT 1 FROM membership_permissions
            WHERE membership_permissions.tenant_id = messages.tenant_id
              AND membership_permissions.auth_subject = memberships.auth_subject
              AND membership_permissions.permission = 'APROVAR_PAGAMENTOS'
              AND membership_permissions.is_active
          )
      )
      OR app_platform_supports_tenant(tenant_id)
    )
  );

-- O envio do "Pagamento não identificado" é reservado antes da chamada à Meta.
-- `SENT` nunca reenvia; `SENDING`/`UNCERTAIN` bloqueiam novo envio; `FAILED`
-- permite uma nova tentativa.
ALTER TABLE payment_verifications
  ADD COLUMN not_identified_state text
    CHECK (not_identified_state IN ('SENDING', 'SENT', 'UNCERTAIN', 'FAILED')),
  ADD COLUMN not_identified_message_id text,
  ADD COLUMN not_identified_message_sha256 text
    CHECK (not_identified_message_sha256 ~ '^[a-f0-9]{64}$'),
  ADD COLUMN not_identified_reason text,
  ADD COLUMN not_identified_sent_at timestamptz,
  ADD COLUMN not_identified_by_auth_subject text
    REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT;

CREATE INDEX payment_verifications_not_identified_idx
  ON payment_verifications (tenant_id, not_identified_state)
  WHERE not_identified_state IS NOT NULL;
