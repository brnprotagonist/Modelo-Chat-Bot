# Pulso: proposta visual baseada no BotConversa

Data: 30/10/2026. Status: proposta visual para validação do proprietário.

## Pedido e limites

Pesquisar a interface do BotConversa e apresentar imagens de um painel limpo, organizado e fácil de entender para a Pulso. Esta entrega não implementa funcionalidades nem muda produção. As imagens são conceitos com dados fictícios, não capturas de um produto funcional. A referência é a interface pública documentada; não houve acesso autenticado ao painel privado. Não é possível afirmar equivalência integral com todas as versões do BotConversa.

## Evidência pública

Foram pesquisados o site institucional, o tour oficial, a visão geral dos módulos, o Inbox, atendimento, construtor de fluxos, Kanban e desempenho. A captura oficial do painel foi inspecionada visualmente: sidebar branca, item ativo azul claro, fundo cinza muito claro, cartões brancos com bordas discretas, gerenciamento de chats em diagrama e desempenho abaixo. Há diferenças entre versões e tipos de conexão; priorizou-se a documentação da API Oficial, compatível com o canal da Pulso.

| Área | Estrutura observada | Aplicação proposta na Pulso |
| --- | --- | --- |
| Navegação | Menu lateral persistente; workspace no rodapé; ajuda e perfil no topo | Mesma hierarquia espacial com nomes do domínio Pulso |
| Painel | Saudação, gerenciamento de chats, desempenho pessoal/equipe e dados por período | Indicadores diretos, caminhos das conversas e pendências acionáveis |
| Inbox | Responsáveis, lista, conversa e perfil; colunas ajustáveis | Atendimento em quatro áreas, com controle humano/IA explícito |
| Contatos | Busca, etiquetas, campos e cartão do contato | Base de contatos ligada a oportunidades, sem confundir entidades |
| Kanban | Colunas e cartões para visualizar avanço comercial | Oportunidades com etapa e temperatura frio/morno/quente |
| Fluxos | Canvas conectado, blocos, configuração lateral e prévia | Referência de organização; não adicionar construtor visual ao escopo atual |
| Desempenho | Visão de equipe/pessoal e tempos de atendimento | Métricas com período, definições e ações coerentes |
| Campanhas/transmissões | Origem rastreável versus envio proativo | Pesquisadas, mas não habilitadas no desenho do MVP atual |

## Proposta para validar

1. Visão geral: quatro indicadores, gerenciamento de conversas, fila de pendências, desempenho e novos contatos.
2. Conversas: filtros de responsável, busca por nome/telefone, lista com não lidas, histórico, composer e perfil com oportunidade e pendências.

Identidade: fundo claro, texto escuro, azul suave para seleção e verde para ação principal. Ícones acompanhados de rótulos, alinhamento consistente e status expresso também por texto. Evitar menus de funcionalidades ainda inexistentes e excesso de gráficos decorativos.

O pedido de base integral no BotConversa é tratado como referência de organização e interação. A identidade Pulso e os contratos comerciais existentes prevalecem. As adaptações de conteúdo são propostas, não fatos sobre o concorrente.

## Contratos da Pulso preservados

- IA silenciosa durante controle humano; não copiar a pausa automática de 60 minutos do BotConversa. A regra local é a descrita em CONTEXT.md.
- Orçamento depende de valor e condições autorizados; comprovante não confirma pagamento.
- Concluir atendimento não marca oportunidade como ganha ou perdida.
- Nenhum score numérico para temperatura e nenhum preço inventado.
- Sem reativação outbound no MVP e sem liberar publicação de Playbook ao tenant por analogia com outro produto.
- Isolamento entre empresas e permissões seguem obrigatórios na implementação futura.

## Critérios para implementação posterior

Validar hierarquia, nomes, densidade, cores e prioridade das pendências antes de codificar. Definir telas adicionais separadamente. Toda ação desenhada precisa de contrato de API e permissões; os botões nas imagens não demonstram integração. Prever loading, vazio, falha, desconexão, janela expirada e falta de permissão. Em telas pequenas, reduzir/ocultar colunas auxiliares mantendo histórico e resposta utilizáveis. Validar teclado, foco e contraste na implementação.

Nos dados ilustrativos da visão geral: 128 conversas = 86 resolvidas pela IA + 34 com equipe + 8 aguardando; 8 pendências = 4 orçamentos + 2 verificações de pagamento + 2 pedidos de atendimento. Indicadores de estoque e fluxo deverão receber definições explícitas no produto real.

## Fontes

- https://botconversa.com.br/
- https://ajuda.botconversa.com.br/curso/primeiros-passos-botconversa/visao-geral-botconversa
- https://ajuda.botconversa.com.br/aula/tour-pelo-painel-de-controle
- https://ajuda.botconversa.com.br/aula/como-funciona-o-inbox
- https://ajuda.botconversa.com.br/aula/respondendo-conversas
- https://ajuda.botconversa.com.br/aula/criando-meu-primeiro-fluxo
- https://ajuda.botconversa.com.br/aula/usando-o-kanban-para-organizar-leads
- https://ajuda.botconversa.com.br/aula/medindo-performance-da-equipe
- Captura oficial inspecionada: https://lfdfrrdzcfagillurinx.supabase.co/storage/v1/object/public/article-images/01-primeiros-passos/tour-pelo-painel-de-controle/visao-geral.png
- Corroboração visual secundária: https://www.glitter.io/guides/como-fazer-disparos-na-plataforma-botconversa-tutorial-passo-a-passo

## Artefatos

- `pulso-visao-geral.png`: visão geral da operação.
- `pulso-conversas.png`: atendimento em quatro áreas.

Inspeção visual: títulos, navegação, distribuição das áreas e ações principais estão legíveis. Limitações dos conceitos: a curva de novos contatos é ilustrativa e não deve ser usada como série conciliada com o total 42; a tabela mostra apenas dois atendentes e não representa toda a equipe; larguras do diagrama são esquemáticas. A implementação deverá usar dados reais coerentes e métricas com denominadores e períodos explícitos. As duas imagens apresentam pequenas variações de espaçamento e cor de badges que deverão ser unificadas no sistema de componentes após validação.

Imagens geradas com a ferramenta integrada image_gen, modo ui-mockup. O briefing exigiu português, dados fictícios, identidade Pulso e estrutura espacial baseada nas referências oficiais. Os prompts detalham os rótulos, estados, conteúdo e distribuição das duas telas; o resumo reproduzível é a proposta e os contratos acima. Arquivos PNG acompanham este documento após geração e inspeção.
