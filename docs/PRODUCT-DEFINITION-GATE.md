# Product Definition Gate — MVP Pulso

Data da aprovação: **28/08/2026**

Status: **APROVADO**.

## Regra

Este arquivo é o status operacional do gate definido em `docs/WORKFLOW.md`. Enquanto o status não for **APROVADO**, não iniciar spec oficial, tickets de implementação nem código funcional de produção.

## Pré-condição externa

- [x] Daniel Prado confirmou formalmente o Playbook v0.4 em 28/08/2026; registro em `docs/clients/tapecaria-robinson-robinson/OWNER-VALIDATION.md`.

Alterações futuras solicitadas pelo proprietário entram como nova versão do Playbook e não reabrem este gate automaticamente, salvo quando mudarem uma decisão estrutural do MVP.

## Gate de produto

- [x] Usuário do MVP definido — proprietário e equipe autorizada de uma pequena empresa que usa WhatsApp para venda/atendimento.
- [x] Empresa piloto definida — Robinson & Robinson Tapeçaria.
- [x] Atendimento humanizado definido por regras e exemplos concretos.
- [x] Comportamento comercial definido — Vendedor Consultivo Adaptativo, AICRA, Next Best Action e limites de insistência.
- [x] Classificação de leads definida — frio/morno/quente + sinais + motivo + Next Best Action.
- [x] Handoff definido — controle explícito `AI_ACTIVE` / `HUMAN_ACTIVE` e lock antes do envio.
- [x] Memória definida — contato separado de oportunidade, fatos separados de inferências e retenção aprovada.
- [x] Base de conhecimento definida — Multimodal Sales Core, fontes autorizadas, gaps/conflitos e Context Pack.
- [x] Painel mínimo definido — `Hoje`, `Conversas`, `Oportunidades`, `Clientes`, `Métricas`, `Configurações` e ações críticas.
- [x] Métricas do piloto definidas — `QUOTE_TO_WON_RATE` e scorecard de qualidade/custo.
- [x] Funções fora do MVP explicitadas — sem reativação outbound, billing SaaS, onboarding self-service, app mobile, multiagentes complexos, fine-tuning e automação financeira irrestrita.

## Decisões auxiliares já fechadas

- [x] OCI gratuita para backend/webhook + Neon + Neon Managed Better Auth + Cloudflare Pages/DNS/Tunnel + object storage privado compatível com S3 são a arquitetura operacional; Backblaze B2 é o padrão do ambiente controlado. A hospedagem do backend foi atualizada pela issue #197 em 25/09/2026 sem mudar os contratos do produto.
- [x] WhatsApp Cloud API oficial da Meta é o único canal do MVP.
- [x] Painel é a fonte de verdade para decisões administrativas sensíveis; notificações externas alertam e direcionam para a pendência.
- [x] Coexistence do WhatsApp Business App não é dependência do MVP.
- [x] Publicação de Playbook no piloto é controlada pela Pulso; o proprietário solicita alteração, não edita/publica diretamente.
- [x] Versões publicadas de Playbook são imutáveis; correção gera nova versão.
- [x] Rollback de Playbook no MVP é operação interna da Pulso para uma versão previamente aprovada, sem botão de rollback para o tenant.
- [x] Client Evals da Robinson & Robinson estão definidos em arquivo machine-readable.
- [x] Referências de catálogo estão curadas.
- [x] CNPJ foi adiado e não bloqueia o piloto.
- [x] Baseline histórico foi deliberadamente deixado vazio; começa no piloto.
- [x] Regra de `LOST`, permissões, notificações críticas e cadência de lembretes estão definidas.
- [x] Contrato pré-gate de secrets/ambientes e runbook operacional estão preparados.
- [x] Checklist de onboarding Meta/WhatsApp da Robinson & Robinson está preparado.
- [x] Preflight automático protege JSON, links locais, arquivos `.env` e a dependência da validação do proprietário.

## Próxima fase liberada

1. gerar a spec oficial sem reabrir decisões já fechadas;
2. gerar tickets verticais/tracer bullets no GitHub Issues;
3. definir os seams de teste por ticket;
4. implementar ticket por ticket;
5. executar Core Evals, Client Evals, testes automatizados e smoke test real de WhatsApp;
6. somente então autorizar o piloto.

## Resultado do gate

A Fase 3 do `docs/WORKFLOW.md` está concluída. Spec oficial, tickets verticais e implementação podem começar a partir deste estado, respeitando TDD, Ponytail, segurança, tenant isolation e os limites do MVP.
