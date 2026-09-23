# Tom global curto e simpático no WhatsApp — produção

> **Histórico recuperado em 22/09/2026:** registro de uma tentativa anterior de tom global simpático. Foi recuperado durante a auditoria #156 para não perder evidência de decisões já tomadas. Estado atual em `docs/CURRENT-STATE.md`.


Data: 14/09/2026
Status: publicado no backend canônico da Pulso.

## Mudança

O Motor passou a usar como padrão em qualquer segmento e etapa da conversa:

- acolhimento breve e específico;
- resposta útil;
- um único próximo passo quando fizer sentido;
- uma bolha curta como preferência;
- sem bordões automáticos;
- sem expor termos internos como Playbook, Motor, Context Pack ou tenant sem necessidade.

A mudança preserva os limites de concisão e os guardrails comerciais já presentes em produção.

## Release

- PR funcional: `#114` — `fix: standardize warm WhatsApp tone`;
- commit funcional: `ede08bd895572d28d042299974c6b894d91d4fa6`;
- merge em `main`: `271661220af6e37a1a4283ccdd2f4d308528bfe7`;
- backend canônico: Railway `truthful-gentleness - @pulso/api`;
- deployment Railway: `527a76fe-435e-4b97-a68a-3cbd16f8cf4b`;
- endpoint: `https://pulsoapi-production-846f.up.railway.app`.

## Validação

Antes do merge, os checks `preflight` e `engineering` do PR #114 passaram. Depois do merge, o workflow `Repository checks` da `main`, run `34908379399`, concluiu com sucesso.

No smoke pós-deploy:

- `GET /health` retornou HTTP 200 com `{"status":"ok"}`;
- `GET /readiness` retornou HTTP 200 com `{"status":"ready","database":"ok"}`.

O serviço Railway legado `splendid-happiness - Modelo-Chat-Bot` falhou para o mesmo commit, como já ocorria em rollouts anteriores. Ele não é o backend canônico da Pulso; o serviço `truthful-gentleness - @pulso/api` publicou com sucesso.
