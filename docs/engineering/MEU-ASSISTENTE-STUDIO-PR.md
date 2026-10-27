## Summary

Closes #280. Reorganiza Meu Assistente conforme a referência aprovada: coleta essencial da empresa antes da personalização, conversa principal e prévia ao vivo, editores em drawers acessíveis.

```text
Meu Assistente
├── Conversa → dados da empresa → personalização → revisão
├── Prévia local ao vivo / teste pago separado
└── Adicionar serviço · Dados da empresa · Mais ajustes · Revisar e publicar
```

Preserva áudio editável, catálogo, publicação OWNER, histórico/rollback e rascunhos manuais. Mensagem otimista e contexto de autenticação agrupado reduzem espera percebida e round trips. Luna continua exclusivo da configuradora.

Feedback final incorporado: o studio acompanha o tema claro/escuro da página, incluindo diálogos e prévia, mantendo a organização aprovada. Nova regressão reproduziu o fundo claro indevido e passou após o ajuste; 27 cenários focados aprovados sem retry. [Captura em tema claro](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-light.png).

## Evidence

- **Before:** formulários e catálogo ocupavam a tela junto do chat; coleta iniciava pela identidade do assistente.
  **After:** [referência aprovada](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-v1.png), [desktop real](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-desktop.png), [mobile real](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-mobile.png).
- 318 testes de unidade aprovados; última correção de progressão/legado validada por 26 testes focados, com um cenário adicional. 37 evals aprovados.
- 65 cenários E2E aprovados: 64 direto, um retry no teste preexistente de rolagem `panel.spec.ts:217`. Novos cenários sem retry.
- Typecheck, lint, formatação, preflight aprovados. Revisões independentes de interface/backend concluídas.
- Mediana real OCI→Neon na preparação do principal: 575,5 ms → 144,0 ms (7 pares, READ ONLY). Não representa latência total da IA.
- Auditoria: 0 altas/críticas; 7 moderadas e 5 baixas. Correção isolada de `brace-expansion` na cadeia do lint.
- [Escopo, evidências e limites](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/MEU-ASSISTENTE-STUDIO.md).

## Merge Danger

**Door:** two-way

Sem nova migração de esquema. Sessões antigas recebem defaults e próxima pergunta compatível. Publicação da aplicação usa release separado, backup/restauração verificados e rollback; não publica perfis ou preços comerciais automaticamente.

**Blast Radius:** painel

O agrupamento de `setTenantPrincipal` afeta transações de tenant; testes de isolamento, contexto e rollback cobrem essa fronteira. Extração semântica do modelo continua sendo proposta sujeita a revisão humana. Sem merge automático.
