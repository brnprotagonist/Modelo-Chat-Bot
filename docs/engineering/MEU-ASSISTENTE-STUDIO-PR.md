## Summary

Atualização de áudio e alinhamento comercial: corrige gravações WebM reais do microfone, prepara WAV no navegador e permite recuperar áudio após falha. Serviços, preços, base de cobrança, duração e regras agora integram o rascunho salvo; o teste usa esse snapshot e a publicação ativa perfil e catálogo juntos, inclusive no rollback. O WhatsApp usa a mesma configuração publicada. Migração expansiva preserva versões legadas. [Critérios e provas](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/MEU-ASSISTENTE-ALINHAMENTO-AUDIO.md).

Validação desta atualização: 343 testes, 32 E2E no Brave sem retries e smoke real com três chamadas totais (transcrição, Luna configuradora e vendas). O áudio extraiu consultoria de R$ 150 por unidade e curso completo de três dias por R$ 550; o atendimento retornou esse preço. Tipos, lint e preflight aprovados. Backup restaurado e migração candidata aprovados antes da ativação. Sem merge.

Closes #280. Reorganiza Meu Assistente conforme a referência aprovada e o feedback final: coleta empresarial contextual antes da personalização, conversa principal e teste real com IA, editores em drawers acessíveis e tema integrado ao painel.

```text
Meu Assistente
├── Conversa → dados da empresa → personalização → revisão
├── Teste com IA → salvar rascunho → envio explícito → resposta real
└── Adicionar serviço · Dados da empresa · Mais ajustes · Revisar e publicar
```

Preserva áudio editável, catálogo, publicação OWNER, histórico/rollback e rascunhos manuais. Mensagem otimista e contexto de autenticação agrupado reduzem espera percebida e round trips. Luna continua exclusivo da configuradora.

Remove a prévia fictícia e corrige perguntas repetidas após respostas parciais. Dados anteriores só mudam quando identificados em `updatedFields`; `nextRequirement` valida a pendência da pergunta e preserva a pergunta específica na retomada. Salvar o rascunho não consulta a IA. O teste mantém o modelo real de vendas, o Motor e os limites existentes. [Critérios finais e evidências](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/MEU-ASSISTENTE-TESTE-IA.md).

Feedback final incorporado: o studio acompanha o tema claro/escuro da página, incluindo diálogos e prévia, mantendo a organização aprovada. Nova regressão reproduziu o fundo claro indevido e passou após o ajuste; 27 cenários focados aprovados sem retry. [Captura em tema claro](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-light.png).

## Evidence

- Ajuste contextual de 28/10: o recorte de conhecimento usa o assunto recente em respostas curtas e prioriza a política comercial correspondente dentro do teto existente. Eve e adapter direto aproveitam fatos já declarados, sem pedir ao cliente que desenhe a solução. Adapter direto sem retries automáticos. [Critérios e evidências](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/MEU-ASSISTENTE-CONTEXTO-COMERCIAL.md).
- 32 testes focados finais aprovados, incluindo resposta somente numérica, mudança de assunto após várias perguntas comerciais, logging e uma requisição em falha do provedor; typecheck, lint, preflight e formatação aprovados. Smoke real do artefato final: uma chamada Eve/DeepSeek, HANDOFF, fatos de segmento/dor/volume preservados e nenhuma nova pergunta. CI integral desta atualização: 325 testes, 37 evals e 69 E2E aprovados. Publicação autorizada concluída, sem merge; [registro operacional](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/audits/2026-10-28-sales-context-production.md).

- Correção final: 37 testes focados de backend e 30 E2E aprovados sem retry, incluindo preservação de respostas, envio duplo e ausência de cobrança automática.

- **Before:** formulários e catálogo ocupavam a tela junto do chat; coleta iniciava pela identidade do assistente.
  **After:** [referência aprovada](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-v1.png), [desktop real](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-desktop.png), [mobile real](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/images/meu-assistente-studio-mobile.png).
- CI final do código publicado: 321 testes de unidade e 37 evals aprovados.
- 69 cenários E2E aprovados: 68 direto, um retry no teste preexistente de rolagem `panel.spec.ts:217`. Novos cenários sem retry.
- Smoke real aprovado: duas chamadas Luna para a resposta parcial/conclusão e uma ao modelo Eve/DeepSeek do simulador; sem dados de clientes ou envio externo.
- Typecheck, lint, formatação, preflight aprovados. Revisões independentes de interface/backend concluídas.
- Mediana real OCI→Neon na preparação do principal: 575,5 ms → 144,0 ms (7 pares, READ ONLY). Não representa latência total da IA.
- Auditoria: 0 altas/críticas; 7 moderadas e 5 baixas. Correção isolada de `brace-expansion` na cadeia do lint.
- [Escopo, evidências e limites](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/MEU-ASSISTENTE-STUDIO.md).

## Merge Danger

**Door:** two-way

Sem nova migração de esquema. Sessões antigas recebem defaults e próxima pergunta compatível. Publicação da aplicação usa release separado, backup/restauração verificados e rollback; não publica perfis ou preços comerciais automaticamente.

**Blast Radius:** painel e comportamento comercial compartilhado

O agrupamento de `setTenantPrincipal` afeta transações de tenant; testes de isolamento, contexto e rollback cobrem essa fronteira. O ajuste contextual alcança simulador e atendimento normal, preservando modelo, fontes e validação comercial. Extração semântica do modelo continua sendo proposta sujeita a revisão humana. Sem merge automático.
