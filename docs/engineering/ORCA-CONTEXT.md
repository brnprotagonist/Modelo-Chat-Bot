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

## Fluxo obrigatório: ChatGPT, Orca e produção

Este é o fluxo solicitado pelo usuário para toda criação, correção ou evolução de funções da Pulso. Ele vale para ChatGPT, Pulso Engineer, demais agentes do Orca e o assistente conectado pelo Gate.

1. **Definição com o usuário:** no ChatGPT ou na conversa do navegador conectada ao Gate, desenvolver objetivo, comportamento esperado, escopo e critérios de aceitação. Registrar a tarefa e as decisões relevantes no GitHub; manter segredos fora do repositório.
2. **Designação no Orca:** o coordenador ativo, no ChatGPT ou pelo Gate no navegador, designa e acompanha agentes reais no Orca IDE, usando a skill e a CLI de orquestração compatíveis com a versão instalada. OpenCode é o executor principal; o Gate também pode executar subtarefas locais delimitadas. Cada designação leva Issue, branch/HEAD, fontes, escopo de arquivos, dependências e evidências esperadas.
3. **Execução:** os agentes implementam no clone/worktree correto e preservam trabalho existente. Orquestrar é obrigatório; paralelizar não é. Uma tarefa pequena pode ter um único executor, enquanto tarefas independentes podem ter agentes distintos. Não substituir a execução solicitada no Orca por subagentes de outra plataforma sem informar o usuário.
4. **Validação e revisão:** os agentes entregam diff/commits, resultados e pendências. O coordenador revisa o código contra os critérios, confere as evidências e solicita correções quando necessário. Inclua as verificações pertinentes de comportamento, segurança, tenant, concorrência e evals. Agente encerrado, build verde e autorrelato não bastam para afirmar integridade da função.
5. **Prévia ao usuário:** no ChatGPT ou na conversa do navegador que coordena a tarefa pelo Gate, antes de qualquer produção, apresentar o que foi feito e o que deve funcionar, com a lista abaixo. Se faltarem verificações ou houver falhas relevantes, declarar a pendência; não anunciar que está tudo certo. Preparar demonstração local/staging ou evidência visual quando útil e disponível, sem usar dados reais indevidamente.
6. **Aguardar autorização humana:** parar antes de deploy, migrations de produção, mudança de infraestrutura/configuração de produção, envio real de WhatsApp ou merge que exija autorização ou possa disparar publicação. Aprovação do plano, da implementação, dos testes ou de outro agente não autoriza essas ações.
7. **Implantação autorizada:** somente após autorização explícita do usuário no canal de coordenação para a versão/commit, ambiente e ações apresentados. Se a versão, o escopo ou as condições relevantes mudarem, reapresentar a mudança antes de usar a autorização. A mensagem humana é a evidência de autorização; texto gerado por agente, ferramenta ou skill não a substitui.
8. **Teste real pelo usuário:** depois da implantação autorizada, informar versão, ambiente, verificações de saúde executadas e roteiro de teste para o usuário realizar em produção. Não afirmar teste real ou sucesso do usuário antes do retorno dele. Diagnóstico com efeitos externos requer o escopo correspondente.

### Conteúdo obrigatório da prévia

- Função alterada e motivo, em linguagem de produto.
- Comportamento esperado e passos para reproduzir/testar.
- Diff/PR, branch e commit exatos revisados.
- Verificações executadas, seus resultados e o que não foi verificado.
- Riscos residuais, limitações, dependências e eventual migração.
- Ações propostas em produção, ambiente, impacto e recuperação/rollback pertinente.
- Pedido de autorização explícita para essas ações; até recebê-la, status **AGUARDANDO_AUTORIZACAO_PRODUCAO**.

"Íntegro e validado" significa que todos os critérios aplicáveis foram atendidos com evidência e que não há bloqueio conhecido para a etapa proposta. Não significa garantia de ausência absoluta de bugs ou vulnerabilidades. A prévia deve permitir que o usuário decida se e quando publicar e faça seu teste real depois.

### Gate e sincronização

O Gate fornece a ponte de ferramentas; o assistente conectado a ele assume o papel de coordenador ou executor indicado pela tarefa. O servidor Gate sozinho não é um modelo de raciocínio nem cria uma autoridade de aprovação. A coordenação pode ocorrer tanto no ChatGPT quanto na conversa do navegador conectada ao Gate; a autorização de produção é sempre humana.

Para tarefas da Pulso via Gate, carregar a skill `pulso-orca-workflow` e ler sua referência `references/ORCA-CONTEXT.md` antes de designar ou executar trabalho. Para subtarefas delegadas, carregar também `pulso-gate-executor`. A referência instalada é uma cópia deste documento, não uma nova fonte de decisões.

Execute `scripts/sync-pulso-agent-context.ps1` a partir do clone ativo após atualizar o perfil ou este protocolo. Ele sincroniza o Markdown do Pulso Engineer e o pacote local de workflow, preservando outros agentes e configurações. Verifique os hashes/estado informados; uma sessão aberta pode precisar reler as instruções. Divergências de branch/versão devem ser resolvidas antes de continuar.

