# Meu Assistente conversacional - plano de execucao da Issue #276

Status: **aprovado pelo usuario para o Codex implementar**, nao implementado nem publicado.
Data: 26/10/2026. Issue: https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/276
Base existente: #273 (perfil/publicacao/historico), #266 (catalogo), #263 (simulador), #261 (orientacoes), #244 (produto SaaS).

## Objetivo

Substituir o formulario tecnico inicial de "Meu Assistente" por uma **IA configuradora** que conversa com o proprietario por texto ou audio e monta o atendimento de WhatsApp. Desktop: configuradora a esquerda e simulador WhatsApp a direita. Mobile: chat primeiro e alternancia para a previa. Manter os campos manuais em "Configuracoes avancadas" e preservar tudo que ja funciona.

A IA configuradora e diferente da Eve (IA comercial). O configurador cria propostas/rascunhos; **nao conversa com clientes reais, nao publica sozinho e nao altera Motor, Playbook, pagamento, Meta ou Whatsapp**.

## Conversa guiada e criterios obrigatorios

Inicio natural: "Oi! Vou preparar o atendimento da sua empresa. Voce pode me responder por texto ou audio. Como quer chamar seu assistente?"

Fazer uma pergunta principal por vez, adaptar o texto ao negocio, nao insistir no que ja foi respondido. Sete informacoes que precisam ser perguntadas ou explicitamente marcadas pendentes:

1. **Identidade**: nome do assistente e nome da empresa (aproveitar empresa selecionada).
2. **Negocio**: o que a empresa faz, principais produtos/servicos e perfil do publico.
3. **Objetivo**: qual deve ser a funcao inicial (responder, qualificar, pedir dados, encaminhar orcamento etc.). Nao prometer automacao ainda inexistente.
4. **Personalidade**: simpatica/proxima, profissional/objetiva ou descontraida/acolhedora, com preferencias de concisao.
5. **Preco fixo**: perguntar expressamente se ha preco fixo. Se sim, coletar **produto/servico, valor, moeda e unidade** de cada item, validar e pedir confirmacao humana; se nao, registrar que depende de orcamento. Nunca inventar preco, desconto, prazo ou disponibilidade.
6. **Dados para atender**: o que pedir ao cliente antes de orcamento/encaminhamento (fotos, medidas, regiao, data etc.) ou declaracao de que nada e obrigatorio.
7. **Handoff e limites**: quando chamar humano; o que nao deve prometer/confirmar. Regras inviolaveis do Motor tem precedencia.

Perguntas extras apenas se relevantes: regiao, horario, FAQ, pagamentos e agendamento. Resposta "nao sei" e valida como PENDENTE; nao fabricar informacao nem bloquear a criacao de um rascunho incompleto. Antes de publicar, sinalizar lacunas importantes e exigir revisao.

Permitir correcoes via linguagem natural ("troque o nome", "nao tenho preco fixo", "quero um tom mais formal"). Mostrar progresso simples e resumo de tudo entendido. Acoes: **Corrigir**, **Testar atendimento**, **Salvar rascunho** e **Publicar** (esta ultima so apos revisao/confirmacao expressa do OWNER).

## Contratos e limites de seguranca

- Uma chamada por mensagem enviada, nunca polling para IA. Usar estado estruturado de sessao e resposta JSON validada por Zod. Campos sugeridos: `assistantName`, `personality`, `objectiveText`, `instructionsText`, `businessSummary`, `pricingPolicy`, `proposedCatalogEntries`, `missingFields`, `nextQuestion` e `readiness`. Os campos adicionais sao estado de configuracao, NAO autorizacao de novas tabelas sem necessidade.
- Dados gerados por IA sao **nao confiaveis**. O backend valida schema, limites, tenant/OWNER, revisao/concorrencia e preco antes de usar os endpoints de rascunho e catalogo. Nunca permitir que conversas se tornem prompt privilegiado da Eve.
- Salvar/retomar progresso no menor armazenamento seguro possivel, tenant-scoped; ao trocar de empresa/conta, limpar estado local. Tratar conflito 409 preservando edicoes; erros 401/403/429 e limite de gasto. Respeitar retencao e privacidade; minimizar PII e nao registrar audio bruto em logs.
- Rascunho nao muda atendimento. Perfil e catalogo sao publicados separadamente por OWNER, com confirmacao, versao, auditoria e rollback ja implementados. **Nunca criar rota self-service para publicar Playbook.**
- Simulador visual ja existente: previa gratuita e deterministica, teste com IA separado e limitado, sem enviar mensagem WhatsApp nem criar oportunidade. Restringir catalogo a dados aprovados; manter guardrails de HUMAN_ACTIVE, pagamento, PIX e WON.

## Modelo e custos

Usar **`openai/gpt-6-luna` somente no configurador** via Vercel AI Gateway ja utilizado. Configurar chave/modelo/flag isolados da Eve; **nao alterar `AI_GATEWAY_MODEL` global ou modelo de atendimento WhatsApp**. Resposta estruturada, baixa configuracao de raciocinio quando suportada, timeout, maxOutputTokens, limites por sessao/tenant e contadores de uso/custo. Caso provider indisponivel, erro amigavel sem repetir automaticamente chamadas caras.

