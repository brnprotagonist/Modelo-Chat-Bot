# Auditoria do custo de IA — 03/12/2026

- Pedido do Brian, depois que a rodada 2 da jornada real (#466) parou às 02:05Z de 03/12.
- Fontes: a tabela `ai_usage_calls` do banco de produção (leitura), o journal do `pulso-api` na VM desde 09/11 e a rota `GET /v1/credits` da Vercel AI Gateway, chamada com a chave de produção.
- Nada foi alterado na produção durante a auditoria.

## O que aconteceu

Às 02:03Z a Eve passou a falhar em todo turno. A Vercel AI Gateway respondeu HTTP 402: "API key budget exceeded. Current spend: $3.00, limit: $3.00". O worker tentou 3 vezes, desistiu e abriu um `CRITICAL_BLOCK` (`SALES_RETRY_BLOCKED`). O cliente ficou sem resposta.

A conta da Vercel ainda tem crédito. Resposta de `/v1/credits`: saldo US$ 4,26 e uso total de US$ 10,74 desde o início da conta. Quem bloqueou foi o orçamento próprio da chave (US$ 3,00), não a falta de crédito.

A mesma chave atende três usos da produção:

| Uso | Modelo |
| --- | --- |
| Atendimento (Eve) e simulação do Meu Assistente | `deepseek/deepseek-v4.1-flash` |
| Configuradora do Meu Assistente | `openai/gpt-6-luna` |
| Transcrição de áudio | `google/gemini-3.5-transcribe` |

A chave só existe em `/etc/pulso/runtime.env` na VM. Ela não está nesta máquina, e `pnpm evals` é determinístico (não chama modelo).

## Quanto a produção registrou

O registro de uso (`ai_usage_calls`) começou com a migration 0035, em 07/11. Do primeiro registro (12/11) até a parada:

| Fonte | Chamadas | Tokens de entrada | Tokens de saída | Custo reportado |
| --- | --- | --- | --- | --- |
| Vendas (Eve), com sucesso | 55 | 579.921 | 140.988 | US$ 0,2295 |
| Vendas (Eve), com falha | 6 (8 chamadas ao provedor) | sem medição | sem medição | desconhecido |
| Simulação do Meu Assistente | 3 | 22.678 | 5.074 | US$ 0,0086 |
| Configuradora (gpt-6-luna) | 11 com sucesso, 1 com falha | 16.345 | 4.037 | desconhecido (o provedor não informou) |
| **Total reportado** | | | | **US$ 0,24** |

O journal confirma a ordem de grandeza: 61 turnos de venda desde 09/11, quase todos da Blessing.

**Conclusão 1.** O uso da produção registrado desde 12/11 explica cerca de US$ 0,25 a 0,40, contando a configuradora e as falhas sem medição. Ele não explica US$ 3,00.

**Conclusão 2 (hipótese, a confirmar no painel da Vercel).** O orçamento da chave soma o gasto desde a criação dela, sem reinício mensal. A chave é usada desde 03/09/2026 (registro `PM-20261110-51fc2b02`). Entre setembro e novembro ela pagou smokes, comparações de modelos, evals pagos e o runtime antigo, que fazia mais de uma inferência por turno. Esse período é anterior ao registro de uso e não aparece no banco.

Para confirmar: Vercel → AI Gateway → API Keys → a chave da Pulso. Ver o período do orçamento (sem reinício, diário, semanal ou mensal) e o gasto por dia.

## Por que cada turno ficou mais caro

| Período | Entrada média | Saída média | Custo médio por turno |
| --- | --- | --- | --- |
| 12/11 a 25/11 | 7.400 a 8.500 tokens | 1.100 a 1.700 tokens | US$ 0,0025 a 0,0036 |
| 27/11 | 10.600 | 2.200 | US$ 0,0035 |
| 01/12 a 03/12 | 9.800 a 12.300 | 2.800 a 3.000 | US$ 0,0044 a 0,0051 |

Preço medido por regressão nos 55 turnos: cerca de US$ 0,10 por milhão de tokens de entrada e US$ 1,21 por milhão de saída. **A saída é cerca de 70% do custo do turno.**

- **Saída.** Uma decisão em JSON precisa de poucas centenas de tokens. A média de 3.000 tokens indica raciocínio (thinking) do modelo ligado por padrão, mais campos longos na decisão. O agente (`apps/eve-agent/agent/agent.ts`) não define `reasoning` nem limite de saída.
- **Entrada.** A instrução estática da Eve (`apps/eve-agent/agent/instructions.md`) cresceu de 7,2 mil caracteres (23/09) para 19,4 mil (01/12). As regras novas da milestone (motivos fechados de Handoff, pergunta em espera, política comercial, orçamento fora do catálogo, agenda) entraram como texto no prompt.
- **Lentidão e retry.** Com 3.000 tokens de saída, um turno leva de 35 a 60 s. O timeout da Eve é de 45 s (`apps/api/src/sales/eve.ts`). Quando um turno estoura o tempo, o provedor cobra a geração e o worker paga outra tentativa. Na geração 6 da rodada 2 isso aconteceu, e o retry ainda calou a IA (achado H da rodada 2).

## Plano econômico

A base é o modo econômico de 24/09 (`PM-20261110-a6063027`, `PM-20261110-3a90b720`): uma inferência por turno, sem skills, sem tools e sem subagents, com reparos e fallbacks determinísticos. O plano mantém isso e as regras novas do projeto, e corta o que cresceu depois.

### Fase 1 — sem mudar o que a IA decide (fazer primeiro)

1. **Desligar o raciocínio da Eve** (`reasoning: 'none'` ou o menor nível que o modelo aceitar) e limitar a saída por sessão (`maxOutputTokensPerSession`, perto de 1.200). Meta: saída média abaixo de 800 tokens. Efeito esperado: o turno cai para cerca de US$ 0,0015 e para menos de 15 s. (#471)
2. **Teto de custo por turno na Eve** (`maxTokenCostUsdPerSession`, perto de US$ 0,01). Um turno anormal para sozinho. (#472)
3. **Erro 402 e de cota não tem retry.** Hoje o worker tenta 3 vezes. Com 402, ele abre na hora uma pendência crítica própria ("IA sem crédito") e manda push ao dono e à plataforma. A IA não fica em silêncio sem ninguém saber. (#473)
4. **Registrar o custo da configuradora e das falhas.** Hoje a configuradora grava tokens sem custo, e a falha grava uso desconhecido. Sem isso, a próxima auditoria repete este problema. (#474)
5. **Alerta de orçamento.** Um aviso no painel da plataforma quando o gasto do mês passar de 50% e de 80% do orçamento da chave. (#475)

### Fase 2 — enxugar o prompt sem perder regra

1. **Instrução estática em 8 a 10 mil caracteres.** As regras que o backend já garante de forma determinística (mensagens fixas de Handoff, trava de preço, trava de Pix, comprovante, motivos fechados) saem do texto do prompt. O backend continua com a autoridade, como já é hoje. (#476)
2. **Parte fixa no início e igual em todo turno**, para o cache de prompt do provedor valer. Dados da conversa sempre no fim. (#477)
3. **Context Pack menor:** últimas 8 mensagens em vez de 12, catálogo só com os itens citados quando houver mais de 10, política comercial em formato curto. (#478)
4. **Decisão mais curta:** campos de texto livre da decisão (resumo do dono, estágio comercial) com limite de tamanho no schema. (#479)

Meta da fase 2: entrada média abaixo de 6.000 tokens.

### Fase 3 — não chamar o modelo quando a resposta é fixa

O backend já tem as respostas fixas. Hoje elas saem depois da chamada ao modelo, como fallback. Nos casos sem ambiguidade, a resposta fixa sai antes e o turno não chama o modelo. Exemplos: a confirmação de comprovante com reserva aberta e a cobrança "alguém pode me responder?" com pendência aberta. Cada caso entra só com teste e cenário de eval, porque um detector largo erra (achado A da rodada 1).

### Quanto rende

| Cenário | Custo por turno | Turnos com US$ 3 | Conversas de 12 turnos com US$ 3 |
| --- | --- | --- | --- |
| Hoje | US$ 0,0050 | cerca de 600 | cerca de 50 |
| Depois da fase 1 | cerca de US$ 0,0015 | cerca de 2.000 | cerca de 165 |
| Depois da fase 2 | cerca de US$ 0,0010 | cerca de 3.000 | cerca de 250 |

Os números das fases são estimativas, calculadas com o preço medido acima. A medição real vem do `ai_usage_calls` depois de cada fase.

### Como provar

- `pnpm evals` não chama modelo, então ele prova as regras, mas não a qualidade do modelo com o raciocínio desligado.
- A qualidade com o raciocínio desligado se prova numa rodada da jornada real (#466) e no smoke `scripts/smoke-sales-context.ts`, que gasta poucos centavos.
- Cada fase compara entrada, saída, custo e tempo por turno no `ai_usage_calls` antes e depois.

## Decisões do Brian

1. Aumentar o orçamento da chave na Vercel. A conta tem US$ 4,26 de saldo, então subir o limite da chave já libera a IA sem crédito novo.
2. Confirmar no painel da Vercel o período do orçamento da chave e o gasto por dia (conclusão 2).
3. Aprovar as fases 1 e 2 do plano.
4. Em 08/12/2026, o Brian aprovou as fases 1 e 2; milestone Economia de IA · fases 1 e 2 (#17).
