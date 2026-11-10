# Publicação compreensível e preço válido no WhatsApp

## Critérios do proprietário

Versão publicada disponível imediatamente para as próximas mensagens; estado da publicação visível; revisão curta e organizada, preservando autorização e integridade comercial. Sem novas chamadas de IA para refazer respostas válidas.

## Causa demonstrada em 28/10/2026

A versão 2 foi ativada às 20h19min31s UTC, antes do atendimento às 20h20. O worker rejeitou a resposta por preço não aprovado e usou o fallback de encaminhamento. Uma reprodução isolada de uma chamada, com snapshot e Playbook publicados, informou corretamente R$ 550, mas escreveu “treinamento completo na empresa, de 3 dias”. O validador exigia a grafia literal “Treinamento completo na empresa (3 dias)” e ainda separava a cláusula pelas vírgulas. Isso descartou um preço aprovado. A publicação não estava aguardando propagação.

## Correção e fronteiras

- Comparação do nome completo tolera vírgulas, parênteses e o conectivo “de”, mantendo palavras e números do serviço. Outro serviço, preço errado, duração trocada, abreviação genérica, desconto e base incompatível continuam rejeitados. A associação ao último serviço nomeado impede reutilizar preço de outro item após vírgula.
- O painel mostra versão ativa e alterações pendentes separadamente. O andamento vem das requisições reais, sem porcentagem fictícia. Só confirma a versão após POST e GET concordarem.
- Falha de conexão deixa confirmação pendente e bloqueia outra publicação até consultar o servidor. Consulta preserva o editor e não faz POST.
- Uma revisão, catálogo visível, regras e histórico recolhidos. Confirmação explícita OWNER, conflitos e rollback preservados. Publicação não envia WhatsApp nem substitui mensagens anteriores; controle humano continua protegido.

## Evidências locais

Teste de regressão reproduziu o bloqueio antes da correção. 53 testes focados passaram, incluindo limites comerciais, contexto, estilo e publicação transacional. Quinze E2E no Brave passaram sem retries, incluindo atraso de publicação, perda da confirmação, consulta sem republicação, histórico e mobile. Tipos API/web, lint e preflight aprovados. Revisão estática independente orientou tratamento da confirmação incerta; acesso externo do subagente continua bloqueado por 429.

O primeiro CI encontrou dois campos de mensagem parcialmente fora da tela móvel após a inclusão do status. A altura do chat foi ajustada sem reduzir a asserção: 29 E2E focados passaram no Brave, sem retries, incluindo os dois cenários antes reprovados. A revisão independente também identificou uma associação ambígua após vírgula; o trecho entre nome completo e preço agora aceita somente o predicado financeiro, nunca outro serviço abreviado ou não cadastrado. Regressões cobrem ambos.

CI final aprovada: 344 testes, 37 evals e 71 E2E (um retry no teste preexistente de rolagem). Candidata ativada às 19h03 de Brasília, com serviços saudáveis. [Registro operacional](../audits/2026-10-28-assistant-publication-production.md).
