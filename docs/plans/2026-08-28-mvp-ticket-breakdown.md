# Proposta de tickets verticais — Pulso MVP

Data: 28/08/2026
Status: **APROVADO E PUBLICADO EM 28/08/2026**
Spec pai: GitHub Issue #46 / `docs/specs/2026-08-28-pulso-mvp-pilot.md`

> Regra: cada ticket deve caber em uma sessão, entregar comportamento verificável de ponta a ponta e declarar blockers reais. Não criar tickets horizontais de “banco”, “API” ou “frontend”.


## Issues publicados

1. #47 — Daniel entra no painel isolado da Robinson & Robinson
2. #48 — Mensagem de WhatsApp entra uma vez e aparece em Conversas
3. #49 — IA responde uma conversa de texto usando o Playbook ativo
4. #50 — Daniel assume, responde e devolve a conversa sem concorrência da IA
5. #51 — Lead recebe temperatura, motivo e Next Best Action visíveis
6. #52 — Pedido de preço vira Solicitação de Orçamento e volta como proposta aprovada
7. #53 — Comprovante vira verificação humana e pagamento confirmado fecha a venda
8. #54 — Pendências acionáveis alertam até alguém resolver
9. #55 — Fotos, áudios e documentos entram no mesmo Motor
10. #56 — Oportunidades, Clientes e LOST refletem o estado comercial real
11. #57 — Métricas mostram somente resultado real do período
12. #58 — Daniel gerencia equipe, permissões e configurações com segurança
13. #59 — Lifecycle de dados, privacidade e auditoria ficam executáveis
14. #60 — Painel fica fiel ao design aprovado em mobile e desktop
15. #61 — Core Evals e Client Evals rodam no runtime e bloqueiam falhas críticas
16. #62 — Ambiente controlado fica pronto para o smoke test real

## 1. Daniel entra no painel isolado da Robinson & Robinson

**Blocked by:** nenhum.

**Entrega:** bootstrap atual do workspace + banco + autenticação + shell web mínimo, provando que Daniel autentica, o backend resolve membership/tenant sem aceitar `tenant_id` do navegador e o painel mostra apenas a Robinson & Robinson.

**Seam principal:** HTTP Fastify + PostgreSQL real de teste + Playwright para login/shell.

## 2. Mensagem de WhatsApp entra uma vez e aparece em `Conversas`

**Blocked by:** 1.

**Entrega:** webhook Meta verificado/autenticado, integração resolve tenant pelo Phone Number ID, contato/conversa/mensagem são persistidos de forma idempotente e o painel mostra a nova conversa por polling.

**Seam principal:** webhook HTTP + leitura HTTP do painel; retry do mesmo evento não duplica mensagem.

## 3. IA responde uma conversa de texto usando o Playbook ativo

**Blocked by:** 2.

**Entrega:** Playbook v0.4 publicado como versão ativa, Context Pack mínimo, OpenAI gera `SalesTurnDecision` estruturada, backend valida, worker processa a conversa serialmente e a resposta é enviada pela Meta sem duplicidade.

**Seam principal:** webhook HTTP → Postgres → adapter OpenAI determinístico → adapter Meta capturado.

## 4. Daniel assume, responde e devolve a conversa sem concorrência da IA

**Blocked by:** 3.

**Entrega:** `ASSUMIR_CHAT`, `AI_ACTIVE/HUMAN_ACTIVE`, resposta humana pelo painel, `Devolver para IA` e lock imediatamente antes do send. Uma decisão de IA pronta não pode sair depois que o humano assumir.

**Seam principal:** ações HTTP do painel + outbound Meta + teste de corrida de estado.

## 5. Lead recebe temperatura, motivo e Next Best Action visíveis

**Blocked by:** 3.

**Entrega:** oportunidade comercial, frio/morno/quente, sinais, motivo, Next Best Action e resumo vivo aparecem na conversa e em `Hoje`; lead quente sem próximo passo entra na pendência correta.

**Seam principal:** mensagens pelo HTTP → engine → leitura HTTP do Action Center.

## 6. Pedido de preço vira Solicitação de Orçamento e volta como proposta aprovada

**Blocked by:** 3, 4.

**Entrega:** IA coleta Quote Ready mínimo, cria Solicitação de Orçamento, Daniel vê a pendência, informa estimativa/final + valor/condições, backend valida autorização, registra versão/histórico e a IA apresenta somente o valor aprovado. Escopo alterado/vencimento força revalidação.

**Seam principal:** conversa HTTP/engine → ação HTTP de orçamento → outbound Meta.

## 7. Comprovante vira verificação humana e pagamento confirmado fecha a venda

