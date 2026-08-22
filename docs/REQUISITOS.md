# Requisitos iniciais — Modelo Chat Bot

## 1. Contexto

Existem clientes interessados em chatbots principalmente para atendimento comercial via WhatsApp. O produto deve servir como uma base reutilizável e posteriormente ser personalizado para cada empresa, catálogo, serviço, tom de voz e processo de venda.

## 2. Atendimento humanizado

O chatbot deve:

- responder rapidamente às mensagens recebidas;
- evitar respostas robóticas ou excessivamente engessadas;
- manter contexto da conversa;
- entender perguntas em linguagem natural;
- sanar dúvidas com base nas informações oficiais do negócio;
- fazer perguntas de continuidade quando necessário;
- adaptar a conversa ao interesse demonstrado pelo cliente;
- evitar repetir informações já fornecidas;
- saber quando parar de insistir em uma venda;
- saber quando transferir a conversa para atendimento humano.

## 3. Função comercial

Além de atendimento, o chatbot deve atuar como assistente comercial.

Ele deve ser capaz de:

- identificar a necessidade do cliente;
- recomendar o produto ou serviço mais adequado;
- explicar benefícios e diferenciais;
- tratar objeções comuns;
- oferecer uma próxima ação concreta, como orçamento, compra, agendamento ou contato humano;
- reconhecer sinais de intenção de compra;
- não inventar preços, disponibilidade, condições ou informações que não estejam na base do negócio.

## 4. Qualificação automática de leads

Cada conversa deve receber uma classificação dinâmica.

### Lead quente

Cliente com sinais claros de intenção comercial, por exemplo:

- quer comprar ou contratar;
- solicita orçamento com intenção de avançar;
- pergunta sobre pagamento, entrega, agenda ou fechamento;
- escolhe produto/serviço;
- aceita proposta;
- pede contato de vendedor;
- demonstra urgência ou prazo de compra.

### Lead morno

Cliente interessado, porém ainda em consideração, por exemplo:

- faz perguntas detalhadas sobre produto/serviço;
- compara opções;
- pergunta preço sem demonstrar intenção clara de avançar;
- demonstra interesse, mas ainda não toma uma ação comercial;
- pede mais informações antes de decidir.

### Lead frio

Cliente sem sinais relevantes de avanço comercial, por exemplo:

- apenas tira uma dúvida simples;
- conversa sem demonstrar interesse no produto/serviço;
- encerra a conversa sem próximo passo;
- não apresenta qualquer intenção de compra identificável.

## 5. Classificação dinâmica

A classificação não deve ser feita somente uma vez. Ela deve poder mudar conforme a conversa evolui.

Exemplo:

`Frio -> Morno -> Quente`

ou, quando houver perda de intenção:

`Quente -> Morno`

O sistema deve registrar os sinais que justificaram a classificação para permitir auditoria e ajustes futuros.

## 6. Visibilidade para o proprietário

O proprietário do negócio precisa conseguir:

- identificar rapidamente leads quentes;
- visualizar a classificação atual do contato;
- saber por que o lead foi classificado daquela forma;
- assumir manualmente uma conversa quando necessário;
- priorizar o atendimento humano nos contatos com maior potencial de venda.

A forma exata de exibir essa classificação dentro do ecossistema do WhatsApp ainda depende da arquitetura escolhida e está registrada em `DECISOES-PENDENTES.md`.

## 7. Personalização por cliente

A base do chatbot deve permitir configurar por empresa:

- nome e identidade do negócio;
- tom de voz;
- produtos e serviços;
- preços e condições comerciais;
- perguntas frequentes;
- políticas do negócio;
- horários de atendimento;
- regras de entrega ou atendimento;
- objeções comuns;
- critérios adicionais de qualificação de leads;
- situações que exigem transferência para humano.

## 8. Princípios do produto

- Atendimento rápido.
- Linguagem natural.
- Informação confiável.
- Foco em resolver a necessidade do cliente.
- Conversão sem pressão excessiva.
- Contexto persistente.
- Qualificação explicável.
- Handoff simples para humano.
- Base reutilizável para vários clientes.
