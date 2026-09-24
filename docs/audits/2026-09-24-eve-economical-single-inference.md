# Eve econômico — uma inferência bem-sucedida por turno

Data: 24/09/2026
Issue: #187

## Objetivo

Recuperar a qualidade percebida do Eve no atendimento comercial sem voltar ao padrão de custo observado em 23/09, quando 17 cenários produziram 71 requests ao AI Gateway, média aproximada de 4,18 requests por cenário.

## Causa do multiplicador

O Eve estava configurado com cinco skills e o tool `load_skill` exposto ao modelo. Um turno podia exigir:

```text
modelo -> load_skill -> modelo novamente -> resultado estruturado
```

Outros ciclos do harness podiam ampliar ainda mais o número de model calls.

## Implementação

O Eve continua sendo o mesmo runtime 0.64.0 e continua recebendo:

- Context Pack atual;
- Playbook ativo;
- `SalesTurnDecision` como output estruturado;
- DeepSeek V4.1 Flash via Vercel AI Gateway;
- guardrails e persistência no backend Pulso.

A superfície model-facing foi reduzida para:

```text
Skills: 0
Tools: 0
Subagents: 0
```

As regras essenciais antes distribuídas entre `discovery`, `human-whatsapp`, `objections`, `closing` e `returning-customer` foram consolidadas nas instruções estáticas do Eve. Assim, o modelo não precisa gastar uma inferência para carregar comportamento que é obrigatório no produto.

`defaultTools: false` permanece ativo.

## Limite nativo do Eve

A sessão do Eve já é efêmera por turno e é resetada quando a decisão termina.

Foi configurado:

```ts
limits: {
  maxInputTokensPerSession: 1,
}
```

O Eve verifica o consumo reportado pelo provider depois que uma model call termina. Portanto, a primeira chamada é permitida e termina normalmente; depois que o AI Gateway reporta uso de input, uma segunda chamada bem-sucedida não pode iniciar naquela mesma sessão.

Falhas transitórias do provider podem continuar usando o mecanismo interno de retry antes de existir uma chamada bem-sucedida reportada. Isso preserva confiabilidade sem restaurar o loop normal de múltiplas inferências.

## Perfil esperado

Turno normal:

```text
WhatsApp -> Context Pack -> Eve -> DeepSeek -> SalesTurnDecision
```

Meta operacional: uma model call bem-sucedida por turno normal, contra aproximadamente 4,18 requests/cenário no eval agentic anterior.

A instrução estática fica um pouco maior porque contém as regras que antes eram carregadas sob demanda, mas esse acréscimo de input é muito menor que repetir todo o Context Pack em chamadas adicionais.

## Validação sem gasto de IA

Executado sem benchmark pago:

- `eve info`: 0 skills / 0 tools / 0 subagents;
- manifesto compilado: `maxInputTokensPerSession = 1`;
- build/typecheck Eve: PASS;
- workspace typecheck: PASS;
- lint: PASS;
- format check: PASS;
- preflight: PASS;
- testes: **102 passed / 115 skipped / 0 failed**;
- `git diff --check`: PASS.

Produção não foi alterada durante esta implementação. O runtime atual permanece direto até merge/deploy e opt-in explícitos.
