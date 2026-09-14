# WhatsApp conversation quality regression — 14/09/2026

Status: corrigido e publicado em produção em 14/09/2026.

## Sintoma real

No Pulso Demo, uma conversa de teste em produção continuou apresentando os mesmos problemas já reportados:

- duas bolhas longas para uma resposta simples;
- repetição do benefício da Pulso depois de a dor já estar clara;
- linguagem corporativa como `equipe comercial`, `seguir com a proposta` e `a partir dessa necessidade`;
- após `sim por favor`, o handoff voltava a explicar a Pulso em vez de apenas confirmar o encaminhamento.

A resposta observada tinha uma primeira bolha de 164 caracteres, uma segunda de 140 e 305 caracteres no total. O handoff seguinte tinha 195 caracteres.

## Causa raiz

1. `conversationStyleWarnings` existia apenas nos evals e não participava do caminho real de envio do Sales Worker.
2. O Motor e o Playbook aceitavam aproximadamente 300 caracteres por turno, limite alto o bastante para a resposta reclamada passar.
3. O schema aceitava até 3 `reply_parts` de 600 caracteres cada.
4. O fechamento do Playbook mandava resumir a dor e explicar novamente como a Pulso ajudava, mesmo depois de o cliente aceitar avançar.
5. Uma decisão ruim de estilo, se simplesmente rejeitada no runtime, seria descartada e deixaria o cliente sem resposta. Era necessário um repair controlado em vez de apenas um bloqueio.

## Correção

- o schema continua tolerando até 3 bolhas/600 caracteres como fronteira estrutural, para que violações de estilo cheguem ao repair em vez de virarem silêncio;
- o guardrail de runtime rejeita mais de 2 bolhas, qualquer bolha acima de 160 caracteres e turnos acima de 240 caracteres;
- alvo normal do Motor/Playbook: aproximadamente 220 caracteres no total, preferindo uma única bolha;
- detector ganhou `long_bubble` e `long_total_reply` e linguagem corporativa adicional;
- guardrail de estilo passou a rodar em `validateSalesDecision` antes do envio real;
- handoff precisa ser uma única mensagem curta e não pode reapresentar capacidades do produto/serviço;
- se a primeira decisão falhar apenas nos guardrails de estilo, inclusive excesso de bolhas/tamanho, o worker faz exatamente uma nova geração com instrução corretiva explícita; a segunda decisão continua sujeita aos mesmos guardrails;
- Playbook Pulso Demo atualizado de `0.5-demo` para `0.6-demo` para remover a regra conflitante de 300 caracteres e a repetição no fechamento;
- a conversa real reportada virou regressão em `conversation-style.test.ts` e no golden set `PULSO-HUMAN-CONVERSATION-V1.json`.

## Validação local

- `pnpm audit --prod --audit-level high`: somente 1 low já existente;
- `pnpm preflight`: ok;
- `pnpm typecheck`: ok;
- `pnpm lint`: ok;
- `pnpm format:check`: ok;
- `pnpm test`: 64 passed / 102 skipped sem PostgreSQL local;
- `git diff --check`: ok.

O teste DB-backed que prova a regeneração antes do envio depende do PostgreSQL 18 do CI e deve ser considerado gate obrigatório antes de produção.

## Publicação em produção

O PR #112 foi mergeado na `main` no commit `66360e3`. Os checks `preflight` e `engineering` ficaram verdes e o Railway publicou o serviço canônico `@pulso/api` com sucesso. Depois da publicação, `GET /health` respondeu `200 {"status":"ok"}` e `GET /readiness` respondeu `200 {"status":"ready","database":"ok"}`.

Na mesma janela autorizada, os frontends canônicos foram republicados a partir do mesmo commit:

- landing `https://pulso-ewb.pages.dev/`: deployment Cloudflare Pages `5448cd07-5abd-4d6e-ad51-1795a86c5ded`;
- painel `https://pulsoadm.pages.dev/`: deployment Cloudflare Pages `6a56f941-8b7f-4c95-82e1-125896ba93c2`.

O smoke pós-deploy confirmou HTTP 200 na landing e no painel, Open Graph presente, `pulso-share.png` servido como PNG 1200x630 e o painel compilado com `VITE_API_BASE_URL=https://pulsoapi-production-846f.up.railway.app`. O asset social continua sendo o arquivo versionado atual; nenhuma imagem externa ausente foi substituída nesta publicação.
