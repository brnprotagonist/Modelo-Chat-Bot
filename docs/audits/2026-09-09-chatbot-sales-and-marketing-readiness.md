# Pulso: prontidão para vendas e marketing em 09/09/2026

## Resumo

O Pulso já tem produto demonstrável e infraestrutura pública suficiente para iniciar prospecção e marketing controlados. Ainda não deve prometer ativação imediata de um cliente pagante em produção porque o smoke comercial completo, a operação Meta/WABA definitiva e alguns checks finais continuam pendentes.

## O que já está concretizado

- Product Definition Gate aprovado e spec oficial do MVP publicada.
- Playbook da Robinson & Robinson validado pelo proprietário.
- Release candidate consolida os tickets funcionais de login multi-tenant, WhatsApp, Motor/Playbook, takeover humano, qualificação, orçamento, pagamento, notificações, mídia, oportunidades/clientes, métricas, equipe/permissões, privacidade, painel, evals e ambiente controlado.
- Landing comercial pública em `https://pulso-ewb.pages.dev/`.
- Painel ADM público em `https://pulsoadm.pages.dev/`.
- Backend Railway público com `/health` e `/readiness` respondendo 200 na checagem de 09/09/2026.
- Neon PostgreSQL controlado, migrations e restore drill validados.
- Neon Managed Better Auth validado entre Cloudflare Pages e Railway.
- Platform Admin implementado e bootstrapado no ambiente controlado.
- Convites seguros OWNER/MEMBER implementados, com envio manual suportado sem depender de Resend.
- Backblaze B2 privado validado com upload, HEAD e exclusão.
- Webhook real da Meta já recebeu e persistiu mensagem inbound sem duplicação.
- Vercel AI Gateway configurado no ambiente controlado e adapter publicado.
- Playbook `Pulso Demo` ativado para o chatbot demonstrar e vender o próprio serviço.
- Primeiro smoke real do agente gerou `SalesTurnDecision`; após renovação do token Meta, a decisão persistida foi enviada com sucesso sem nova chamada de IA.
- Adapter de transcrição para voice note OGG/Opus foi implementado e publicado.
- Core Evals e Client Evals estão conectados ao runtime.
- `SALES_WORKER_ENABLED=false` permanece como trava padrão fora das janelas de smoke.

## O que falta antes de ativar cliente pagante

### P0

1. Regularizar a operação Meta/WABA definitiva.
   - Usar Business Portfolio legítimo.
   - Resolver verificação e saúde da conta.
   - Substituir token temporário por credencial estável de system user.
   - Validar envio e recebimento real para número brasileiro.

2. Rodar o smoke comercial completo com o worker controlado.
   - inbound WhatsApp;
   - decisão do Motor;
   - outbound WhatsApp;
   - orçamento humano;
   - aprovação e retorno ao bot;
   - comprovante pendente;
   - confirmação de pagamento;
   - `WON`;
   - `HUMAN_ACTIVE`;
   - IA silenciosa após takeover.

3. Provar o fluxo multimodal completo.
   - texto já validado;
   - áudio OGG ainda precisa completar Meta -> download -> transcrição -> Motor -> resposta;
   - validar também imagem e documento no storage privado.

4. Executar smoke real de convite e aceite de OWNER/MEMBER pelo fluxo manual seguro.

5. Executar `pnpm onboarding:check smoke` com os provedores reais necessários e worker pausado.

6. Onboardar o primeiro tenant real, treinar o proprietário nas ações críticas do painel e repetir o smoke no ambiente do cliente.

7. Receber autorização explícita de go-live antes de deixar `SALES_WORKER_ENABLED=true`.

### P1 operacional

- Alinhar a configuração efetiva do serviço Railway com `railway.json`, especialmente pre-deploy, healthcheck e start de produção.
- Fechar o inventário externo de proprietário e recuperação de Meta, Neon/Auth, B2, AI Gateway/OpenAI e demais contas usadas pela Pulso.
- Confirmar backup nativo do plano Neon do ambiente que será usado no piloto.

## O que não bloqueia a primeira venda

- billing SaaS próprio;
- checkout próprio da Pulso;
- onboarding self-service;
- Resend para convites automáticos;
- app mobile;
- campanhas/outbound dentro do produto;
- CRM genérico;
- segundo provedor de IA ou fine-tuning.

Os primeiros contratos, onboarding e cobrança comercial da Pulso podem ser operados manualmente.

## Decisão comercial recomendada

A Pulso pode entrar em marketing agora em modo de pré-venda e demonstração. O CTA pode levar o interessado para a landing e para a demonstração do próprio chatbot. A promessa comercial deve ser "implantação acompanhada" ou "entrada em piloto", sem vender como ativação instantânea enquanto o gate Meta e o smoke completo não estiverem verdes.

A ordem mais curta para liberar venda com implantação real é:

1. regularizar Meta/WABA e token estável;
2. concluir smoke de texto e multimodal;
3. concluir fluxo orçamento -> pagamento -> takeover;
4. smoke OWNER/MEMBER;
5. onboarding do primeiro cliente;
6. autorizar go-live;
7. começar aquisição de clientes em escala.

## Checagem pública em 09/09/2026

- `https://pulso-ewb.pages.dev/`: HTTP 200.
- `https://pulsoadm.pages.dev/`: HTTP 200.
- `https://pulsoapi-production-846f.up.railway.app/health`: HTTP 200, `status=ok`.
- `https://pulsoapi-production-846f.up.railway.app/readiness`: HTTP 200, banco `ok`.
