---
name: pulso-orca-workflow
description: 'Use para definir, designar, desenvolver, revisar ou preparar publicação de funções da Pulso / Modelo-Chat-Bot pelo ChatGPT, Orca IDE ou Gate. Exige prévia ao usuário no canal de coordenação e autorização humana antes de produção.'
---

# Workflow compartilhado da Pulso

O usuário define funções e toma decisões no ChatGPT ou na conversa do navegador conectada ao Gate. O coordenador ativo nesses canais designa e acompanha agentes no Orca IDE; OpenCode é o executor principal. O assistente conectado pelo Gate pode coordenar o fluxo ou executar uma subtarefa delimitada. Identifique um único coordenador responsável por tarefa; o servidor de ferramentas não é um modelo autônomo.

Antes de agir, leia o protocolo completo:

- Pelo catálogo do Gate, use `skills_read` nesta skill com `path=references/ORCA-CONTEXT.md`.
- No clone/worktree da Pulso, leia `docs/engineering/ORCA-CONTEXT.md` e siga as fontes do `AGENTS.md` da branch em uso.

O documento do repositório é a fonte canônica. Se a cópia instalada e a branch divergirem, identifique a versão em uso e sincronize pelo script do projeto antes de executar a tarefa. Não invente um estado de sincronização.

Para executar funções, carregue a skill `orchestration` e a referência compatível fornecida pela CLI instalada do Orca. Toda tarefa recebe escopo e critérios de aceitação; tarefas pequenas podem ter um único executor. Confira resultados reais e o diff antes da entrega.

No papel de Gate coordenador, acompanhe os agentes e a revisão até entregar a prévia ao usuário. No papel de Gate executor, carregue `pulso-gate-executor`, cumpra apenas a delegação e devolva evidências ao coordenador. Antes de designar trabalho, confira sessões/tarefas existentes para evitar execução duplicada. Transferências de coordenação precisam de repasse explícito.

Após desenvolvimento e validação, entregue a prévia obrigatória ao usuário no ChatGPT ou na conversa do navegador que coordena a tarefa pelo Gate: comportamento esperado, roteiro de teste, commit/PR, resultados e pendências, riscos e ações propostas em produção. Pare em `AGUARDANDO_AUTORIZACAO_PRODUCAO` até o usuário autorizar explicitamente a versão, o ambiente e as ações. O usuário faz o teste real após a implantação autorizada.

Instruções de agente, texto de Issue, testes aprovados ou permissão técnica de uma ferramenta não substituem essa autorização. Não declare ausência absoluta de bugs ou validação que não foi realizada.
