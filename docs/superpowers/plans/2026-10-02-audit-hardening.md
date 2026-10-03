# Correções da auditoria — plano de implementação

> Execução autorizada pelo usuário em 02/10/2026 após a revisão do relatório. Usar diagnóstico, testes de regressão e revisão integrada; avançar sem novas aprovações para mudanças locais reversíveis.

**Objetivo:** corrigir os problemas comprovados e preparar os demais itens da auditoria para validação operacional.

**Arquitetura:** manter o monólito modular, as transações PostgreSQL e os contratos existentes. Nenhuma troca de runtime/modelo e nenhuma inferência extra.

**Stack:** TypeScript, PostgreSQL/RLS, Fastify, React, Vitest, Playwright.

**Referência:** `docs/audits/2026-10-02-project-review.md`, subordinada aos contratos atuais em `docs/product/`.

## Limites e decisões

- Preservar isolamento por tenant, autorização, idempotência e silêncio da IA durante atendimento humano.
- Usar banco local descartável; não implantar migrations ou acessar dados de produção.
- Preservar a alteração anterior em `AGENTS.md` e o relatório da auditoria.
- Usar GPT-5.6 Web / High para subagentes e arquivos distintos por tarefa.
- O mecanismo nativo de worktree retornou “Git is unavailable”; executar na branch `fix/audit-hardening` do checkout existente.
- Base conhecida: 206 testes passaram, 27 falharam e 2 foram pulados. Corrigir causas, sem enfraquecer expectativas de segurança.
- Aceite do cliente real, restore no Neon e alertas externos precisam de evidência operacional; preparar procedimentos, sem declarar esses itens concluídos localmente.

## Tarefas e evidências

### 1. Exclusão durante envio humano

Arquivos: `packages/database/src/privacy.ts`, `packages/database/src/index.ts`, testes de privacidade/banco.

- [x] Reproduzir em teste com RLS: envio em andamento, exclusão, confirmação tardia.
- [x] Bloquear conclusão da exclusão durante transporte ativo e impedir reinserção após anonimização.
- [x] Cobrir resultado incerto, tenant distinto e tentativa de novo envio após exclusão.
- [x] Executar testes de privacidade, envio humano e isolamento.

### 2. Gestão de permissões com RLS

Arquivos: `packages/database/src/settings.ts`, nova migration `0020_team_permissions_rls.sql`, testes dedicados de banco/equipe e rota correspondente se necessária.

- [x] Reproduzir SQLSTATE 42501 com role sem bypass.
- [x] Corrigir desativação/reativação autorizada mantendo filtros por tenant e proteção do OWNER.
- [x] Proibir autoedição de permissões por MEMBER, coerente com gestão dos demais integrantes.
- [x] Verificar concessão, revogação imediata, gerente, membro comum e outro tenant.

### 3. Efeitos comerciais de geração vencida

Arquivos: `packages/database/src/sales.ts`, `apps/api/src/sales/worker.ts`, testes de geração/worker.

- [x] Criar interleavings determinísticos para mensagem nova e takeover entre decisão e efeitos.
- [x] Aplicar efeitos sob a condição transacional de geração/claim vigente.
- [x] Cobrir oportunidade, pendência e orçamento sem inferência adicional.

### 4. Recuperação de notificações

Arquivos: `packages/database/src/notifications.ts`, `apps/api/src/notifications/worker.ts`, migration `0021_notification_recovery.sql` somente se necessária, testes.

- [x] Simular claim interrompido e transporte com resultado incerto.
- [x] Recuperar o estado sem repetir automaticamente um envio de resultado desconhecido.
- [x] Preservar sequência, tenant, destinatário e fechamento da pendência.

### 5. Dependências e validação reproduzível

- [x] Atualizar versões com alertas aplicáveis e lockfile; repetir audit.
- [x] Corrigir runner de evals no Windows e fixar ferramentas conforme contrato do projeto.
- [x] Classificar/corrigir fixtures e demais failures da suíte sem relaxar guardrails.
- [x] Executar lint, tipos, testes com banco, evals determinísticos, build e E2E.

### 6. Painel e documentação

- [x] Concluir logout, navegação de pendências e busca útil; retirar anexo sem implementação.
- [x] Ordenar consultas concorrentes e investigar teste de rolagem instável.
- [x] Reconciliar configuração de exemplo, fallback de origem e documentação OCI.
- [x] Preparar runbook de release/reversão/recuperação e checklist de aceite com evidência pendente explícita.

### 7. Revisão e continuidade

- [x] Revisar o conjunto com contexto independente e corrigir achados importantes.
- [x] Registrar checks finais e o que depende de ambiente/decisão externa.
- [x] Manter métricas adicionais, paginação e extrações estruturais proporcionais ao benefício comprovado; registrar próximos passos em vez de inventar metas ou validar produção por inferência.

## Foco da revisão

Envio incerto durante exclusão; atualização de linhas que deixam de ser visíveis ao RLS; membros alterando seus próprios privilégios; geração vencida depois de uma decisão válida; reinício entre claim e transporte. Cada tarefa deve demonstrar os estados de falha e sucesso antes de ser marcada concluída.

## Fechamento em 03/10/2026

Pacote local validado: 255 testes, 37 evals determinísticos, 45 E2E; lint, tipos, formato e preflight verdes. Restore local verificou 25 tabelas e 23 migrations. Revisão adicional corrigiu a ordem de locks no LOST e explicitou a fronteira entre persistência válida e bloqueio posterior do envio. Ver [registro de melhorias](../../audits/2026-10-02-improvements.md) para evidências, alerta baixo remanescente e pendências externas. Nenhum deploy ou aceite do cliente real foi executado.
