# CRM integrado — evidências de validação

Issue #283. Branch `feat/crm-automation`, baseada na versão validada de Meu Assistente (`a715375`). Coexistência permanece em standby.

## Evidências locais em 29/10/2026

- Política e API/banco real: 11 testes aprovados, incluindo tenant isolation com papel PostgreSQL NOBYPASSRLS, revisão concorrente, campos tipados, preservação manual, idempotência, recuperação após falha provocada e exclusão de eventos por privacidade.
- Worker: primeira mensagem cria oportunidade e aplica CRM com uma inferência e uma resposta; teste aprovado. Os 39 testes do arquivo sales-worker também passaram na regressão.
- Brave com API e PostgreSQL descartável: cadastro, edição, persistência após reload e viewport mobile aprovados (1 cenário).
- Typecheck da API corrigido após detectar incompatibilidade de propriedade opcional. Lint e tipos do painel aprovados antes do último ajuste de formatação.

## Gates ainda abertos

- Suíte completa em andamento; detectada falha no teste de Playbook com banco reutilizado. É necessário reproduzir em banco limpo antes de atribuir causa ou liberar produção.
- Ampliar cobertura de interface para configuração, Kanban e troca de sessão.
- Revisão independente de segurança em andamento por trechos de código; conector dos subagentes retornou HTTP 429.
- Conferir diff final, evals, CI e plano de aplicação/rollback da migração 0031.

Nenhum merge, deploy ou migração de produção realizado. CRM continua desabilitado por padrão (`CRM_ENABLED=false`). Este documento registra progresso e não certifica prontidão para produção.
