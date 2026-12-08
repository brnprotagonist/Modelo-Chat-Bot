-- O painel da plataforma soma o custo de IA de TODAS as empresas no mês
-- corrente (GET /api/platform/ai-budget). A leitura é do catálogo da
-- plataforma (`app_platform_catalog()`), nunca da visão de um tenant.
CREATE POLICY ai_usage_calls_platform_read ON ai_usage_calls
  FOR SELECT
  USING (app_platform_catalog());
