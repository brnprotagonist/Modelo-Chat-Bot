-- SELECT FOR UPDATE also requires an UPDATE policy. The final send gate must
-- lock its tenant's conversation even when the runtime role cannot bypass RLS.
CREATE POLICY conversations_sales_update ON conversations FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'sales'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
