# Auditoria — pico de créditos do Vercel AI Gateway em 23/09/2026

Data: 23/09/2026

## Resumo

A exportação `gateway-inference-requests.csv` contém 144 requisições entre 12:17:08 e 14:43:07, com custo total de **US$ 0,541962822**.

O consumo foi dominado por `deepseek/deepseek-v4.1-flash`: 142 das 144 requisições e **US$ 0,541174822**. As duas chamadas de `google/gemini-3.5-transcribe` custaram apenas **US$ 0,000788**.

A causa principal do pico não foi áudio nem uma conversa normal do WhatsApp. Foram **evals pagos executados contra o Vercel AI Gateway com a credencial real**, usando o runtime Eve + DeepSeek.

## Evidência principal

### Pico 1 — 12:17:08 a 12:28:37

- 71 requisições;
- US$ 0,276054268;
- 605.126 tokens de input novos;
- 176.284 tokens de cache read.

O artefato `2026-09-23-robinson-eve-human-rhythm-model-evals.json` foi gerado às `2026-09-23T12:28:43.925Z` e registra 17 cenários reais do modelo (`RR-002` ... `RR-026`) usando:

- runtime `eve`;
- modelo `deepseek/deepseek-v4.1-flash`.

Os logs do Gate mostram o runner `scripts/run-robinson-model-evals.ts` iniciado às 12:17. Portanto, um único eval de 17 cenários produziu aproximadamente **4,18 requisições ao modelo por cenário** (71 / 17), refletindo o comportamento agentic do Eve.

### Pico 2 — 12:34:45 a 12:40:00

- 24 requisições;
- US$ 0,101945048;
- 197.726 tokens de input novos;
- 49.664 tokens de cache read.

No mesmo intervalo foram gerados:

- `human-rhythm-recheck`: 6 cenários, às `12:37:45Z`;
- `human-rhythm-warranty`: 1 cenário, às `12:40:06Z`.

### Impacto combinado dos evals

Os dois primeiros blocos somam:

- **95 de 144 requisições (66,0%)**;
- **US$ 0,377999316 (69,7% do custo total)**;
- 802.852 tokens de input novos (68,4% de todo input novo do CSV).

## Custo estrutural por requisição

No arquivo inteiro:

- input novo: **1.173.407 tokens**;
- cache read: **341.226 tokens**;
- reasoning: **99.431 tokens**;
- output: **82.167 tokens**;
- input novo médio por requisição: **8.149 tokens**;
- contexto médio considerando input + cache: **10.518 tokens por requisição**;
- apenas **22,5%** do contexto foi atendido por cache read.

Isso significa que o custo não vem apenas da quantidade de testes. Cada etapa interna do agente está enviando um Context Pack grande, com instruções, regras, recorte do Playbook, histórico, memória e estado comercial.

## Sinais adicionais

- 62 requisições produziram no máximo 150 tokens de output, mas carregaram em média cerca de 9,2 mil tokens de input novo. Essas chamadas pequenas na saída ainda custaram **US$ 0,2270**, ou 41,9% de todo o custo da planilha.
- O DeepSeek foi atendido por mais de um provider no Gateway: Baseten (116 chamadas) e Fireworks (26). O CSV mostra muitas chamadas com `Cache Read = 0`, então o cache não está amortizando a maior parte do contexto repetido.
- O fluxo de mídia/transcrição não é o vilão do período: as duas transcrições Google somam menos de um décimo de centavo de dólar.

## Causa raiz

1. Evals de qualidade foram executados com a chave real do Vercel AI Gateway.
2. O runner executa vários cenários reais em sequência.
3. O runtime Eve é agentic e gera múltiplas inferências DeepSeek por cenário, em vez de uma inferência única por mensagem.
4. Cada inferência recebe um contexto grande, então uma bateria curta de cenários multiplica rapidamente os tokens cobrados.
5. Rechecks direcionados repetiram parte da bateria logo depois do primeiro run.

## Recomendações

1. **Bloquear eval pago por padrão.** `run-robinson-model-evals.ts` deve exigir uma flag explícita como `ALLOW_BILLABLE_EVALS=1` antes de aceitar a credencial real.
2. **Separar orçamento/chave de eval e produção**, para um teste nunca drenar o saldo operacional do bot sem visibilidade.
3. **Rodar primeiro testes determinísticos e cenários direcionados**; executar a bateria paga completa somente uma vez, no fim da validação.
4. **Adicionar limite de cenários e limite de custo/tokens por execução** do runner.
5. **Medir chamadas por turno no Eve** e reduzir rodadas internas quando não houver ganho observável de qualidade.
6. **Enxugar o Context Pack**: menos regras duplicadas, menor histórico recente e menor recorte de Playbook quando a informação não é necessária.
7. **Monitorar custo por turno e por eval** no scorecard do piloto, distinguindo `production_conversation`, `model_eval`, `media` e `smoke`.

## Conclusão

O pico de 23/09 não indica que áudio ou uma única conversa tenha ficado subitamente cara. Cerca de **70% do gasto observado foi causado diretamente por baterias de eval/recheck do Eve + DeepSeek usando o Gateway pago**. O restante inclui uso controlado/produção e outros testes, ainda com um custo por turno elevado pelo número de inferências agentic e pelo Context Pack grande.
