# Áudio e alinhamento comercial — publicado em 28/10/2026

Artefato candidato: `22b491fd36d876140ad68aa5cf3462f801115e2b`, PR #281, sem merge.
Release preparada: `/home/ubuntu/pulso/releases/20261028-assistant-alignment-280`.

## Provas antes do corte

- 343 testes em 49 arquivos aprovados e 32 E2E no Brave, banco limpo, sem retries.
- Tipos, lint, formatação, preflight e diff check aprovados.
- Smoke real isolado: uma chamada de transcrição, uma Luna e uma comercial Eve/DeepSeek. Fala portuguesa sintética de 13,44 segundos compreendida. Consultoria extraída em R$ 150 por unidade e treinamento em R$ 550 por curso completo de três dias; resposta comercial informou R$ 550 pelo curso completo. Sem banco ou sender externo nesse smoke.
- Backup restaurado às 20h00 UTC: 33 tabelas e 28 migrations existentes; nova migration aplicada e verificada na cópia. Dump privado em `/home/ubuntu/pulso/configurator-276-mfbe36gv`; prova `/home/ubuntu/pulso/20261028-assistant-alignment-280-restore.json`.
- Revisão anterior da integração identificou interpolação de escopo livre no Playbook e mensagem genérica de conflito; ambos corrigidos. A regressão do escopo está testada. Novo revisor estático de áudio não encontrou bloqueadores no diff recebido. Acesso direto dos novos subagentes ao Gate falhou com 429; o segundo revisor também perdeu a conexão com o modelo. Não se atribui a eles uma validação que não fizeram.

## Ativação

CI integral aprovada no run `40759633651`: 343 testes, 10 Core + 27 Client Evals e 71 cenários E2E aprovados. Foram 70 E2E diretos e um após retry no teste preexistente de rolagem `e2e/panel.spec.ts:217`. Os 32 cenários focados locais passaram sem retries.

Corte autorizado concluído aproximadamente às 17h12 de Brasília (20h12 UTC). Release ativa confirmada `20261028-assistant-alignment-280`; anterior `20261028-assistant-context-280` preservada. Hashes dos 37 arquivos de código da candidata conferidos contra o commit, sem divergências. Migração expansiva aplicada antes do corte. Configuração privada anterior preservada em `runtime.env.pre-20261028-assistant-alignment-280`, modo 600; invariantes não relacionados conferidos pelo procedimento.

Pós-corte: API `/health` e `/readiness`, painel interno e Eve `/eve/v1/health` HTTP 200. Serviços API, painel e túnel ativos. Não houve merge, envio de WhatsApp ou publicação de configuração comercial do proprietário. A validação pós-corte foi de infraestrutura; o smoke real e os testes de interface ocorreram na candidata antes da ativação.

## Limites

Luna exclusivo da configuradora, modelo comercial e runtime existentes preservados. Cada teste explícito faz uma chamada comercial, sem regeneração automática. A transcrição permanece editável e não dispara configuração sozinha. Snapshot salvo é usado no teste; somente a publicação OWNER ativa o conjunto no WhatsApp. Mesmos dados e regras não significam respostas literalmente idênticas entre gerações. Nenhuma configuração comercial real do proprietário foi alterada pelo smoke.
