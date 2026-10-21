# Contexto do projeto no Orca

Este guia conecta as sessões do Orca às fontes já versionadas da Pulso. Orca organiza projetos, sessões e workspaces; o agente escolhido interpreta as instruções. O histórico de outro chat não deve ser presumido como contexto disponível.

## Antes de cada tarefa

1. Confirme que o diretório de trabalho pertence ao clone de `brnprotagonist/Modelo-Chat-Bot` ou a um worktree dele. Registre branch, HEAD e alterações existentes.
2. Leia `AGENTS.md`, `README.md`, `CONTEXT.md`, `docs/CURRENT-STATE.md`, `docs/WORKFLOW.md` e `docs/PRODUCT-DEFINITION-GATE.md` na branch em uso.
3. Leia a Issue vinculada e os contratos de produto, engenharia e Playbook relacionados ao escopo. Use a precedência definida em `docs/CURRENT-STATE.md`.
4. Antes de alterar arquivos, resuma o objetivo, os critérios de aceitação, os documentos aplicáveis e as verificações previstas. Informe conflitos ou informações ausentes que afetem a tarefa.

O carregamento está conferido quando o agente consegue identificar a branch/HEAD, o objetivo da Issue, as fontes aplicáveis e os critérios de aceitação. Um arquivo presente no Explorer não comprova que a sessão o leu. Quando o agente não carregar `AGENTS.md` automaticamente, forneça explicitamente o pedido de leitura abaixo antes da tarefa.

## Pedido de leitura para novas sessões

> Trabalhe neste repositório da Pulso. Antes de propor alterações, leia AGENTS.md e siga docs/engineering/ORCA-CONTEXT.md. Confirme a branch/HEAD, o objetivo da tarefa, as fontes aplicáveis e os critérios de aceitação. Use a Issue vinculada para o escopo e o CURRENT-STATE para o estado operacional registrado. Sinalize contradições e diferencie documentação de verificações atuais. Aguarde a definição da tarefa se nenhuma Issue ou objetivo tiver sido informado.

Esse pedido é uma entrada para o contexto, não uma cópia da arquitetura ou uma autorização para implementar uma tarefa ainda não definida.

## Designação e repasse de tarefas

O fluxo de trabalho no Orca usa OpenCode como agente principal de coordenação e execução. Codex também pode usar a skill de orquestração; a revisão posterior pelo ChatGPT recebe o diff/PR e as evidências de verificação. Todos seguem as mesmas fontes deste repositório. A revisão não equivale a autorização de merge ou deploy.

No OpenCode, o perfil de desenvolvimento é `pulso-engineer`, definido em `.opencode/agents/pulso-engineer.md` e selecionado para este repositório por `opencode.json`. O modelo e o provedor continuam sendo os configurados pelo operador. O Markdown também pode ser instalado em `~/.config/opencode/AGENTS/pulso-engineer.md`; mantenha essa cópia igual à versão do repositório. Configurações de projeto e globais podem se combinar: confira o resultado com `opencode debug agent pulso-engineer` sem divulgar configurações ou credenciais completas.

Use GitHub Issues como registro das tarefas, conforme `docs/WORKFLOW.md`. Cada designação deve indicar a Issue, o resultado esperado, o escopo permitido e os critérios de aceitação. Identifique dependências antes de distribuir trabalho em paralelo.

Em um repasse entre agentes, registre branch/HEAD, alterações e commits existentes, verificações com resultados, pendências e o próximo passo. O agente que recebe relê os documentos aplicáveis na própria branch. Uma sessão nova ou um worktree novo pode não conter mudanças ainda não commitadas de outra sessão.

## Manutenção do contexto

Atualize regras em `AGENTS.md`, termos em `CONTEXT.md`, estado operacional em `docs/CURRENT-STATE.md` e contratos/Playbook nos respectivos documentos. Referencie esses arquivos nos presets do Orca; mantenha arquitetura, endpoints e modelos em suas fontes oficiais.

Estado documentado é evidência datada. Verificar produção, enviar mensagens de WhatsApp, migrar banco, fazer deploy ou merge continua sujeito ao escopo e às autorizações da tarefa. Carregar contexto não exige executar essas operações.

## Referências do ambiente

- [Orca: primeira sessão](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/first-session.mdx)
- [Orca: configurações](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/settings.mdx)
- [Codex: instruções com AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)

Presets salvos somente no Orca são conveniências locais. As instruções duráveis deste projeto ficam no GitHub, e sessões já abertas precisam reler os arquivos após uma atualização.
