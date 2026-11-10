# Kanban: interação imediata e visual limpo

Aceite do proprietário em 03/11/2026, após a publicação: “o kanban ficou ótimo”. Funcionalidade validada para avançar à próxima frente; coexistência permanece em standby.

Revisão solicitada pelo proprietário em 03/11/2026, dentro da Issue #283 e PR #284.

## Comportamento

O CRM mostra título, seletor de funil, configurações recolhidas e Kanban. Foram removidos a navegação Contatos, filtros, busca duplicada, métricas no topo e aviso persistente de sucesso. Cadastro e edição de contatos e leads ficam em Clientes, sem alterar o histórico comercial dos clientes convertidos.

Arrastar move o cartão imediatamente. Somente esse cartão aguarda confirmação; outros continuam disponíveis. A resposta do PUT fornece posição e revisão canônicas, dispensando o GET completo após cada movimento. Falhas restauram o cartão e reconciliam sua posição sem repetir a gravação. Leituras anteriores são descartadas por cancelamento e geração de mutação. Contagens usam atualizações funcionais e deltas independentes; exemplos continuam fora das métricas reais.

O cartão flutuante acompanha o ponteiro, indica o destino e anima o encaixe e o deslocamento. Mouse, toque e teclado permanecem disponíveis. Escape, cancelamento, perda da captura ou foco e desmontagem removem o indicador. A preferência por movimento reduzido é respeitada.

Referência visual observada no Brave: [demonstração oficial de CRM da BotConversa](https://botconversa.com.br/). Implementação própria, sem copiar código ou recursos da referência e sem nova dependência.

## Verificação

- Teste inicialmente vermelho: cartão não aparecia no destino enquanto o PUT estava retido. Após a mudança aparece antes da resposta, com zero GET adicional; recarregar confirma persistência.
- Dois movimentos simultâneos, um com falha: apenas o cartão rejeitado retorna.
- Cancelamento por Escape: nenhum PUT; falha 409 visível e posição restaurada.
- Resposta perdida depois de persistir: reconciliação encontra o cartão na segunda página, sem repetir o PUT. Ausência no funil agenda uma atualização após terminar as demais gravações.
- Mouse, toque, teclado, temas claro/escuro e larguras de celular.
- Classificação a partir de decisão comercial aceita, prioridade manual e retomada da IA, sem inferência ou envio adicional.
- Contatos continuam editáveis em Clientes; resultado financeiro preservado ao mudar etapa e responsável.
- Teste puro de contagens concorrentes e reversão parcial.

Regressão completa local no Brave: 79 cenários concluídos, sendo 78 diretos e o cenário preexistente de rolagem de conversa aprovado após retry. Os oito cenários de CRM passaram sem retries. O teste de persistência também cobre selecionar novamente o funil ativo: isso preserva o quadro em vez de esvaziá-lo. Carregamento de outra página aguarda a confirmação das movimentações, preservando as contagens otimistas.

Evidências sintéticas: `evidence/kanban-interaction/`. Sem dados reais de clientes. A revisão independente recebeu o código de mutação e o diff de persistência; suas recomendações de cancelamento, proteção de leituras e reconciliação paginada foram incorporadas. Contagens já usam atualizações funcionais. A hipótese de duas revisões simultâneas no banco foi descartada após conferir o bloqueio transacional por empresa e os `FOR UPDATE` existentes, inclusive antes da primeira inserção de estado.

Após aprovação explícita da prévia pelo proprietário, esta revisão foi publicada em `20261103-crm-kanban-interaction-283`, aplicação `932d0e3`. [Registro operacional e verificações](../audits/2026-11-03-crm-kanban-interaction-production.md). A release anterior permanece disponível para recuperação; nenhum merge.
