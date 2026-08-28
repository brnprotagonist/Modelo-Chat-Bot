# Product Definition Gate — MVP Pulso

Data da fotografia: **27/08/2026**

Status: **PRONTO PARA APROVAÇÃO — bloqueado somente pela validação formal do Playbook v0.4 da Robinson & Robinson**.

## Regra

Este arquivo é o status operacional do gate definido em `docs/WORKFLOW.md`. Enquanto o status não for **APROVADO**, não iniciar spec oficial, tickets de implementação nem código funcional de produção.

## Pré-condição externa restante

- [ ] Daniel Prado confirmar formalmente o Playbook v0.4 usando a validação preparada em `docs/clients/tapecaria-robinson-robinson/OWNER-VALIDATION.md`.

Nenhuma outra decisão funcional conhecida depende do proprietário neste momento.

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

- [x] Railway + Neon + Neon Managed Better Auth + Cloudflare são a arquitetura oficial.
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

## Assim que Daniel aprovar

1. registrar a aprovação em `OWNER-VALIDATION.md` e atualizar o Playbook para versão validada;
2. alterar este gate para **APROVADO**;
3. gerar a spec oficial sem reabrir decisões já fechadas;
4. gerar tickets verticais/tracer bullets no GitHub Issues;
5. definir os seams de teste por ticket;
6. implementar ticket por ticket;
7. executar Core Evals, Client Evals, testes automatizados e smoke test real de WhatsApp;
8. somente então autorizar o piloto.

## Limite deliberado desta etapa

O objetivo deste estado é deixar **toda a definição e preparação possíveis antes da validação externa** concluídas. O próprio `docs/WORKFLOW.md` proíbe antecipar spec, tickets de implementação e código funcional antes do gate; portanto esses artefatos não são criados de forma especulativa.