**Blocked by:** 6.

**Entrega:** comprovante gera `PENDING_VERIFICATION`, nunca `CONFIRMED` sozinho; Daniel confirma/diverge/não localiza; confirmação autorizada atualiza exatamente uma vez `PAYMENT_CONFIRMED → WON → Cliente → HUMAN_ACTIVE`.

**Seam principal:** mensagem/comprovante → ação HTTP de pagamento → leituras de oportunidade/cliente/métricas.

## 8. Pendências acionáveis alertam até alguém resolver

**Blocked by:** 6, 7.

**Entrega:** orçamento, pagamento, pedido humano e bloqueios críticos geram pendência deduplicada com cadência imediato → 3 min → 10 min → 30 min; assumir/resolver encerra lembretes. Painel é canônico e canal externo falho não apaga a pendência.

**Seam principal:** eventos de negócio → worker → leitura do Action Center + adapter externo de notificação.

## 9. Fotos, áudios e documentos entram no mesmo Motor com retenção segura

**Blocked by:** 3.

**Entrega:** entrada multimodal, R2 ativado somente aqui, transcrição/interpretação estruturada, fato vs inferência, documento como untrusted input, knowledge gap/conflict e lifecycle de mídia conforme retenção aprovada.

**Seam principal:** webhook com mídia → adapters de mídia/OpenAI → engine → resposta/pendência observável.

## 10. Oportunidades, Clientes e `LOST` refletem o estado comercial real

**Blocked by:** 5, 7.

**Entrega:** board de oportunidades, Cliente pós-WON, histórico comercial, nova oportunidade sem preço antigo e ação humana `LOST` com motivo obrigatório; IA só sugere.

**Seam principal:** ações/leituras HTTP do painel + Playwright do fluxo.

## 11. Métricas mostram somente resultado real do período

**Blocked by:** 7, 10.

**Entrega:** `QUOTE_TO_WON_RATE`, clientes atendidos, WON, valor confirmado, Quote Ready, pagamentos pendentes, handoffs e loss reasons sem backfill ou tendências falsas.

**Seam principal:** fluxos conhecidos → endpoint de métricas → Playwright; valores esperados vêm de fixtures independentes.

## 12. Daniel gerencia equipe, permissões e configurações sem ganhar poder indevido

**Blocked by:** 4, 6, 7.

**Entrega:** adicionar/revogar integrante, cinco permissões granulares, efeito imediato, proteção do proprietário, status WhatsApp, versão/fontes do Playbook, `Solicitar alteração` e preferências de tema.

**Seam principal:** ações HTTP autorizadas/não autorizadas + Playwright de Configurações.

## 13. Lifecycle de dados, privacidade e auditoria ficam executáveis

**Blocked by:** 7, 9, 12.

**Entrega:** expiração idempotente por classe de dado, auditoria crítica, minimização de logs e fluxo de pedido de privacidade autorizado sem atravessar tenant.

**Seam principal:** API/worker + PostgreSQL real, sempre observado por interfaces públicas/estado permitido.

## 14. Painel fica fiel ao design aprovado em mobile/desktop e claro/escuro

**Blocked by:** 8, 9, 10, 11, 12.

**Entrega:** composição final de `Hoje`, Conversas, Oportunidades, Clientes, Métricas e Configurações; mobile com paridade, 320px sem scroll global, temas, loading/empty/error, foco/teclado e contraste básicos.

**Seam principal:** Playwright em viewports e temas aprovados.

## 15. Core Evals + Client Evals rodam no runtime e bloqueiam falhas críticas

**Blocked by:** 8, 9, 10, 11, 12, 13, 14.

**Entrega:** runner reaproveita o Motor real, executa `CLIENT-EVALS.json` e Core Evals, cobre segurança/idempotência/risco/multimodal e produz resultado de CI sem framework paralelo.

**Seam principal:** interface pública do Motor/runtime usada pela aplicação, com adapters externos determinísticos.

## 16. Ambiente controlado fica pronto para o smoke test real

**Blocked by:** 15.

**Entrega:** configuração versionada de deploy sem segredos, migrations/release checks, health/readiness, observabilidade mínima, backup/restore testado e checklist Meta pronto para conectar número de teste. **Executar deploy/ativar ativos reais continua exigindo autorização explícita antes da ação compartilhada.**

**Seam principal:** checks de release + ambiente controlado; smoke real será executado após autorização de deploy.

## Fronteira inicial

Somente o ticket **1. Daniel entra no painel isolado da Robinson & Robinson** não possui blockers e pode começar imediatamente depois da aprovação desta divisão.
