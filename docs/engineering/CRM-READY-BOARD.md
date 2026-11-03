# CRM pronto para usar — candidata de 30/10/2026

Atualização de 03/11/2026: esta candidata foi publicada mediante autorização do proprietário. A release ativa é `20261103-crm-ready-board-283`, com cinco exemplos disponíveis na empresa Pulso - Homolog. [Publicação e verificação](../audits/2026-11-03-crm-ready-board-production.md). As evidências abaixo preservam a preparação de 30/10.

Pedido do proprietário após testar a release `20261029-crm-layout-c-283`: oferecer colunas prontas, arrastar cartões, categorização automática e exemplos de teste. Em 30/10, solicitou conferir tudo e avisar quando estiver pronto para publicar. Esta candidata não foi publicada; produção permanece no artefato `3884202`.

## Comportamento

Ao abrir o CRM como proprietário, quando não existe nenhum funil, a API inicializa uma única configuração padrão, de forma transacional e idempotente. Preserva etiquetas, campos, atribuições e correções manuais existentes. Funis já configurados não são substituídos. Etapas: Novo contato, Qualificação, Proposta, Negociação e Atendimento humano. Somente a automação de etapas fica ativa nessa inicialização; as demais permissões de automação permanecem como estavam.

As decisões comerciais já aceitas alimentam a movimentação. Ações estruturadas de orçamento/handoff têm prioridade; variantes usuais em português/inglês são reconhecidas. O funil padrão não depende de o modelo retornar exatamente uma string em inglês. Essa organização não chama o modelo novamente, não confirma pagamento e não altera WON/LOST. Correções manuais prevalecem; a ação “Retomar classificação da IA” reaplica a classificação comercial atual e libera os próximos eventos.

Arraste usa ponteiro, inclusive toque pela alça. No teclado: Espaço para selecionar, setas para destino, Enter para confirmar e Escape para cancelar. O seletor de etapa continua disponível. Entrada sem funil também é um destino acessível para cartões reais; etapas arquivadas não aceitam arraste. Todas as alterações passam por autorização e revisão otimista no backend.

O quadro consulta mudanças a cada 60 segundos enquanto visível, ao recuperar o foco e imediatamente após uma edição. Não há consulta de IA nesse refresh. Requisições substituídas são canceladas; a atualização periódica não inicia outra consulta enquanto a anterior está em andamento ou enquanto existe arraste.

“Criar cartões de teste” cria cinco exemplos no funil selecionado, com persistência e revisão. Eles ficam exclusivamente em `crm_demo_cards`, sem telefone, contato, conversa, job ou envio. São rotulados como Demonstração e não entram nas métricas nem nos contadores comerciais. O proprietário pode removê-los mesmo quando filtros os ocultam. Uma nova criação não duplica exemplos nem os transfere silenciosamente de outro funil.

## Evidências

- Suíte geral: 363 testes aprovados em banco novo, 51 arquivos.
- Evals: 10 Core + 27 Client aprovados.
- Quatro testes do CRM no Brave, sem retries: persistência, filtros, temas/mobile, arraste por mouse/toque/teclado e categorização automática no painel.
- Worker real com adaptadores de fronteira controlados: uma inferência e uma resposta, com atualização de etiqueta, campo e etapa na primeira rodada; nenhuma inferência adicional para CRM.
- Ensaio separado com provedor real: Eve / `deepseek/deepseek-v4.1-flash`, uma chamada, solicitação completa classificada QUENTE, ação REQUEST_QUOTE e coluna Proposta. Sem mensagens externas ou escrita no banco. [Resultado sanitizado](evidence/crm-ready-board/live-decision.json).
- Lint, typechecks e formatação aprovados. A migração expansiva 0032 foi exercitada nos bancos descartáveis dos testes; não foi aplicada em produção.

O ensaio real prova o cenário sintético documentado, não todos os possíveis diálogos. Os testes de painel usam banco/API reais e decisões controladas para não gastar créditos em repetições.

Houve falhas de preparação corrigidas: importação de teste fora da interface pública do pacote, banco local parado/resíduos de testes anteriores, POST vazio com content-type JSON, fixture sem integração de WhatsApp e destino vazio de teclado. O ensaio remoto inicialmente falhou na resolução de `zod`, antes de qualquer inferência; após corrigir o ambiente isolado houve uma única chamada ao modelo. Nenhuma dessas correções mudou produção.

![Quadro com exemplos no tema escuro](evidence/crm-ready-board/crm-ready-dark.png)

## Publicação pendente

Após autorização, preparar release do commit aprovado, backup/restauração, migração 0032 e API/painel no mesmo artefato. Manter modelos, Meu Assistente e coexistência como estão. Conferir perfis/catálogos antes/depois e a nova inicialização com proprietário. Reverter código/painel preservando as tabelas aditivas se necessário. Não reutilizar os identificadores fixos da publicação anterior sem preparar a nova release.
