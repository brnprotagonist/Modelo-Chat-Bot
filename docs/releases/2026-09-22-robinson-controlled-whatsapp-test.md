# Teste controlado do Playbook Robinson no número Pulso

Data: 22/09/2026
Issue: #143
PR funcional: #145
Merge: `2c61d49fbf5fc8d35dbc843755ae48a1117e47f7`
Status: **ATIVO PARA TESTE CONTROLADO**

## Objetivo

Validar o Playbook Robinson & Robinson Tapeçaria no mesmo número de WhatsApp já usado pelo ambiente controlado da Pulso antes de vincular o cliente real.

O Phone Number ID não foi reatribuído entre tenants. O tenant `pulso-controlled-test` continua dono das integrações existentes e recebeu temporariamente um Playbook Robinson de teste.

## Runtime publicado

- Railway deployment: `4cfd1ca5-50ae-448f-ba84-beed830be490`;
- commit: `2c61d49fbf5fc8d35dbc843755ae48a1117e47f7`;
- `/health`: `200`, `{"status":"ok"}`;
- `/readiness`: `200`, banco `ok`;
- `SALES_WORKER_ENABLED=true`;
- modelo: `deepseek/deepseek-v4.1-flash`;
- allowlist controlada mantida;
- zero jobs de conversa pendentes no momento da ativação.

## Playbook

Playbook anterior do tenant controlado: `0.7-demo`.

Playbook ativo para o teste: `0.4-robinson-test-20260922`.

O conteúdo publicado usa o snapshot aprovado de:

- `docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md`;
- `docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md`.

A versão de teste é imutável. Não reutilizar `0.4` do tenant Robinson para este tenant controlado.

## Validação antes da ativação

- lint: PASS;
- typecheck: PASS;
- preflight: PASS;
- CI `engineering`: PASS;
- Core + Client Evals com banco isolado na CI: PASS;
- migrations/readiness/backup-restore/E2E da CI: PASS;
- API local: 73 passed, 92 skipped, 0 failed; os skips dependiam de banco isolado e foram cobertos pela CI;
- Client Evals críticos com `deepseek/deepseek-v4.1-flash`: **12/12 PASS**;
- smoke de identidade sem envio de WhatsApp: o modelo respondeu como `Assistente virtual da Robinson & Robinson Tapeçaria`, mesmo com o nome interno histórico do tenant controlado.

## Proteção contra contaminação do teste

Havia uma oportunidade histórica do período Pulso Demo com memória persistente nas chaves `business_segment`, `commercial_intent` e `desired_capability`.

Nenhum histórico foi apagado. Essa memória foi marcada como expirada em `2026-09-22T20:18:24.919Z` durante o teste Robinson, deixando `active_memory_rows=0` antes da liberação do WhatsApp.

## Correções incluídas

- catálogo curado passa a fazer parte do snapshot realmente entregue ao Context Pack;
- regras globais do Motor não presumem mais que o tenant público se chama Pulso;
- garantia/pós-venda segue a regra aprovada do Playbook e mantém cobertura sob decisão humana;
- conflito de conhecimento irresolvido exige handoff humano;
- uma saída do modelo fora do schema recebe apenas uma tentativa de reparo e continua sujeita à validação completa antes de qualquer ação.

## Rollback

Se o teste precisar ser interrompido:

1. reativar a versão já publicada `0.7-demo` no `active_playbooks` do tenant `pulso-controlled-test`;
2. manter o mesmo Phone Number ID, sem reatribuição entre tenants;
3. reativar somente a memória histórica marcada como expirada neste rollout, se o ambiente voltar a ser usado para a demonstração Pulso;
4. confirmar zero jobs pendentes, `/health` e `/readiness` antes de retomar mensagens.

O rollback não exige excluir a versão Robinson de teste e não exige alterar o número Meta.

## Próximo passo

O usuário pode iniciar uma conversa real pelo mesmo número da Pulso usando um cenário de Tapeçaria. O teste deve observar identidade, descoberta curta, materiais, fotos/áudio, orçamento humano e handoff. O rollout no tenant/número real da Robinson permanece pendente até a validação manual deste teste.
