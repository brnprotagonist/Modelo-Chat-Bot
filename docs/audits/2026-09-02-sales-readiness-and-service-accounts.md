# Auditoria de prontidão comercial e contas de serviço — 2026-09-02

## Escopo

Esta auditoria responde a duas perguntas:

1. O que falta, além do Painel ADM, para a Pulso começar a vender e operar o primeiro cliente real?
2. Quais serviços fazem parte da arquitetura atual e qual é o estado de propriedade/recuperação de suas contas?

Fontes consultadas: `AGENTS.md`, `CONTEXT.md`, `docs/GO-LIVE-CHECKLIST.md`, `docs/SAAS-BOOTSTRAP.md`, `docs/engineering/PROVIDER-ACCOUNT-ONBOARDING.md`, `docs/engineering/CONTROLLED-ENVIRONMENT.md`, branches/PRs abertas, CI e evidências operacionais do ambiente controlado.

> Segurança: conforme `PROVIDER-ACCOUNT-ONBOARDING.md`, e-mails de proprietário, administradores de recuperação, tokens e segredos não devem ser registrados no GitHub. Este documento registra apenas o estado da verificação. Os valores exatos devem ficar no cofre/registro operacional externo.

## Resumo executivo

A Pulso ainda **não está pronta para ativar um cliente pagante em produção**, mas a maior parte do núcleo funcional já foi implementada em branches e PRs. O principal risco técnico atual não é construir novas features: é concluir a integração da pilha implementada, ativar provedores reais, regularizar a Meta/WABA e executar o smoke ponta a ponta com o worker comercial ainda desligado.

O MVP **não precisa** de billing SaaS, checkout próprio ou onboarding self-service para começar as primeiras vendas. Pelo desenho aprovado, os primeiros contratos e onboardings podem ser operados manualmente. Portanto, esses itens não bloqueiam o primeiro cliente.

## O que falta para começar as vendas

### P0 — bloqueadores antes de colocar cliente real

