# Simulador do Meu Assistente — plano de implementação

**Objetivo:** permitir ao OWNER testar o rascunho salvo no próprio painel, com o motor e provedor atuais, sem criar conversas reais, enviar WhatsApp ou alterar estados comerciais.

**Arquitetura:** API autenticada resolve tenant/membership e revisão, reserva quota persistente e monta um Context Pack sintético com conhecimento aprovado da empresa e perfil de rascunho não privilegiado. O mesmo decider/validador comercial gera a resposta; nenhum adapter de envio ou persistência comercial entra no serviço de simulação.

**Stack:** Fastify, TypeScript, PostgreSQL/Neon, React, Vitest e Playwright. **Spec:** PR #246, commit `0e2635c`; sequência T2 após #247/PR #248. O usuário autorizou continuidade, mudanças no painel e publicação em 20/10/2026; funcionalidades não prontas permanecem desativadas.

## Restrições

- Reutilizar runtime/modelo atuais e uma única inferência por envio.
- OWNER e empresa ativa; sem suporte ou MEMBER implícitos.
- Flags independentes, desligadas por padrão; sem botão de publicação nesta fatia.
- Limite de 20 mensagens, 1000 caracteres por mensagem, 30 tentativas/hora/empresa, uma simulação em execução por empresa e timeout explícito.
- Não registrar conteúdo de conversa nos logs/auditoria; somente identidade, revisão e resultado.
- Objetivo livre não muda guardrails, capacidades ou fontes aprovadas.

## Etapas

- [ ] API e persistência: quota atômica com lease, revisão, empresa/membership, auditoria; schema RLS.
- [ ] Motor isolado: perfil estruturado não privilegiado, conhecimento aprovado, mensagens sintéticas, mesmo validador, sem sender ou gravação comercial.
- [ ] Painel via codexwebgpt: chat de teste condicionado a capabilities, rascunho salvo e sem alterações locais; erros, reset de sessão/revisão e mobile.
- [ ] Validação: autenticação, isolamento, quotas, concorrência, revogação, revisão alterada durante inferência, falha/timeout do provedor e ausência de efeitos comerciais; E2E do painel.
- [ ] PR próprio e rollout independente após checks mínimos, usando autorização atual e preservando a primeira entrega.

## Pontos de revisão

Requisições concorrentes não podem duplicar inferências ilimitadas. Respostas atrasadas não podem reaparecer em outra empresa. Revogação ou nova revisão durante inferência deve impedir a resposta antiga. Falha do provedor consome tentativa e libera lease. Mensagens de teste nunca são encaminhadas à Cloud API.
