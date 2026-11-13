-- The Etapa belongs to the contact. 0028-0030 stay reserved for the coexistence
-- branch; the legacy Oportunidade tables remain until a later release.
ALTER TABLE contacts ADD COLUMN stage text;

-- One Etapa per contact, from the most recent Oportunidade. Open Oportunidades
-- follow the equivalent legacy commercial_stage; a contact without Oportunidade
-- has not been attended yet.
UPDATE contacts
SET stage = latest.stage
FROM (
  SELECT DISTINCT ON (tenant_id, contact_id) tenant_id, contact_id, stage
  FROM (
    SELECT
      tenant_id, contact_id, created_at, id,
      CASE
        WHEN result = 'WON' THEN 'Comprou'
        WHEN result = 'LOST' THEN 'Sem interesse'
        WHEN normalized IN (
          'PAYMENT_PENDING_VERIFICATION', 'COMPROVANTE_ENVIADO', 'COMPROVANTE_PENDENTE'
        ) THEN 'Comprovante enviado'
        WHEN normalized IN (
          'ORCAMENTO_ENVIADO', 'ORCAMENTO_PRONTO', 'QUOTE_SENT', 'PROPOSAL_SENT', 'OFFER_SENT'
        ) THEN 'Orçamento enviado'
        WHEN normalized IN (
          'AGUARDANDO_PAGAMENTO', 'PAGAMENTO_PENDENTE', 'PAYMENT_PENDING',
          'CLOSING', 'NEGOCIACAO', 'FECHAMENTO', 'PAYMENT', 'PAGAMENTO'
        ) THEN 'Aguardando pagamento'
        WHEN normalized IN (
          'OFFER', 'PROPOSTA', 'QUOTE', 'QUOTE_READY', 'ORCAMENTO', 'ORCAMENTO_SOLICITADO',
          'AGUARDANDO_ORCAMENTO'
        ) THEN 'Aguardando orçamento'
        ELSE 'Em atendimento'
      END AS stage
    FROM (
      SELECT
        tenant_id, contact_id, created_at, id, result,
        BTRIM(
          REGEXP_REPLACE(
            UPPER(TRANSLATE(
              BTRIM(commercial_stage),
              'áàâãäéêíóôõöúüçÁÀÂÃÄÉÊÍÓÔÕÖÚÜÇ',
              'aaaaaeeioooouucAAAAAEEIOOOOUUC'
            )),
            '[^A-Z0-9]+', '_', 'g'
          ),
          '_'
        ) AS normalized
      FROM opportunities
    ) mapped
  ) ordered
  ORDER BY tenant_id, contact_id, created_at DESC, id DESC
) latest
WHERE contacts.tenant_id = latest.tenant_id AND contacts.id = latest.contact_id;

UPDATE contacts SET stage = 'Novo' WHERE stage IS NULL;

ALTER TABLE contacts
  ALTER COLUMN stage SET DEFAULT 'Novo',
  ALTER COLUMN stage SET NOT NULL,
  ADD CONSTRAINT contacts_stage_check CHECK (
    stage IN (
      'Novo',
      'Em atendimento',
      'Aguardando orçamento',
      'Orçamento enviado',
      'Aguardando pagamento',
      'Comprovante enviado',
      'Comprou',
      'Sem interesse'
    )
  );

CREATE INDEX contacts_stage_idx ON contacts (tenant_id, stage, updated_at DESC);

-- Handoff replaces the old takeover; no conversation stays under human control.
UPDATE conversations
SET control_state = 'AI_ACTIVE',
    human_owner_auth_subject = NULL,
    control_updated_at = now(),
    updated_at = now()
WHERE control_state = 'HUMAN_ACTIVE';

-- The AI moves the Etapa in its own worker transaction.
CREATE POLICY contacts_sales_stage_update ON contacts
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- The AI may move the Etapa, but never to Comprou. Panel actions are unaffected.
CREATE POLICY contacts_sales_never_purchase ON contacts
  AS RESTRICTIVE FOR UPDATE
  USING (true)
  WITH CHECK (
    current_setting('app.worker', true) IS DISTINCT FROM 'sales'
    OR stage <> 'Comprou'
  );
