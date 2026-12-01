-- Web Push do painel instalado como app (issue #464).
--
-- Cada linha é um aparelho inscrito por um integrante com permissão de atender.
-- O `endpoint` é a identidade que o serviço de push devolve; o par
-- (tenant_id, auth_subject) é do Membership que fez a inscrição. As chaves
-- p256dh/auth são o material de cifra do navegador: nunca saem do servidor.
CREATE TABLE push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  auth_subject text NOT NULL,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_success_at timestamptz,
  -- O endpoint identifica um aparelho/navegador; reinstalar atualiza a mesma linha.
  UNIQUE (endpoint),
  UNIQUE (tenant_id, id)
);

CREATE INDEX push_subscriptions_member_idx
  ON push_subscriptions (tenant_id, auth_subject);

-- O aviso no celular tem o próprio relógio: na hora em que a Pendência nasce e
-- um único lembrete 15 minutos depois, enquanto ela seguir aberta. O worker de
-- notificações já existente usa `next_notification_at` para o WhatsApp (30 min);
-- misturar os dois mudaria o canal pago. `push_sequence` 0 = aviso, 1 = lembrete.
ALTER TABLE actionable_pendencies
  ADD COLUMN push_sequence integer NOT NULL DEFAULT 0 CHECK (push_sequence >= 0),
  ADD COLUMN next_push_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX actionable_pendencies_push_due_idx
  ON actionable_pendencies (next_push_at, opened_at)
  WHERE status = 'OPEN';

-- Pendências já abertas no deploy não disparam aviso retroativo: o primeiro
-- envio vale para quem nasce a partir daqui.
UPDATE actionable_pendencies
SET next_push_at = 'infinity'::timestamptz
WHERE status = 'OPEN';

-- RLS no mesmo modelo da migração 0008: o worker de notificações enxerga a
-- tabela, e o integrante só enxerga e administra as inscrições do próprio
-- aparelho, dentro do próprio tenant, se continuar ativo e com permissão de
-- atender. Ninguém alcança inscrição de outro tenant nem de outro integrante.
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions FORCE ROW LEVEL SECURITY;

CREATE POLICY push_subscriptions_worker_all ON push_subscriptions
  FOR ALL
  USING (current_setting('app.worker', true) = 'notifications')
  WITH CHECK (current_setting('app.worker', true) = 'notifications');

CREATE POLICY push_subscriptions_member_own ON push_subscriptions
  FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1
      FROM memberships
      WHERE memberships.tenant_id = push_subscriptions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1
            FROM membership_permissions
            WHERE membership_permissions.tenant_id = push_subscriptions.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'ASSUMIR_CHAT'
              AND membership_permissions.is_active
          )
        )
    )
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1
      FROM memberships
      WHERE memberships.tenant_id = push_subscriptions.tenant_id
        AND memberships.auth_subject = current_setting('app.auth_subject', true)
        AND memberships.is_active
        AND (
          memberships.role = 'OWNER'
          OR EXISTS (
            SELECT 1
            FROM membership_permissions
            WHERE membership_permissions.tenant_id = push_subscriptions.tenant_id
              AND membership_permissions.auth_subject = current_setting('app.auth_subject', true)
              AND membership_permissions.permission = 'ASSUMIR_CHAT'
              AND membership_permissions.is_active
          )
        )
    )
  );
