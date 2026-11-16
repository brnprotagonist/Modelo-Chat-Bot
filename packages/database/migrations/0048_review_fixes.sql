-- Liberar uma Conta Kapso desfaz o vinculo com a integracao da empresa antiga
-- na mesma transacao: o indice unico de kapso_account_id fica livre para a
-- proxima empresa e o numero antigo nao envia mais por essa conta.
CREATE POLICY whatsapp_integrations_kapso_release ON whatsapp_integrations
  FOR UPDATE
  USING (
    current_setting('app.worker', true) = 'kapso'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.worker', true) = 'kapso'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- Contas que ja foram liberadas antes desta correcao ainda apontam para a
-- integracao da empresa antiga; o vinculo e limpo uma unica vez.
UPDATE whatsapp_integrations
SET kapso_account_id = NULL,
    disconnected_at = COALESCE(disconnected_at, now())
FROM kapso_accounts
WHERE kapso_accounts.id = whatsapp_integrations.kapso_account_id
  AND kapso_accounts.status <> 'in_use';
