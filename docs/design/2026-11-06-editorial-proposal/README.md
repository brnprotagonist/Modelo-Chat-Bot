# Proposta editorial e de interface — Pulso

Data: 06/11/2026. Status: proposta; sem implementação ou deploy.

## Referência

O [Inbox oficial do BotConversa](https://ajuda.botconversa.com.br/curso/atendimento-no-inbox/como-funciona-o-inbox) documenta quatro colunas: atribuição, conversas, atendimento e ficha do contato, com áreas ocultáveis e redimensionáveis. A [visão geral](https://ajuda.botconversa.com.br/curso/primeiros-passos-botconversa/visao-geral-botconversa) documenta navegação, contatos, etiquetas e Kanban.

Essa organização orienta a proposta. Não foi inspecionada uma conta autenticada; equivalência visual exata da versão atual não foi verificada. Manter tema branco, logo e identidade Pulso.

## Navegação

| Atual | Proposta |
| --- | --- |
| Hoje | Pendências, aba de Atendimento |
| Conversas | Atendimento |
| Clientes | Contatos |
| CRM | CRM |
| Meu Assistente | Assistente |
| Métricas | Relatórios |

Configurações continua na engrenagem junto ao nome da empresa. Oportunidades não retorna ao menu.

## Telas

- Atendimento: filtros compactos, lista à esquerda, conversa no centro e ficha recolhível à direita. Mostrar primeiro identificação, etiquetas, etapa e próxima ação. Detalhes e resumos ficam recolhidos. No celular, abrir uma área por vez.
- Contatos: pesquisa, filtros, tabela e ficha lateral. Eliminar títulos repetidos como “Clientes”, “Contatos” e “Ficha do contato”.
- CRM: busca, filtros e colunas; cartões com identificação e informação operacional. Instruções e personalização ficam em ajuda contextual e menu da área.
- Assistente: Configurar, Testar e Publicar. Distinguir rascunho salvo da versão publicada no WhatsApp. Remover explicações repetidas e chamadas promocionais.
- Relatórios: período e indicadores úteis; definições sob demanda.
- Configurações: WhatsApp, Equipe, Pagamentos e Privacidade, conforme permissões. Administração de empresas permanece separada da operação.

Filtros por equipe, estados de não lida ou concluída e novas atribuições dependem de suporte funcional real. Não serão simulados nem acrescentados implicitamente nesta revisão. Não alterar o tempo de pausa do assistente para imitar o BotConversa.

## Exemplos de revisão

| Atual | Proposta |
| --- | --- |
| Configure conversando. Veja o resultado ao lado. | Remover |
| Converse com a configuradora | Configurar assistente |
| Seu funil de vendas | CRM |
| Orientações da equipe | Instruções de atendimento |
| Pronto para revisão humana. | Aguardando revisão |
| Conversa salva. A prévia foi atualizada. | Conversa salva |
| Prazos padrão aprovados para o MVP. | Remover a frase; manter os prazos |
| Pedido de alteração do Playbook registrado. | Solicitação de alteração enviada |
| Falha de conexão. Sua mensagem foi preservada. | Sem conexão. Mensagem preservada. |

A redação final será validada no contexto de cada estado. Usar nomes curtos, botões com verbos e feedback objetivo. Remover elogios automáticos, saudações genéricas, termos internos e explicações permanentes de ações simples.

Preservar consequências de publicação, destinatários de pagamento, permissões, erros e confirmações financeiras. Convite criado não significa convite enviado. Ícones precisam de nome acessível; ações principais mantêm texto. Instruções de teclado continuam como ajuda acessível.

## Inventário

text-inventory.json registra extração estática do frontend: 1.126 ocorrências candidatas, 948 strings distintas e 1.133 expressões JSX dinâmicas. Isso não equivale a 1.126 frases visíveis revisadas: há fragmentos e falsos positivos.

Textos vindos da API, configuradora, dados da empresa e modelos exigem rastreamento separado. Não alterar mensagens dos clientes ou regras comerciais como efeito da revisão editorial. Nenhum dado de cliente foi coletado.

## Execução após aprovação

1. Classificar cada ocorrência: manter, reescrever, remover ou mover para ajuda; registrar origem, contexto e perfil.
2. Validar vocabulário e apresentar composição de Atendimento, Contatos e CRM em desktop e celular.
3. Implementar por tela, reutilizando componentes. Revisar mensagens do servidor na camada responsável; evitar substituições globais.
4. Preservar carregamento sob demanda e evitar chamadas para áreas fechadas. Comparar JavaScript inicial, requisições e tempo até interação; animações não atrasam ações.
5. Validar localização de contato, resposta, atendimento humano, orçamento, pagamento e publicação; conferir permissões, erros, acessibilidade e celular.
6. Registrar commits e PRs focados. Publicação pertence a uma etapa posterior autorizada.

Aceite: textos com finalidade clara, resultados verdadeiros, ausência de títulos duplicados, ações frequentes fáceis de encontrar, proteção financeira e isolamento preservados e carregamento sem regressão.

## Prévia navegável

Abra preview.html no navegador (duplo clique). Protótipo visual descartável, sem conexão com API ou dados reais. As mensagens ficam apenas na memória da página. Ações comerciais exibem aviso de demonstração.

Capturas: preview-desktop.png e preview-mobile.png. Verificação: navegação das áreas, pendências, envio local, aba de publicação, ausência de erro JavaScript e ausência de overflow horizontal em 390px.
