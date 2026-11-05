# CRM integrado — evidências de validação

Issue #283. O CRM organiza contatos e oportunidades existentes com etiquetas, campos tipados, funis e responsáveis. A automação reutiliza a decisão comercial aceita e preserva correções manuais, sem inferência extra. Branch `feat/crm-automation`, baseada na versão validada de Meu Assistente (`a715375`). Coexistência permanece em standby.

## Evidências locais em 29/10/2026

As evidências desta seção registram a base `00a7b58`, anterior à escolha visual. A integração do layout C e suas verificações próprias estão em [CRM-LAYOUT-C.md](CRM-LAYOUT-C.md); o CI do novo commit precisa ser conferido separadamente no PR #284.

- Política e API/banco real: 13 testes aprovados, incluindo tenant isolation com papel PostgreSQL NOBYPASSRLS, revisão concorrente, campos tipados, preservação manual, idempotência, recuperação após falha provocada, evento inválido/obsoleto, FK composta e exclusão de eventos por privacidade.
- Worker: primeira mensagem cria oportunidade e aplica CRM com uma inferência e uma resposta; teste aprovado. Os 39 testes do arquivo sales-worker também passaram na regressão.
- Brave com API e PostgreSQL descartável: 2 cenários aprovados. Cadastro, etiqueta configurada pelo proprietário, edição, persistência após reload, viewport mobile, movimentação no Kanban e atribuição sem alteração financeira.
- Typecheck da API corrigido após detectar incompatibilidade de propriedade opcional. Lint e tipos do painel aprovados antes do último ajuste de formatação.

## Regressão e revisão

- 358 testes aprovados em 51 arquivos em banco limpo no código final. A falha anterior de Playbook foi causada por reutilizar fixture imutável de execução anterior; os 28 testes de banco também passaram isoladamente em banco novo.
- 37 evals aprovados (10 core e 27 cenários do cliente), sem falhas.
- Revisão independente concluída por trechos integrais de código; resolução registrada em `CRM-REVISAO.md`.
- Aplicação e reversão documentadas em `CRM-ROLLOUT.md`.
- Navegador: 73 cenários cobertos. A execução geral aprovou 71; as duas expectativas antigas de navegação desktop/mobile foram atualizadas para incluir CRM e passaram nas reexecuções individuais com banco limpo. Os dois cenários específicos de CRM estão entre os aprovados.
- Lint, formatação global, typecheck de API/painel e preflight locais aprovados.

## Gates ainda abertos

- CI do commit final e conferência do diff no PR #284.

Nenhum merge, deploy ou migração de produção realizado. CRM continua desabilitado por padrão (`CRM_ENABLED=false`). Este documento registra progresso e não certifica prontidão para produção.
