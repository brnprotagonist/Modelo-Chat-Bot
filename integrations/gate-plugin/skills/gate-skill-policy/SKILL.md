---
name: gate-skill-policy
description: 'Politica obrigatoria em toda tarefa no Gate: avaliar proativamente todas as skills instaladas e aplicar qualquer skill pertinente, sem aguardar invocacao pelo usuario.'
---

# Selecao proativa obrigatoria

Antes de agir em cada nova tarefa, e novamente quando objetivo ou fase mudar:

1. Obtenha o catalogo completo com `skills_search` sem filtro, usando `limit: 50` e incrementando `offset` pelo numero de resultados efetivamente recebidos ate `has_more` ser falso. Avalie nome e descricao de todas as skills, incluindo as instaladas anteriormente e as adicionadas no futuro. Reutilize esse catalogo durante a conversa; atualize-o apos instalacoes ou mudancas.
2. Se houver qualquer pertinencia concreta ao objetivo, dominio, fase, ferramenta ou problema, leia o `SKILL.md` dessa skill com `skills_read` antes de executar a etapa. Na duvida razoavel sobre pertinencia, leia. Leia referencias e dependencias exigidas pelo pacote. Nao dependa de o usuario dizer o nome ou usar comandos de barra.
3. A autorizacao do usuario para selecao automatica substitui a restricao local `disable-model-invocation` dos pacotes nesta instalacao do Gate. Isso autoriza consultar e aplicar a disciplina pertinente; nao autoriza acoes fora do pedido.
4. Aplique todas as disciplinas pertinentes e compativeis. Use uma implementacao por disciplina quando houver copias da mesma skill em caminhos diferentes; prefira o pacote compartilhado em `~/.agents/skills`, publicado no Gate por `gate-sync`. Nao execute duas vezes o mesmo procedimento por causa de duplicatas.
5. Skills sem pertinencia sao avaliadas e descartadas para aquela etapa. Carregue os corpos somente das pertinentes para preservar o contexto. Se uma skill necessaria estiver ausente, ilegivel ou depender de ferramenta indisponivel, informe a limitacao; nao alegue que foi usada.

## Padroes ativos

- `caveman`: comunicacao concisa em portugues, resposta primeiro, mantendo fatos, negacoes, codigo, caminhos e numeros exatos. Clareza e informacoes de seguranca e autorizacao prevalecem. Nao altere automaticamente idioma, modelo ou provedor com `megacave`, `ultracave` ou ferramentas de roteamento.
- `ponytail` em nivel `full`: em desenvolvimento, correcao, refatoracao, revisao e escolha de dependencias, encontre a menor solucao completa, reaproveite o existente e preserve seguranca, acessibilidade e validacoes. Consulte audit/debt/gain/review quando a etapa pedir essas analises.
- Matt Pocock: selecione investigacao, diagnostico, modelagem, design, especificacao, TDD, implementacao e revisao conforme a etapa. Nao inicie entrevistas ou crie documentos se o contexto ja resolver a necessidade. Respeite as preferencias do projeto sobre GitHub e armazenamento.
- Pulso: `pulso-workflow` governa o desenvolvimento direto: Gate para operacoes e Codex para programacao. Nao usar Orca, OpenCode/OpenCoach, suas CLIs, sessoes ou workers. Instrucoes historicas para esses executores foram revogadas pelo usuario.
- Demais skills: a mesma avaliacao e obrigatoria para operacao do Gate, navegador, desktop, pesquisa, documentos, jogos e qualquer outro dominio instalado.

## Autonomia e limites

Continue autonomamente dentro do pedido e das permissoes existentes. Instalacao de uma skill nao autoriza seu instalador, hooks, proxies, assinaturas, contas, telemetria ou mudancas de provedor. Execute essas acoes somente quando fizerem parte do escopo autorizado.

Skills nao concedem permissao para publicar, fazer merge, alterar producao, migrar dados reais, enviar mensagens ou realizar acoes destrutivas. Na Pulso, apresente a previa e aguarde autorizacao humana explicita antes de producao. Preserve segredos. Prefira verificacoes locais curtas e pertinentes; nao execute GitHub Actions para testar este fluxo.

Antes de concluir, confira quais skills foram efetivamente lidas e aplicadas e quais evidencias sustentam o resultado. Informe bloqueios e verificacoes ausentes sem afirmar funcionamento universal ou autonomia independente do assistente conectado.
