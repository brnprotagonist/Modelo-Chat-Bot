# Consumo de IA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Registrar consultas de IA e impedir novas consultas acima do teto mensal de cada empresa.

**Architecture:** Reutilizar PostgreSQL/RLS e os adapters atuais. Um store de consumo reserva a capacidade antes da consulta; um wrapper registra resultado e somente medições reportadas. Settings exibe o período e permite ao proprietário alterar o teto sem mudar atendimento manual ou os modelos.

**Tech Stack:** TypeScript, PostgreSQL, Fastify, React, Vitest e Playwright; sem dependência nova.

**Spec:** [Critérios da issue #305](../../engineering/AI-USAGE-GUARD.md).

## Global Constraints

- Preservar modelos, provedores, quotas existentes e isolamento RLS.
- Mês UTC; teto em consultas da aplicação, anulável; zero pausa.
- Dados ausentes são desconhecidos, jamais zero.
- Não equivale a teto financeiro ou a número de requisições internas de um provedor.
- Nenhum conteúdo de conversa, áudio, mídia ou metadado bruto no ledger.
- Intake/manual disponíveis; limite não autoriza mensagem externa.
- Sem merge, deploy, migração de produção ou inferência real nesta implementação.

## Review Focus

- Processo morre depois de iniciar: reserva permanece contada; nenhuma restituição presumida (tarefa 1/2).
- Processo retoma reserva já expirada: início condicional impede chamada não contabilizada (tarefa 1/2).
- Política muda durante consultas concorrentes: lock e versão evitam excesso e edição perdida (tarefa 1/4).
- Eve entrega custo parcial ou mais de um passo: relatório explicita medições ausentes e agrega passos conhecidos sem conteúdo (tarefa 2).
- Limite após mídia, antes da decisão: nenhuma chamada extra e atenção humana sem autoenvio (tarefa 3).

---

### Task 1: Reserva persistente e isolamento

**Files:** criar `packages/database/migrations/0035_ai_usage.sql`, `packages/database/src/ai-usage.ts`, `packages/database/tests/ai-usage.test.ts`; compor em `packages/database/src/index.ts`.

**Interfaces:** `createAiUsageStore(pool: Pool)` fornece `reserveAiCall({tenantId,source,model})`, `startAiCall(tenantId,id)`, `cancelAiCall(tenantId,id)`, `finishAiCall(tenantId,id,outcome,usage)`, `getAiUsage(subject,tenantId,scope)`, `setAiUsageLimit(subject,tenantId,{monthlyCallLimit,revision},scope)`. Fonte é enum SALES/SIMULATION/CONFIGURATOR_TEXT/CONFIGURATOR_AUDIO/MEDIA_TRANSCRIPTION/MEDIA_INTERPRETATION. IDs UUID; status RESERVED/STARTED/SUCCEEDED/FAILED/CANCELLED. Usage: inputTokens/outputTokens/costMicroUsd/providerCalls, cada medição anulável.

- [x] Escrever teste: limite 2, dez reservas simultâneas aceitam exatamente 2; tenant B não perde capacidade; MEMBER e empresa errada não alteram política.
- [x] Rodar teste com banco descartável e observar falha pela interface inexistente.
- [x] Criar políticas e ledger com RLS forçada e índices por empresa/período. Reserva e mudança de política usam lock da mesma linha por empresa. Mês vem do relógio UTC do PostgreSQL.
- [x] Testar estorno de RESERVED, início proibido depois de expiração/cancelamento, STARTED não expira/restorna, finalização idempotente, limites 0/null, revisão concorrente e período anterior sem afetar mês atual.
- [x] Rodar integração com role NOBYPASSRLS, confirmar aprovação e commitar store/migração/testes.

### Task 2: Medição no ponto da consulta

**Files:** criar `apps/api/src/ai-usage.ts`, `apps/api/tests/ai-usage.test.ts`; ajustar `apps/api/src/sales/{contracts,openai,eve}.ts` e testes existentes desses adapters.

**Interfaces:** `runMeteredAiCall<T>({database,tenantId,source,model,signal?,run:(reportUsage)=>Promise<T>}): Promise<T>`; erro tipado `AiUsageLimitError`. Callback por chamada, sem acumulador global. Mantém o callback existente de OpenAI para avaliações.

- [x] Escrever testes: reserva negada chama provedor zero vezes; exceção/timeout conta tentativa com uso desconhecido; início expirado não chama provedor; abort antes do início libera somente RESERVED.
- [x] Rodar e observar falha antes do wrapper.
- [x] Implementar reserve → start persistido → run → finish. Falha de persistência impede iniciar; falha após consulta nunca libera capacidade.
- [x] Testar e extrair de eventos Eve apenas step.started/step.completed/step.failed: modelo e números finitos não negativos. Somar passos; nenhuma leitura de conteúdo ou metadata bruto. Valores parciais/ausentes não viram zero ou custo completo.
- [x] Rodar os testes e commitar wrapper/medição.

### Task 3: Todos os pontos de consulta e pausa segura

**Files:** `packages/database/src/sales.ts`, `packages/database/src/notifications.ts`, `apps/api/src/sales/worker.ts`, `apps/api/src/app.ts`, `apps/api/src/assistant-configurator-routes.ts`, `apps/api/src/media.ts`, `apps/api/src/media-providers.ts`, `apps/api/src/assistant-configurator.ts` e testes de integração relacionados.

**Interfaces:** acrescentar `pauseSalesGenerationForAiLimit(job): Promise<void>` no store comercial: conclusão da geração e pendência CRITICAL_BLOCK/AI_USAGE_LIMIT no mesmo commit de banco, sem alterar controle humano/IA. O scheduler de notificações exclui somente esse par de tipo/motivo, tanto no cálculo de próxima execução quanto no claim. Resolução em próxima resposta bem-sucedida ou ação humana autorizada. Usar wrapper da tarefa 2 uma vez por consulta externa; os adapters de mídia aceitam callback opcional de uso, preservando o retorno atual. Manter a cota existente do simulador/configuradora.

- [x] Acrescentar regressão em cada caminho que prova zero chamadas quando teto=0 e uma tentativa para cada retry explícito.
- [x] Observar falha; ligar a reserva imediatamente antes da chamada externa, depois das validações/preparação sem custo.
- [x] Tratar limite no worker com encerramento seguro e pendência humana existentes, sem resposta WhatsApp ou retry contínuo. Rotas retornam 429 com código distinguível e mensagem útil.
- [x] Testar mídia que consome a última vaga, decisão seguinte bloqueada, envio determinístico sem IA e HUMAN_ACTIVE preservados; nenhuma alternativa contorna o wrapper.
- [x] Rodar integrações/evals e commitar ligação dos caminhos.

### Task 4: Configurações, prova integrada e revisão

**Files:** criar `apps/api/src/ai-usage-routes.ts`, `apps/web/src/ai-usage.tsx`, `e2e/ai-usage.spec.ts`; registrar em `apps/api/src/app.ts` e na área de empresa existente `apps/web/src/settings.tsx`; passar a empresa exibida por `apps/web/src/app.tsx`; acrescentar estilos pontuais.

**Interfaces:** GET/PUT `/api/settings/ai-usage` autenticados. GET agrega período UTC, limite, revisão, resultado/uso por origem, custo reportado e contagem de consultas sem medição. PUT valida `{monthlyCallLimit:number|null,revision:number,expectedTenantId:string}`; somente OWNER altera. O contexto esperado é comparado à empresa autenticada; nunca escolhe o tenant alvo.

- [x] Escrever regressões API para 401/403/tenant cruzado, valores inválidos/409; observar falhas, registrar rotas e validar.
- [x] Escrever E2E: proprietário define 0, simulador é bloqueado sem inference, painel mostra pausa; aumenta limite e faz consulta fake explícita; MEMBER lê sem salvar. Erro conserva tela sem inventar zero; sessão nova não recebe cache antigo.
- [x] Implementar card com estados honestos, aviso a 80%, confirmação do valor salvo pelo servidor, 0=pausa e sem limite explícito. Acesso por teclado e 375px; sem polling frequente.
- [x] Rodar tipos/lint/formato/preflight, testes/evals, migration/readiness/restore e E2E; verificar previews desktop/mobile.
- [x] Revisão independente, corrigir achados com prova, registrar evidência, atualizar CURRENT-STATE e abrir PR sobre #304. Só marcar ready com CI do HEAD aprovado.

Não declarar C05 financeiro integral concluído. Limite monetário estrito depende de capacidade/contrato do provedor e precisa de avaliação própria após medir consumo real.