1. **Integrar a pilha funcional que ainda está fora de `main`.**
   - `main` contém o núcleo até takeover humano (#47–#50).
   - Lead qualification, orçamento, pagamento, alertas, mídia, clientes/oportunidades, métricas, equipe, privacidade, fidelidade do painel, evals e ambiente controlado (#51–#62) estão implementados em PRs empilhadas, mas ainda não foram integrados ao `main`.
   - As PRs #67–#78 estavam com CI verde na auditoria.

2. **Concluir a linha final do Painel/Platform Admin.**
   - PR #81: finalização do painel — CI verde.
   - PR #82: object storage genérico / Backblaze B2 — CI verde.
   - PR #83: Platform Admin — CI verde.
   - PR #85: convites de OWNER/MEMBER — possui checks vermelhos.
   - Diagnóstico local da #85: preflight, TypeScript, lint, format e testes passaram; o build de produção falha porque `VITE_API_BASE_URL` não é fornecido pelo workflow de CI. É um bloqueio de configuração de CI, não uma regressão funcional demonstrada.

3. **Ativar OpenAI real no ambiente controlado.**
   - Criar/usar projeto exclusivo do ambiente controlado.
   - Configurar chave real fora do Git.
   - Fixar modelos aprovados de conversa/transcrição.
   - Validar chamada real antes de ativar o worker.

4. **Regularizar Meta Business / WABA para envio externo real.**
   - O webhook e o número de teste Meta já provaram ingestão.
   - O primeiro envio externo falhou com Meta `130497`.
   - A evidência operacional aponta perfil empresarial incompleto, verificação de negócio pendente e problema de método de pagamento/WABA.
   - Não preencher dados empresariais fictícios para contornar a Meta.
   - Criar/regularizar Business Portfolio/WABA legítimo e depois vincular os ativos do cliente piloto.

5. **Concluir e-mail transacional para convites do painel.**
   - A implementação atual usa Resend para convites de OWNER/MEMBER.
   - Falta conta/domínio/remetente verificado e smoke de entrega real.

6. **Executar o smoke ponta a ponta completo antes de ativar vendas automáticas.**
   O teste deve provar, no mínimo:
   - WhatsApp real entra uma única vez no webhook;
   - mensagem persiste no tenant correto;
   - IA responde usando o Playbook correto;
   - resposta chega no WhatsApp;
   - conversa aparece no painel;
   - mídia funciona pelo storage privado;
   - pedido de orçamento chega ao humano;
   - aprovação humana volta para o bot;
   - comprovante gera pagamento pendente;
   - confirmação humana marca `WON`;
   - conversa entra em `HUMAN_ACTIVE`;
   - IA permanece silenciosa durante takeover humano.

7. **Manter `SALES_WORKER_ENABLED=false` até o smoke final ser aprovado.**
   - Ativar o worker é parte do go-live e deve acontecer somente após os gates acima.

### P1 — corrigir antes de depender do ambiente em produção

1. **Alinhar configuração efetiva do Railway com o `railway.json`.**
   - A auditoria anterior encontrou configuração efetiva do serviço com `preDeployCommand=null`, `healthcheckPath=null` e start em modo `dev`, apesar do arquivo versionado declarar o contrato esperado.
   - O `release:check` foi executado manualmente; isso não substitui configurar corretamente o serviço.

2. **Fechar inventário de propriedade e recuperação dos provedores.**
   - O checklist oficial ainda não registra, fora do GitHub, proprietário e administradores de recuperação de todos os provedores.
   - Railway e Cloudflare têm identidade autenticada confirmada e já usam a conta canônica da Pulso. Não há migração pendente nesses dois serviços.
   - A conta usada pelo projeto do game é separada e não deve ser usada neste repositório.
   - Os demais provedores precisam de confirmação explícita de propriedade/recuperação e devem ser alinhados à conta canônica da Pulso quando aplicável.

3. **Executar onboarding real do primeiro cliente.**
   - Tenant real.
   - WABA/número real.
   - Playbook aprovado.
   - OWNER real e equipe/permissões.
   - Testes de orçamento, pagamento, takeover e alertas com dados do cliente.

## Inventário de serviços atual

| Serviço | Função atual | Estado técnico | Conta/e-mail de proprietário |
| --- | --- | --- | --- |
| GitHub | Código, PRs e CI | Repositório `brnprotagonist/Modelo-Chat-Bot`; sessão CLI corrigida para `brnprotagonist` | Conta confirmada; e-mail primário não pôde ser lido com o escopo atual do token. Não registrar valor aqui. |
| Railway | Backend/webhook/API | Backend controlado publicado e acessível; configuração efetiva precisa ser alinhada ao `railway.json` | Identidade autenticada confirmada na conta canônica da Pulso. Nenhuma migração de e-mail é necessária. Valor exato fora do Git. |
| Neon PostgreSQL | Banco multi-tenant | `pulso_controlled`; migrations, release check e restore testados | Conta existe e ambiente foi provisionado; e-mail proprietário ainda não confirmado nesta auditoria. |
| Neon Managed Better Auth | Login do painel | Login cross-site Cloudflare → Railway validado; Platform Admin real ativado | Herdado da conta/projeto Neon; identidade pessoal não deve ser registrada no Git. |
| Cloudflare Pages | Frontend do Painel ADM | Painel canônico `pulsoadm.pages.dev`; domínio histórico redireciona | Identidade autenticada confirmada na mesma conta canônica da Pulso usada no Railway. Nenhuma migração de e-mail é necessária. Valor exato fora do Git. |
| Cloudflare DNS/TLS | DNS/TLS quando houver domínio próprio | Parte da arquitetura canônica; Pages funciona no domínio atual | Mesmo proprietário da conta Cloudflare acima. |
| Backblaze B2 | Object storage privado S3-compatible | Bucket controlado privado criado; Put/Head/Delete smoke aprovado na PR #82 | Conta operacional existe; e-mail proprietário não confirmado nesta auditoria. |
| Meta WhatsApp Cloud API | Canal WhatsApp | Webhook/test number funcionam; envio externo real bloqueado por regularização WABA/Business | Proprietário/recuperação ainda não confirmados; conta empresarial real precisa ser regularizada. |
| OpenAI API | Conversa, entendimento e transcrição | Adapter/contrato implementado; provider real ainda não habilitado no ambiente controlado | Conta/projeto real ainda precisa ser formalmente configurado e registrado fora do Git. |
| Resend | Convites de OWNER/MEMBER | Integração implementada na PR #85; entrega real não configurada | Conta/domínio/remetente ainda precisam ser configurados e registrados fora do Git. |
| GitHub Actions | CI | Checks ativos; sem secrets/variables de runtime do Pulso no repositório durante esta auditoria | Usa a identidade/repositório GitHub; não é uma conta operacional separada. |

## Serviços que não fazem mais parte da arquitetura canônica do bot

- **Supabase:** histórico/decisão anterior; a arquitetura canônica atual usa Neon + Neon Managed Better Auth.
- **VPS próprio:** histórico/decisão anterior; backend canônico atual está no Railway.
- **Cloudflare R2:** deixou de ser o requisito do ambiente controlado após a PR #82; o contrato foi generalizado para storage S3-compatible e o B2 foi validado.
- **ngrok:** ferramenta de preview/desenvolvimento, não dependência de produção do bot.
- **Render:** não faz parte da arquitetura canônica atual da Pulso.

## Estado das identidades de serviço

### Confirmado nesta auditoria

- GitHub: usuário operacional correto `brnprotagonist`.
- Railway: identidade autenticada confirmada na conta canônica da Pulso.
- Cloudflare: identidade autenticada confirmada na mesma conta canônica da Pulso.
- A conta do projeto do game permanece separada e não faz parte da operação da Pulso.

### Ainda precisa de confirmação explícita

- Neon / Neon Auth.
- Backblaze B2.
- Meta Business / WABA.
- OpenAI.
- Resend.
- Administradores de recuperação de todos os provedores.

## Critério objetivo para “podemos começar a vender”

Considerar a Pulso pronta para o primeiro cliente pagante somente quando todos os itens abaixo estiverem verdadeiros:

- pilha #51–#62 e finalizações necessárias integradas na branch de release;
- PR #85 sem CI vermelho;
- OpenAI real funcionando;
- Meta/WABA legítimo capaz de enviar e receber com número real;
- storage privado funcionando no build integrado;
- convites OWNER/MEMBER entregues de verdade;
- Railway com release/healthcheck corretos;
- `pnpm onboarding:check smoke` verde;
- smoke WhatsApp → IA → painel → orçamento → pagamento → takeover verde;
- proprietário/recuperação de cada provedor registrados fora do Git;
- primeiro tenant real configurado;
- autorização explícita de go-live;
- somente então `SALES_WORKER_ENABLED=true`.

## Próxima sequência recomendada

1. Corrigir CI da PR #85.
2. Integrar/ordenar as PRs abertas sem perder a alteração de B2 da #82.
3. Consolidar uma branch candidata a release e rodar todos os testes.
4. Confirmar a propriedade dos provedores restantes e alinhar cada conta à identidade canônica da Pulso quando necessário. Railway e Cloudflare já estão corretos. Registrar recuperação fora do Git e manter a conta do game separada.
5. Configurar OpenAI real.
6. Regularizar Meta Business/WABA e o número real do piloto.
7. Configurar Resend/remetente verificado.
8. Rodar onboarding smoke completo com o worker desligado.
9. Onboardar o primeiro cliente real e repetir o smoke.
10. Pedir autorização explícita de go-live e só então ativar o worker.