Fonte verificada em 26/10/2026: https://vercel.com/ai-gateway/models/gpt-6-luna . Precificacao **a partir de** US$ 0.10/M tokens entrada e US$ 0.50/M saida; valores podem variar por provedor, reasoning e cache. Cenario ilustrativo de 30.000 entrada + 5.000 saida: US$ 0.0055 / configuracao, ou US$ 5.50 por 1.000, sem audio, testes de IA, WhatsApp, infra e impostos. Sao HIPOTESES, nao consumo medido. Nao pressupor creditos gratis disponiveis; instrumentar usage, quota e custo real antes de escalar.

## Audio no primeiro release

Reutilizar **o adaptador** de transcricao existente do WhatsApp, sem compartilhar transporte/webhook Meta: `apps/api/src/media-providers.ts` chama Gateway `/v4/ai/transcription-model`; default em `apps/api/src/config/env.ts` e `google/gemini-3.5-transcribe`. Adicionar rota autenticada/tenant-scoped para audio do painel, com permissao OWNER, limite de tamanho/duracao, formatos suportados, timeout, rate limit, descarte seguro e medicao de custo. Gravar e/ou anexar audio no web, incluindo fallback se microfone negado; exibir texto transcrito **editavel antes de enviar a IA**. Nenhuma midia vai ao WhatsApp.

Preco de transcricao separado: https://vercel.com/ai-gateway/models/gemini-3.5-transcribe anuncia US$ 2/M input e US$ 12/M output; nao estimar por minuto sem dados medidos.

## Reuso obrigatorio antes de escrever codigo

- UI atual: `apps/web/src/assistant.tsx`; simulador `apps/web/src/assistant-simulator.tsx` e `apps/web/src/assistant-preview.ts`; catalogo `apps/web/src/assistant-catalog.tsx`.
- Endpoints de draft, publish, catalogo, simulacao e autorizacao: `apps/api/src/app.ts`, `apps/api/src/assistant-simulation.ts`.
- Persistencia, versoes, RLS, auditoria: `packages/database/src/assistant.ts`.
- Transcricao: `apps/api/src/media-providers.ts` e `apps/api/src/config/env.ts`.
- Testes: `apps/api/tests/assistant-draft.test.ts`, `apps/api/tests/assistant-simulation.test.ts`, `e2e/meu-assistente.spec.ts`.
- Inspecionar o codigo atual, chamadores e estado real de cada caminho, pois a main pode ter avancado.

## Implementacao por tracer bullets para Codex

**A. Texto e perguntas**: interface chat-first + estado estruturado e 7 requisitos adaptativos + extracao com Luna + salvar/revisar rascunho + limites de tokens. Testar primeira conversa, correcao, lacunas, preco nao confirmado, prompt injection, limite/quota, autorizacao e isolamento.

**B. Audio e transcricao**: gravar/anexar pelo painel, transcrever por adaptador do Gateway, permitir editar texto antes de enviar. Testar permissoes mobile, formato, tamanho/duracao, timeout, falha, tenant/OWNER, custo e ausencia de logs de audio.

**C. Preview, catalogo e publicacao**: conectar fluxo A/B aos endpoints existentes, simulador livre de efeitos externos, resumo humano, publicacao OWNER confirmada, historico/rollback e opcao avancada. E2E desktop/mobile: refresh, troca de tenant, conflitos, valores aprovados, sem envio WhatsApp.

Cada entrega deve ter comportamento observavel, testes e commit focado; documentar limites/riscos. Evitar novo framework, agente ou servico externo se codigo existente bastar.

## Gates e restricoes

Ler `AGENTS.md`, `CONTEXT.md`, `docs/CURRENT-STATE.md`, `docs/WORKFLOW.md` e Product Gate. Seguir Issue #276 e contratos de produto. Testes unitarios/API e Postgres descartavel com RLS FORCE, avaliacao de riscos comerciais, E2E desktop/mobile, typecheck/lint/format e Core/Client Evals se afetar decisao de vendas. Usar o worktree da propria tarefa, nunca alterar os worktrees de #273, #269 ou #275. Sem reescrever historico, merge, deploy ou migration REAL sem autorizacao posterior; nao mexer em Meta, WABA, webhook, numero final 4565, coexistencia e nem no Playbook ativo. **Nao usar GPT-6 Astra sem solicitar autorizacao**.

## Prompt de inicio para o Codex

"Implementar a Issue #276 usando `docs/engineering/MEU-ASSISTENTE-CONVERSACIONAL-276.md`. Conferir AGENTS.md/CONTEXT.md/CURRENT-STATE/WORKFLOW/Product Gate e estado de main/worktrees. Implementar A, B e C com menores mudancas corretas, reutilizar backend de #273 e simulador/catalogo, configurar Luna so para IA configuradora e audio pelo transcriber atual. Nao modificar Eve nem Meta. Testar auth/RLS, tenant isolation, custo, seguranca comercial e E2E. Criar commits e PR em brnprotagonist/Modelo-Chat-Bot, sem merge, deploy, production migration, Astra ou mudancas no PR #269."
