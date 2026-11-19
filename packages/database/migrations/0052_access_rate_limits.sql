-- Limites de tentativas dos formulários de acesso (#373). A chave nunca guarda
-- e-mail em texto: é ação + IP ou ação + HMAC do e-mail, montada na API.
CREATE TABLE access_rate_limits (
  key text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 200),
  window_start timestamptz NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX access_rate_limits_window_start_idx ON access_rate_limits (window_start);

ALTER TABLE access_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_rate_limits FORCE ROW LEVEL SECURITY;

-- Só o processo de acesso lê e escreve limites. A política não tem tenant:
-- login, cadastro e redefinição acontecem antes de existir empresa escolhida.
CREATE POLICY access_rate_limits_access_all ON access_rate_limits
  FOR ALL
  USING (current_setting('app.worker', true) = 'access')
  WITH CHECK (current_setting('app.worker', true) = 'access');
