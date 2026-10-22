# Painel a cada 15 minutos e custo do Neon Free (candidato)

Status 21/10/2026: **candidato na branch `integration/neon-free-ready-20261021` (PR #257); não implantado**. Nenhuma economia foi medida.

## Decisão

O usuário definiu que o painel atualiza automaticamente a cada 15 minutos, mantendo o WhatsApp como canal principal de acompanhamento. A mudança é a menor possível:

- remover os quatro pollers visíveis de 3 segundos (painel, conversa aberta, métricas e configurações);
- manter o carregamento ao abrir/trocar telas, após mutações e em refresh explícito; a troca de página recarrega as coleções e reinicia o ciclo de 15 minutos;
- não adicionar SSE, push, polling curto por atividade, mouse ou teclado;
- preservar workers duráveis, `HUMAN_ACTIVE` de 15 minutos, retries, leases, RLS e idempotência.

`apps/web/src/auto-refresh.ts` agenda a próxima atualização 15 minutos depois que a anterior termina. O teste com fake timers confirma que nada é chamado antes de 15 minutos, que o ciclo se repete, que `restart` adia e que `stop` cancela.

## Estimativa ilustrativa

Premissas oficiais do Neon Free: compute mínimo de 0,25 CU, autosuspensão após 5 minutos ociosos e franquia de 100 CU-h por projeto/mês.

- 30 dias = 720 horas.
- Um wake a cada 15 minutos mantém o compute ativo por cerca de 5 minutos por janela, ou 1/3 do tempo.
- 240 horas ativas × 0,25 CU = **60 CU-h por 30 dias**, como ilustração.

Esse número **não é uma medição nem uma garantia**. Login/Better Auth, probes, mutações do painel, migrações, retries, uso real e outros produtores podem aumentar o consumo ou impedir a autosuspensão. O valor medido deve vir do console da Neon em ambiente isolado; a franquia de 100 CU-h também não é uma promessa de disponibilidade.

## Workers, liveness e testes

- Webhook persiste a mensagem e o job na mesma transação e só então acorda o worker; o banco continua sendo a fonte de verdade.
- Recuperação ociosa e `HUMAN_ACTIVE` continuam em 15 minutos, com retries e leases existentes.
- `/health` não executa SQL. `/readiness` mantém apenas a verificação necessária (`SELECT 1`); não faz varredura profunda.
- Testes comuns usam PostgreSQL local descartável, não Neon de produção. Mídia permanece no B2 privado com retenção aprovada.
- Evidência anterior a esta mudança: o run de CI `39637500080` no HEAD `06272b0` falhou em `e2e/platform-admin.spec.ts:130` (`support entry is exclusive while tenant validation is pending`, `pulso-support-tenant` nulo) e marcou como flaky `e2e/panel.spec.ts:212`; 48 testes passaram. A entrada de suporte não foi alterada por este candidato e continua sendo falha existente, não regressão do refresh.

## Limites

Este candidato não conclui a retomada operacional. Identidade/auth, tenant e configuração da base nova, consumo real em CU-h, backup/rollback testado, CI/E2E verdes e smoke de WhatsApp/painel continuam pendentes. Não houve merge em `main`, deploy, cutover, troca de WABA ou envio de WhatsApp nesta entrega.
