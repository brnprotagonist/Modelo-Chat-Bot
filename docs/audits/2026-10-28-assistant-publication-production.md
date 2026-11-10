# Publicação e validação comercial — 28/10/2026

Artefato candidato final: `44c6fa2efc839e21f9c19ccaf9d3ca94e07dbe9f`, PR #281.
Release candidata: `/home/ubuntu/pulso/releases/20261028-assistant-publication-280`.

## Diagnóstico

Consulta somente leitura confirmou versão 2 ativada às 20h19min31s UTC. O atendimento posterior foi rejeitado pelo validador comercial. Reprodução isolada usando snapshot e Playbook publicados confirmou o preço correto de R$ 550 e rejeição por diferença de pontuação no nome completo do serviço. Nenhuma espera de propagação foi identificada.

## Provas

- Teste de regressão vermelho antes da correção, verde após normalização restrita.
- Treze testes de preço aprovados na revisão final; 53 testes focados de integração/contexto/estilo aprovados na candidata inicial.
- Quinze E2E de revisão/publicação passaram no Brave sem retries. Após ajustes móveis, 29 E2E focados passaram sem retries, incluindo perda de confirmação e consulta sem outro POST.
- Primeiro CI aprovado em unidade e evals, reprovado em dois casos de composer móvel. Altura corrigida, preservadas as asserções completas de viewport.
- Revisão independente identificou associação de preço a serviço abreviado após vírgula. Corrigida com restrição do predicado entre nome completo e valor; novas regressões cobrem outro serviço abreviado e não cadastrado.
- Smoke real da candidata inicial: versão 2, preço R$ 550, validação aprovada, uma chamada comercial, sem banco ou sender. Na candidata final, preservada a mesma frase financeira e coberta pela regressão; sem nova chamada paga para repetir o caso.
- Total real deste diagnóstico: duas chamadas comerciais, uma para reproduzir a rejeição e outra para provar a candidata. Sem Luna ou transcrição nesta correção; modelos preservados.
- Backup restaurado renovado às 21h54 UTC: 33 tabelas, 29 migrations e candidata verificadas. Dump privado `/home/ubuntu/pulso/configurator-276-6va94k68`; prova `/home/ubuntu/pulso/20261028-assistant-publication-280-restore.json`.

## Ativação

CI integral aprovada no run `40775532027`: 344 testes, 10 Core + 27 Client Evals e 71 E2E aprovados (70 diretos e um retry no teste preexistente de rolagem `e2e/panel.spec.ts:217`). Revisor confirmou o P1 resolvido no escopo estático, sem outra falha concreta. Hashes dos oito arquivos de código da candidata conferidos contra o commit, sem divergência.

Corte autorizado concluído às 19h03 de Brasília (22h03 UTC). Release ativa confirmada `20261028-assistant-publication-280`; anterior `20261028-assistant-alignment-280` preservada para rollback. Não há nova migration nesta correção; 29 migrations verificadas. Configuração privada anterior preservada em `runtime.env.pre-20261028-assistant-publication-280`, modo 600; invariantes não relacionados conferidos pelo procedimento.

Após corte: API `/health` e `/readiness`, painel interno e Eve `/eve/v1/health` HTTP 200. Serviços API, painel e túnel ativos. Controle da conversa de teste consultado somente em leitura antes do corte: `AI_ACTIVE`. Nenhum catálogo/perfil comercial foi republicado pela operação. Sem merge.

## Operação

A publicação já é transacional e passa a valer nas próximas mensagens atendidas pela IA. Não altera mensagens já enviadas nem retoma chats assumidos por humanos. O painel distingue rascunho, publicação em andamento, confirmação pendente e versão ativa. GET confirma o estado registrado no backend; não atesta entrega de uma mensagem pela Meta. Não houve envio real de WhatsApp ou alteração do catálogo/perfil do proprietário pelos smokes.
