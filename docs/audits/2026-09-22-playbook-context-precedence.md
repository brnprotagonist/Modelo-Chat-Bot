# Incidente de contexto antigo após troca de Playbook — 22/09/2026

## Sintoma

Durante o teste controlado da Robinson & Robinson no mesmo número da Pulso, o contato enviou `oi` e recebeu uma resposta sobre demonstrar a Pulso em uma oficina mecânica, apesar de o Playbook ativo ser `0.4-robinson-test-20260922`.

## Repro real

A consulta somente leitura em produção confirmou simultaneamente:

- Playbook ativo: `0.4-robinson-test-20260922`;
- resposta persistida da geração atual: `Oi! Tô por aqui. Quer ver na prática como o atendimento funcionaria na sua oficina?` seguida de `Manda um exemplo de mensagem que um cliente costuma mandar e eu mostro como o bot responderia.`;
- a decisão estava persistida na mesma geração do inbound atual, portanto não era replay de uma decisão antiga;
- o conteúdo publicado sob a versão Robinson tinha identidade e seções corretas da Robinson & Robinson.

## Causa raiz

O rollout da PR #145 trocou temporariamente o Playbook do tenant `pulso-controlled-test` de Pulso Demo para Robinson preservando o histórico existente.

A oportunidade aberta havia começado em 03/09/2026, enquanto o Playbook Robinson foi ativado em 22/09/2026. O `opportunity_summary` dessa oportunidade ainda continha contexto criado sob o Playbook anterior, incluindo:

- `business_segment = Oficina mecânica`;
- intenção de receber proposta comercial da Pulso;
- próxima ação de exemplificar atendimento de oficina mecânica.

O Context Pack já tratava o Playbook atual como autoridade para identidade e regras, mas não informava explicitamente ao modelo que a oportunidade atual havia começado sob um Playbook anterior. Em uma saudação vaga, o modelo retomou a interpretação comercial antiga.

## Correção

Issue: #150.

PR: #151.

Commit da feature: `8ad996b4f805e491aadea21ed0bb07d1740313de`.

Merge em `main`: `cc97f5af847dde87297476e89587733756c2c934`.

A correção:

- deriva `playbook_changed_since_opportunity_started` comparando `active_playbooks.activated_at` com `opportunities.started_at`;
- entrega o sinal no `session` do Context Pack;
- instrui o Motor e o adapter de modelo a dar precedência ao Playbook atual para identidade, escopo, produto/serviço, regras, interpretação comercial e próxima ação;
- mantém o histórico apenas como fatos auxiliares do cliente quando continuarem compatíveis com o Playbook atual;
- não adiciona hardcode de Pulso, Robinson ou tenant.

## Evidência do fix antes do deploy

Foi feito um replay controlado usando:

- o mesmo banco de produção em modo leitura para montar o Context Pack da mensagem problemática;
- a implementação corrigida local;
- o mesmo modelo `deepseek/deepseek-v4.1-flash`;
- nenhuma persistência de decisão e nenhum envio ao WhatsApp.

Resultado do replay:

```text
Oi! Sou o assistente virtual da Robinson & Robinson Tapeçaria. Conta o que você precisa que eu te ajudo.
```

O modelo classificou a mensagem como saudação vaga e reconheceu que eventual assunto anterior sobre ferramenta de WhatsApp/oficina estava fora do escopo do Playbook atual.

## Validação local

- lint: PASS;
- typecheck: PASS;
- tests: 78 passed / 107 skipped;
- preflight: PASS;
- format:check: PASS;
- diff check: PASS.

Os skips são os testes que dependem de banco isolado não disponível no host local.

## Deploy

Serviço Railway: `@pulso/api`.

Deployment: `d71af45b-39a6-41db-a605-b8901ab11cc0`.

Status: `SUCCESS`.

O pre-deploy executou `pnpm release:migrate-and-check` e confirmou 17 migrations aplicadas/ready.

Smoke pós-deploy:

```text
GET /health    -> HTTP 200 {"status":"ok"}
GET /readiness -> HTTP 200 {"status":"ready","database":"ok"}
```

Também foi confirmado:

- `SALES_WORKER_ENABLED=true`;
- modelo ativo `deepseek/deepseek-v4.1-flash`;
- nenhum HTTP 5xx no recorte consultado após o deploy.