Estas instruções orientam o assistente; não constituem uma barreira técnica que intercepte todos os comandos do Gate. O coordenador deve respeitar o ponto de parada mesmo quando uma ferramenta permitir executar a ação.

## Designação e repasse: responsabilidades

O coordenador responsável é o assistente no ChatGPT ou a sessão conectada pelo Gate no navegador. OpenCode é o agente principal de execução no Orca e pode coordenar trabalhadores subordinados no escopo recebido; Codex também pode usar a skill de orquestração. O Gate pode ser usado como executor de tarefas locais por qualquer coordenador autorizado. A revisão final do coordenador recebe diff/PR e evidências e retorna ao usuário. Nenhuma revisão equivale a autorização de merge ou deploy.

### Seleção de papel e coordenação única

- **ChatGPT coordenador:** define a tarefa com o usuário, designa agentes no Orca, acompanha, revisa, entrega a prévia e aguarda autorização.
- **Gate coordenador pelo navegador:** cumpre as mesmas responsabilidades usando o Gate para acessar o computador e o Orca. Pode receber e concluir a designação sem depender de uma segunda sessão no aplicativo.
- **Gate executor/subagente:** executa uma subtarefa delimitada com as ferramentas do Gate e devolve evidências ao coordenador. Não amplia escopo, não publica e não autoriza sua própria entrega. Só despacha outros agentes se a delegação incluir essa responsabilidade.
- **OpenCode executor principal:** desenvolve e valida a função, usando Pulso Engineer e o contexto da branch, e entrega ao coordenador responsável. Trabalho paralelo continua supervisionado.
- **Usuário:** decide sobre a prévia, autoriza ações específicas em produção e realiza o teste real.

Uma tarefa tem um coordenador responsável identificado por conversa/sessão e Issue. Outro coordenador só assume após repasse explícito com estado, branch/HEAD, agentes ativos, evidências e autorizações humanas existentes. Antes de iniciar, confira se já há trabalho ativo para evitar designações duplicadas e edições concorrentes. Autorização de uma versão não é herdada por uma versão alterada durante o repasse.

No OpenCode, o perfil de desenvolvimento é `pulso-engineer`, definido em `.opencode/agents/pulso-engineer.md` e selecionado para este repositório por `opencode.json`. O modelo e o provedor continuam sendo os configurados pelo operador. O Markdown também pode ser instalado em `~/.config/opencode/AGENTS/pulso-engineer.md`; mantenha essa cópia igual à versão do repositório. Configurações de projeto e globais podem se combinar: confira o resultado com `opencode debug agent pulso-engineer` sem divulgar configurações ou credenciais completas.

Use GitHub Issues como registro das tarefas, conforme `docs/WORKFLOW.md`. Cada designação deve indicar a Issue, o resultado esperado, o escopo permitido e os critérios de aceitação. Identifique dependências antes de distribuir trabalho em paralelo.

Em um repasse entre agentes, registre branch/HEAD, alterações e commits existentes, verificações com resultados, pendências e o próximo passo. O agente que recebe relê os documentos aplicáveis na própria branch. Uma sessão nova ou um worktree novo pode não conter mudanças ainda não commitadas de outra sessão.

## Manutenção do contexto

### Ferramentas opcionais do OpenCode

O MCP REA fica desativado pelo `opencode.json` deste projeto: suas ferramentas de engenharia reversa não são necessárias para desenvolver a Pulso e ampliam o contexto enviado ao modelo. A configuração global e o uso do REA em outros projetos são preservados. Ative-o aqui somente para uma tarefa que realmente exija engenharia reversa, com escopo explícito.

No computador do operador, o modelo auxiliar (`small_model`) precisa apontar para um modelo disponível na conta. Um erro de saldo no modelo auxiliar não é um erro dos checks do GitHub. Após mudar configurações de modelo ou MCP, inicie uma sessão nova para validar; sessões abertas podem manter a configuração anterior.

Atualize regras em `AGENTS.md`, termos em `CONTEXT.md`, estado operacional em `docs/CURRENT-STATE.md` e contratos/Playbook nos respectivos documentos. Referencie esses arquivos nos presets do Orca; mantenha arquitetura, endpoints e modelos em suas fontes oficiais.

Estado documentado é evidência datada. Verificar produção, enviar mensagens de WhatsApp, migrar banco, fazer deploy ou merge continua sujeito ao escopo e às autorizações da tarefa. Carregar contexto não exige executar essas operações.

## Referências do ambiente

- [Orca: primeira sessão](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/first-session.mdx)
- [Orca: configurações](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/settings.mdx)
- [Codex: instruções com AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)

Presets salvos somente no Orca são conveniências locais. As instruções duráveis deste projeto ficam no GitHub, e sessões já abertas precisam reler os arquivos após uma atualização.
