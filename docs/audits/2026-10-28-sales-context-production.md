# Contexto comercial publicado — 28/10/2026

## Artefato e validação

- Publicação autorizada pelo proprietário para as correções do Meu Assistente, sem merge.
- Artefato: `758e6d080a1a1099d3573eb1d6811aed4c02414f`, PR #281, Issue #280.
- Release ativa: `/home/ubuntu/pulso/releases/20261028-assistant-context-280`.
- Corte concluído aproximadamente às 14h13 de Brasília (17h13 UTC).
- CI do artefato aprovada nos runs `40732119941` e `40732129655`: 325 testes de unidade, 10 Core + 27 Client Evals e 69 cenários E2E. No primeiro run, 68 E2E passaram diretamente e um após retry no teste preexistente de rolagem `e2e/panel.spec.ts:217`, asserção na linha 271. Novos cenários passaram sem retry.
- Validação local final: 32 testes focados, typecheck API, lint, preflight, formatação, sintaxe Python e diff check aprovados.
- Revisão independente comparada à base publicada `47e30d7`: sem achados novos acionáveis. As propostas intermediárias de incluir orçamento permanentemente e recuperar todo histórico em qualquer nova intenção foram removidas antes da publicação.

## Prova real limitada

Três execuções isoladas de uma chamada Eve/DeepSeek ao longo do refinamento, sem Luna, áudio, banco ou sender externo. A última usou o artefato final, com hashes de fonte conferidos, e reproduziu segmento, dor, pedido de preço e resposta de volume da captura do proprietário.

Resultado final: `calls=1`, `action=HANDOFF`, fatos estruturados de segmento/dor/50 preservados e nenhuma nova pergunta. Resposta sintética: “Vou chamar o responsável pra continuar com você por aqui.” A ausência de envio externo foi preservada. O smoke verifica o comportamento em uma geração; não garante toda geração futura. Tokens e custo faturado não foram medidos.

## Backup e corte

Restauração independente aprovada às 17h01 UTC: 33 tabelas, 28 migrations e migrations candidatas verificadas na cópia. Nenhuma migration nova nesta correção. Dump privado retido em `/home/ubuntu/pulso/configurator-276-rvzx7scf`, com diretório 700 e dump 600 pelo procedimento existente. Prova: `/home/ubuntu/pulso/20261028-assistant-context-280-restore.json`.

O corte exigiu que a release anterior ainda fosse `20261028-assistant-real-ai-280`. A configuração privada anterior foi preservada em `runtime.env.pre-20261028-assistant-context-280`, modo 600; invariantes de configuração não relacionados foram conferidos pelo script. O caminho anterior permanece disponível para rollback.

## Pós-publicação

Symlink ativo confirmado. `pulso-api.service`, `pulso-panel.service` e `pulso-dashblock-tunnel.service` ativos. API `/health` e `/readiness`, painel interno e Eve `/eve/v1/health` retornaram HTTP 200 após o corte.

Nenhuma configuração comercial do proprietário, catálogo ou Playbook foi publicada por essa operação. Modelos e runtime preservados: Luna somente configuradora; Eve/DeepSeek no atendimento e simulador. Não houve merge ou mensagem real de WhatsApp. A interface não mudou nesta correção; o teste de atendimento usa as novas instruções e seleção de contexto.

## Economia e limites

Uma consulta por envio explícito; sem IA adicional para resumir ou revisar a resposta e sem retry automático no adapter direto. Teto de cinco seções relevantes preservado. Respostas sem assunto próprio podem aproveitar até seis mensagens recentes do cliente para seleção. Novas intenções priorizam a mensagem atual; não se amplia autoridade comercial ou confiança no conteúdo do cliente.

Confirmações mais amplas e evidências multimodais podem continuar dependendo das regras/fundamentos presentes no recorte; essa limitação já existia na base publicada e não foi tratada como regressão nova. O histórico completo recebido continua disponível ao modelo. Nenhuma promessa de redução percentual de cobrança foi feita.
