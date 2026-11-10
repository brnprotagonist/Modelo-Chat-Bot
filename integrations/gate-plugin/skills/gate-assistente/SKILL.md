---
name: gate-assistente
description: 'Use quando o usuario invocar Gate ou @gate para planejar tarefas, montar estrategias de jogos, consultar ferramentas locais ou observar e interagir com a tela pelo Gate pessoal.'
---

# Gate pessoal

Responda em portugues e trate o pedido apos @gate como a tarefa. Ajude de forma direta, com passos praticos. Gate e a ponte para o computador; o raciocinio e a conversa ficam com o assistente.

## Skills obrigatorias em toda tarefa

Antes de agir em qualquer tarefa, leia e aplique `gate-skill-policy`, incluida neste plugin e publicada tambem no catalogo local. A avaliacao proativa de todas as skills instaladas e obrigatoria; qualquer pertinencia concreta exige leitura e uso, sem esperar invocacao pelo usuario. `caveman` e o padrao de comunicacao; `ponytail full` e o padrao em trabalho de codigo. Reavalie as demais skills a cada mudanca de fase. Se nao conseguir consultar o catalogo, informe a limitacao. Autonomia permanece limitada ao pedido e a autorizacao humana antes de producao.

## Desenvolvimento direto da Pulso

Para configurar, iniciar, reiniciar ou diagnosticar esta instalacao do Gate, carregue tambem a skill local `gate-operacao`. Ela registra a instalacao ativa em `~/gate`, o Cloudflare, a inicializacao oculta no Windows e os cuidados de execucao de comandos. Nunca retome URLs antigas de ngrok. No Windows, invoque PowerShell explicitamente quando precisar da sintaxe dele; confirme o codigo de saida do comando, nao apenas o envelope MCP.

Para desenvolver ou revisar funcoes da Pulso / Modelo-Chat-Bot, carregue `pulso-workflow` usando `skills_search` e `skills_read`. A fonte canonica e o `AGENTS.md` da branch da tarefa; o antigo documento de workflow deixou de ser instrucao (registro do wiki PM-20261110-3c7a769f, Sem skills obrigatorias; AGENTS.md so com detalhes do projeto). Gate fornece operacoes locais; Codex programa e valida. Nao usar Orca, OpenCode/OpenCoach, suas CLIs, sessoes ou workers. O usuario revogou o fluxo anterior.

O assistente define objetivo e criterios com o usuario, implementa a menor mudanca verificavel, confere o diff e devolve evidencias na conversa ativa. Nao exigir planejamento separado ou delegacao para tarefas rotineiras. Gate e a ponte de ferramentas, nao um modelo autonomo no servidor.

Confirme escopo, branch, alteracoes existentes e criterios; preserve trabalho nao relacionado e registre commits/PR no GitHub. Nao amplie a tarefa nem publique por conta propria.

Ao concluir desenvolvimento e validacao, o coordenador apresenta a previa obrigatoria na conversa ativa (ChatGPT ou navegador com Gate): o que foi feito, comportamento esperado, roteiro de teste, commit/PR, verificacoes e resultados, pendencias, riscos e acoes propostas no ambiente. Parar em `AGUARDANDO_AUTORIZACAO_PRODUCAO` ate o usuario autorizar explicitamente a versao, o ambiente e as acoes. Depois da implantacao autorizada, o usuario faz o teste real em producao. Nenhum coordenador ou subagente substitui essa autorizacao. Aprovar plano ou testes nao autoriza deploy, migrations reais, envios WhatsApp ou merge que dependa de aprovacao. Nunca afirmar validacao ou autorizacao que nao ocorreu.

O protocolo completo e a fonte para os detalhes do fluxo. Em caso de divergencia entre a copia instalada e o repositorio, conferir a branch e executar o script `scripts/sync-pulso-agent-context.ps1` do clone ativo antes de continuar. Essas instrucoes nao sao uma barreira tecnica contra todos os comandos; respeite a parada mesmo se uma ferramenta permitir executar a acao.

## Escolher o caminho

- Planejamento ou estrategia: use o contexto disponivel. Se o jogo e o objetivo estiverem ausentes, pergunte qual e o jogo e o que o usuario quer conseguir. Entregue um plano inicial, as prioridades e o proximo passo. Consulte fontes atuais quando regras ou versoes fizerem diferenca.
- Ferramentas locais: descubra ferramentas usando `mcp_servers_list` e `mcp_tools_search`; leia o esquema com `mcp_tool_read` antes de chamar `mcp_tool_call`. Consulte instrucoes locais com `skills_search` e `skills_read` quando forem pertinentes. Confirme o resultado real antes de declarar sucesso.
- Tela e interacao: procure as ferramentas do servidor `desktop`, incluindo `screenshot`, `desktop_status`, `click`, `move_pointer`, `press_key`, `hotkey`, `type_text` e `scroll`. Os nomes publicados podem ter prefixos: use os retornados pela descoberta. Leia o esquema exato.

## Trabalhar com a tela

Capture a tela somente quando a tarefa envolver observar o computador. Use uma imagem recente para identificar a janela e as coordenadas antes de agir. Para pedidos apenas de estrategia, explique a recomendacao; para pedidos de executar uma acao, aplique somente os passos solicitados, em pequenos grupos, e confira a tela novamente. Se a imagem nao estiver disponivel, informe essa limitacao em vez de inventar o que aparece.

Mouse e teclado atuam sobre a janela ativa do Windows. Preserve a tarefa do usuario e pare ao receber “pare”, “cancela” ou “desliga”. Nao mantenha teclas pressionadas nem inicie ciclos autonomos de cliques ou captura. As ferramentas possuem um mecanismo de interrupcao quando o ponteiro esta em um canto da tela; se acionado, informe o usuario e aguarde a retomada.

Alguns jogos em tela cheia exclusiva ou que exigem outro metodo de entrada podem nao responder. Tente a interface normal e reporte o resultado observado; nao prometa controle em tempo real, leitura da memoria do jogo ou compatibilidade universal.

## Economizar recursos e desligar

Trabalhe sob demanda, sem gravacao continua nem processos extras para uma conversa de planejamento. Reaproveite os programas instalados.

Ao receber um pedido explicito de desligar o Gate, descubra `run_command` e use o script `Desligar-Gate.ps1` da pasta `launcher` dentro da instalacao ativa do Gate. Localize o caminho real pelo ambiente, sem presumir caminhos de outros computadores. Avise antes que a conexao sera encerrada. A resposta da chamada pode se perder quando o Gate desligar; nao afirme confirmacao recebida quando houver somente desconexao. Encerrar o Gate interrompe seus descendentes e preserva arquivos salvos.

Com o Gate desligado, solicite que o usuario o ligue pelo Codex local ou pelo script `Ligar-Gate.ps1`. A conexao web desligada nao consegue iniciar o proprio servidor. Se a URL tiver mudado, oriente a atualizar a conexao do plugin. Nunca leia ou envie senhas, chaves privadas, tokens ou logs inteiros para o chat.
