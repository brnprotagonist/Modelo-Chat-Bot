# Painel clean — plano de implementação

Objetivo: integrar a prévia aprovada em 06/11/2026 ao painel real e publicar após validação.
Spec: docs/design/2026-11-06-editorial-proposal/README.md e preview.html.
Arquitetura: React existente; somente apresentação, sem migração, mudança de contrato ou modelo.

- [x] Navegação: cinco entradas, Atendimento com abas Conversas/Pendências, rotas internas preservadas. Testar alternância e acesso mobile.
- [x] Atendimento: ficha recolhível, resumo em expansão, remover texto redundante e anexo sem implementação. Preservar takeover, envio, pagamentos e orçamento.
- [x] Editorial: revisar texto das áreas em apps/web/src, preservando resultados, permissões e consequências.
- [x] Aparência: integrar paleta clara violeta, navegação e espaços da prévia em panel-appearance.css; preservar movimento reduzido e toque.
- [x] Verificar typecheck, lint, formatação, testes focados e CI completa; revisar diff independente.
- [x] Publicar apenas dist do frontend pelo script atômico existente, conferir hashes públicos e saúde, registrar evidência e rollback.

Riscos a verificar: ficha fechada no desktop reabre; contexto no celular não desaparece; pendências continuam acionáveis; rascunho não implica publicação; navegação não dispara requisições desnecessárias.
