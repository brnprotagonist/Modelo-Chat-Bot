# Meu Assistente — rascunho por empresa (#247)

Primeira fatia de #244, conforme roadmap #245 e contrato técnico #246. O aceite do contrato e o rollout são decisões separadas da revisão deste código. Esta entrega não inclui simulador, publicação, versões ou edição do conhecimento.

## Comportamento

O proprietário pode editar um nome (1–60 caracteres), escolher uma das três personalidades fixas e escrever um objetivo livre (1–2000 caracteres). As sugestões de orçamento, agendamento e atendimento são exemplos editáveis. Salvar cria ou atualiza somente um rascunho da própria empresa.

`ASSISTANT_DRAFT_ENABLED=false` é o padrão. Com a flag desligada, o painel conserva a navegação existente e a API não permite salvar. Não alterar a flag do piloto ou executar migrations na produção sem autorização de rollout.

O rascunho fica na tabela `assistant_drafts`, separado de `playbook_versions` e `active_playbooks`. O worker comercial não consulta essa tabela. Salvar não chama IA, Meta ou integrações, não publica o Playbook e não altera conversas, oportunidades ou jobs.

## API e autorização

- `GET /api/settings/assistant`: sessão obrigatória; retorna `enabled`, `canEdit` e `draft`. MEMBER ativo da empresa pode consultar; somente OWNER pode editar. Respostas usam `Cache-Control: no-store`.
- `PUT /api/settings/assistant`: recebe exatamente `assistantName`, `personality`, `objectiveText` e `revision`. Campos extras e seletores de tenant são rejeitados.
- Personalidades: `FRIENDLY_CLOSE`, `PROFESSIONAL_DIRECT`, `CASUAL_WELCOMING`.
- A primeira gravação exige `revision: 0`. Cada gravação incrementa a revisão. Revisão antiga e primeira gravação concorrente retornam `409 assistant_draft_conflict`; o texto local permanece disponível na interface.
- Tenant deriva da membership autenticada. MEMBER não ganha edição por `GERENCIAR_EQUIPE` ou permissões financeiras. `PLATFORM_SUPPORT` não ganha acesso a este novo contrato. Empresa suspensa recebe `423`, conforme autenticação existente.
- A transação verifica novamente OWNER/membership/empresa ativa e registra `ASSISTANT_DRAFT_SAVED` na auditoria sem copiar o objetivo para logs. RLS forçada protege a tabela também sob um papel sem bypass.

## Limites do objetivo

O validador dá erros compreensíveis para comandos incompatíveis com guardrails comerciais ou promessas de execução de integrações externas. Essa checagem determinística é uma ajuda de configuração, não uma prova semântica de segurança de texto arbitrário. Todo texto continua sendo dado não privilegiado. Nenhum objetivo é inserido no prompt ou usado pelo motor nesta entrega; futuras simulação e publicação precisam de suas próprias validações e testes.

## Validação e operação

Migration aditiva: `0020_assistant_drafts.sql`. Reutiliza o runner transacional do projeto; não executar automaticamente em produção nesta entrega.

Testes focados:

```sh
pnpm exec vitest run apps/api/tests/assistant-policy.test.ts apps/api/tests/assistant-draft.test.ts
pnpm exec playwright test e2e/meu-assistente.spec.ts
```

Os testes de persistência exigem `TEST_DATABASE_URL` apontando para PostgreSQL descartável. O Playwright utiliza banco separado, auth fake e flag habilitada apenas no servidor de teste. Executar também checks existentes, Core Evals e Client Evals antes de considerar o PR pronto.
