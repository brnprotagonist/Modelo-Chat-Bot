-- Demonstrations have no contact, conversation or WhatsApp destination.
CREATE TABLE crm_demo_cards (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  sample_key text NOT NULL CHECK(sample_key IN ('0','1','2','3','4')),
  name text NOT NULL,
  temperature text NOT NULL CHECK(temperature IN ('FRIO','MORNO','QUENTE')),
  next_best_action text NOT NULL,
  pipeline_id uuid NOT NULL,
  stage_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
  PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,sample_key)
);
ALTER TABLE crm_demo_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_demo_cards FORCE ROW LEVEL SECURITY;
CREATE POLICY crm_demo_read ON crm_demo_cards FOR SELECT USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND
  EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=crm_demo_cards.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active)
);
CREATE POLICY crm_demo_write ON crm_demo_cards FOR ALL USING (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND
  EXISTS(SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.tenant_id=crm_demo_cards.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active AND t.operational_status='ACTIVE' AND (m.role='OWNER' OR EXISTS(SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.permission='ASSUMIR_CHAT' AND p.is_active)))
) WITH CHECK (
  tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid AND
  EXISTS(SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.tenant_id=crm_demo_cards.tenant_id AND m.auth_subject=current_setting('app.auth_subject',true) AND m.is_active AND t.operational_status='ACTIVE' AND (m.role='OWNER' OR EXISTS(SELECT 1 FROM membership_permissions p WHERE p.tenant_id=m.tenant_id AND p.auth_subject=m.auth_subject AND p.permission='ASSUMIR_CHAT' AND p.is_active)))
);
