# Requisitos iniciais — Modelo Chat Bot

## 1. Contexto

Existem clientes interessados em atendimento comercial via WhatsApp. A função principal do produto é substituir a maior parte do trabalho de um vendedor no primeiro atendimento: responder imediatamente, entender a necessidade, esclarecer dúvidas, recomendar, contornar objeções, tentar avançar a venda e qualificar o contato. O produto deve existir como um motor reutilizável e ser especializado para cada empresa a partir de um modelo estruturado de configuração e conhecimento.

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

O bot deve atuar prioritariamente como vendedor virtual. Atendimento e esclarecimento de dúvidas existem para permitir que a conversa comercial avance com naturalidade.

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

No MVP, a qualificação **não utiliza score numérico de 0 a 100**. A representação padrão é:

- temperatura atual;
- sinais observados;
- motivo da classificação;
- próxima ação comercial recomendada.

A temperatura representa a intenção atual e pode subir ou cair conforme a conversa. Consultar outro decisor mantendo interesse tende a permanecer morno; ausência real de condição para avançar ou confirmação de que irá parar/pensar sem próximo passo pode levar a frio; orçamento com dados completos e intenção de fechamento tende a quente.

## 6. Visibilidade para o proprietário

O proprietário do negócio precisa conseguir:

- identificar rapidamente leads quentes;
- visualizar a classificação atual do contato;
- saber por que o lead foi classificado daquela forma;
- assumir manualmente uma conversa quando necessário;
- priorizar o atendimento humano nos contatos com maior potencial de venda.

A classificação é exibida no Painel ADM conforme `docs/product/ADMIN-PANEL.md`, sempre com temperatura atual, motivo/sinais e próxima ação. A experiência de interface não substitui a autorização do backend.



## 7. Memória comercial e oportunidades

O produto deve manter memória comercial útil entre conversas sem tratar toda mensagem como dado permanente.

Requisitos:

- não repetir perguntas quando a informação válida já existe;
- diferenciar fatos declarados de inferências da IA;
- manter histórico de orçamentos sem tratá-los automaticamente como preços atuais;
- separar **Contato** de **Oportunidade**, permitindo múltiplas oportunidades para a mesma pessoa;
- manter resumo comercial vivo da oportunidade atual;
- isolar memória por empresa/tenant;
- aplicar minimização de dados e regras de retenção ainda a serem fechadas.

## 8. Reativação de leads — FORA DO MVP

O primeiro MVP **não inicia contato comercial com leads antigos**. Não haverá follow-up automático, campanha manual, seleção de audiência, prévia de disparo nem módulo de reativação dentro do Painel ADM.

Se o responsável pelo Modelo Chat Bot quiser recontatar leads durante esta fase, isso acontece fora do produto. O sistema continua preservando a memória comercial permitida e consegue retomar o contexto quando o próprio cliente voltar a conversar.

Um módulo de reativação poderá ser projetado depois que o bot principal estiver funcionando e houver evidência de que o benefício justifica custo de mensagens, regras da Meta e complexidade operacional.


## 9. Orçamento com aprovação humana

O motor deve oferecer como função padrão um fluxo de orçamento em que a IA continua responsável pela venda, mas uma decisão humana de preço pode ser solicitada quando o serviço não possuir valor fixo aprovado.

Por serviço, o Playbook deve indicar se o preço é:

- **fixo aprovado:** a IA pode informar diretamente quando as condições forem satisfeitas;
- **orçamento humano:** a IA coleta o contexto mínimo, cria uma Solicitação de Orçamento e aguarda aprovação do ADM.

Quando o orçamento humano for necessário, o proprietário pode:

1. informar apenas valor/condições e devolver imediatamente a condução da venda para a IA; ou
2. assumir a conversa, deixando a IA silenciosa até uma devolução explícita ao bot.

O caminho padrão deve ser **ADM informa o valor -> IA continua a venda**, reduzindo a carga operacional do proprietário.

O motor deve impedir respostas simultâneas de humano e IA, correlacionar cada aprovação ao orçamento correto, registrar histórico e exigir nova aprovação quando houver mudança relevante de escopo.

Ver `docs/product/QUOTE-APPROVAL.md`.

## 10. Modelo de especialização por empresa

O produto não terá um código ou bot independente para cada cliente. Existirá um único motor do Modelo Chat Bot, especializado por empresa por meio de um **Playbook Comercial**.

O Playbook deverá concentrar, no mínimo, as informações aprovadas sobre:

- identidade e posicionamento da empresa;
- produtos e serviços;
- preços e condições;
- diferenciais;
- público e necessidades comuns;
- perguntas frequentes;
- objeções e respostas aprovadas;
- políticas;
- entrega, agenda ou operação;
- tom de voz;
- limites do que o bot pode prometer;
- objetivo comercial e próxima ação esperada;
- situações de handoff para humano.

A estrutura final do Playbook ainda será definida na revisão funcional.

## 11. Personalização por cliente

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

## 12. Princípios do produto

- Atendimento rápido.
- Linguagem natural.
- Informação confiável.
- Foco em resolver a necessidade do cliente.
- Conversão sem pressão excessiva.
- Contexto persistente.
- Qualificação explicável.
- Handoff simples para humano.
- Base reutilizável para vários clientes.


## 13. Base de conhecimento e multimodalidade

O MVP deve tratar texto, áudio, imagem e documentos como entradas nativas do atendimento comercial.

Requisitos:

- registrar fontes de conhecimento com tenant, origem, versão, status e validade;
- usar somente fontes aprovadas e vigentes para fatos específicos da empresa;
- detectar lacuna e conflito de conhecimento em vez de inventar resposta;
- não usar web search livre para descobrir preço, política, prazo, garantia ou escopo da empresa;
- transcrever voice notes e continuar a conversa normalmente;
- separar fatos visíveis, inferências e incerteza em análise de imagem;
- tratar documentos do cliente como entrada não confiável;
- exigir aprovação para documento/mídia da empresa entrar na base de conhecimento;
- permitir envio de assets aprovados com validação por tenant;
- usar botões/listas apenas quando reduzirem fricção;
- produzir decisão estruturada antes de executar ações;
- serializar rodadas de conversa e garantir idempotência;
- possuir fallbacks explícitos para falha de transcrição, visão, conhecimento, IA e WhatsApp;
- incluir conhecimento e multimodalidade nos Core Evals.

Resposta em áudio por padrão, clonagem de voz, geração de imagens, vídeo como fluxo principal, fine-tuning e web search livre sobre fatos da empresa ficam fora do primeiro MVP.


## 14. Close Engine e cobrança Pix

Quando o Playbook autorizar Pix, o bot deve poder cobrar valor/sinal aprovado, enviar dados Pix aprovados e solicitar comprovante.

Requisitos:

- permitir ao proprietário cadastrar chaves Pix em Configurações e escolher uma única chave padrão ativa;
- somente OWNER ou platform support autorizado pode alterar o destino financeiro;
- a IA recebe somente a chave padrão ativa e nunca inventa/substitui dados Pix;
- se o fluxo exigir dados Pix e não houver chave padrão ativa, encaminhar para humano em vez de inventar;
- comprovante recebido gera `PAYMENT_PENDING_VERIFICATION`;
- comprovante nunca confirma pagamento sozinho;
- criar Solicitação de Verificação de Pagamento ligada a oportunidade e orçamento;
- enviar ao ADM comprovante + cliente + pedido + valor esperado + resumo do orçamento;
- permitir ao ADM confirmar, marcar valor divergente, marcar não localizado ou assumir conversa;
- após confirmação, registrar `PAYMENT_CONFIRMED` e continuar a Close Policy;
- cartão, boleto e meios não automatizados geram `HANDOFF_PAYMENT`;
- não coletar dados de cartão no WhatsApp;
- garantir idempotência da verificação de comprovante;
- permitir futura confirmação automática por webhook confiável sem redesenhar o fluxo.


## 15. Pós-pagamento e atendimento humano

Quando o pagamento exigido for confirmado:

- marcar a oportunidade como `WON`;
- marcar a relação do contato como `CUSTOMER` para aquela empresa;
- exibir preferencialmente `Cliente — <nome>` no painel;
- notificar o ADM com resumo da venda;
- mudar a conversa para `HUMAN_ACTIVE`;
- silenciar a IA para aquela oportunidade fechada;
- deixar retirada, entrega, fotos, vídeos e dúvidas pós-venda sob responsabilidade humana;
- não retornar automaticamente a conversa para a IA após o pagamento;
- permitir que uma nova necessidade futura do mesmo contato crie nova oportunidade e volte ao fluxo comercial normal.


## 16. Privacidade e retenção

O MVP deve:

- minimizar coleta e persistência de dados;
- não promover dados sensíveis para memória comercial por padrão;
- oferecer aviso de privacidade simples e política completa versionada;
- reter mídia bruta por 30 dias após encerramento da oportunidade;
- reter mensagens/transcrições por 90 dias após encerramento;
- reter memória comercial estruturada por 12 meses desde a última atividade;
- reter logs técnicos comuns por 30 dias;
- reter auditoria comercial crítica por 12 meses, salvo obrigação superior;
- tratar registros de incidente conforme prazo regulatório aplicável;
- permitir `PRIVACY_REQUEST` para acesso, correção e exclusão;
- executar correção/exclusão somente após decisão autorizada;
- preservar isolamento por tenant durante localização e exclusão de dados;
- auditar ações críticas e pedidos de privacidade.

## 17. Métricas do piloto

O MVP deve registrar eventos suficientes para calcular:

- `QUOTE_TO_WON_RATE` como métrica principal;
- `CONVERSATION_TO_QUOTE_RATE`;
- `MEDIAN_TIME_TO_QUOTE_READY`;
- `HUMAN_TOUCHES_BEFORE_WON`;
- `LOST_REASON_DISTRIBUTION`;
- `KNOWLEDGE_GAP_RATE`;
- `UNEXPECTED_HANDOFF_RATE`;
- `REPEATED_QUESTION_RATE`;
- falhas de entendimento de mídia;
- custo por oportunidade e `COST_PER_WON` quando os custos estiverem disponíveis.

Falhas críticas devem ser registradas separadamente, com alvo zero, e nunca diluídas em score médio. O piloto não exige uma meta percentual de aumento de vendas antes de existir baseline real.

## 18. Controle de acesso e equipe do piloto

O primeiro piloto inicia com **somente o proprietário** como usuário administrativo. Ele é o único usuário inicial autorizado a receber e decidir orçamentos até adicionar integrantes à equipe.

O proprietário deve poder adicionar integrantes e conceder permissões granulares. Estão aprovadas, no mínimo:

- `ASSUMIR_CHAT`;
- `APROVAR_PAGAMENTOS`;
- `VISUALIZAR_ORCAMENTOS`;
- `APROVAR_REJEITAR_ORCAMENTOS`;
- `GERENCIAR_EQUIPE`.

O proprietário pode delegar `GERENCIAR_EQUIPE` a outro integrante para administrar os demais membros, sem transferir a propriedade da conta.

Concessões e revogações de permissão têm efeito imediato, e o backend deve verificar a permissão vigente no momento de cada ação sensível.

Ver `docs/product/ACCESS-CONTROL.md`.

## 19. Painel ADM do MVP

O painel deve seguir `docs/product/ADMIN-PANEL.md` e reproduzir com fidelidade máxima a referência visual aprovada em 26/08/2026.

A sidebar do desktop deve manter, nesta ordem:

- `Hoje`;
- `Conversas`;
- `Oportunidades`;
- `Clientes`;
- `Métricas`;
- `Configurações`.

A tela `Hoje` deve concentrar as ações principais do piloto: pendências, números rápidos, lista de conversas, chat, contexto comercial, orçamento, verificação de pagamento e resumo do funil. A gestão de equipe fica em `Configurações`, preservando a composição da referência.

A UI nunca substitui autorização do backend. Ações sensíveis continuam condicionadas às permissões definidas no item 18 e em `docs/product/ACCESS-CONTROL.md`.

O painel deve funcionar em desktop e mobile com paridade funcional. Deve oferecer tema `Claro`, `Escuro` e `Automático do sistema`. O tema não altera estrutura, permissões nem ações disponíveis.

A tela `Métricas` deve apresentar o mesmo conjunto de indicadores nos dois formatos: clientes atendidos no mês, oportunidades `WON`, valor de pagamentos confirmados, orçamentos aguardando aprovação, taxa orçamento → venda, tempo até orçamento, pagamentos pendentes, handoffs humanos e principais motivos de perda.

## 20. Infraestrutura oficial do MVP

A implementação nova deve usar a arquitetura escolhida da PR #40:

- Railway para backend/webhook;
- Neon PostgreSQL multi-tenant;
- Neon Managed Better Auth para e-mail, senha, recuperação e sessão administrativa;
- Cloudflare Pages para frontend do painel;
- Cloudflare DNS/TLS;
- object storage privado compatível com S3 para mídia bruta; Backblaze B2 é o padrão do ambiente controlado.

Não iniciar novos componentes baseados em Supabase/VPS. Documentos antigos que citam essa arquitetura são históricos quando conflitarem com `docs/SAAS-BOOTSTRAP.md`.

## 21. Notificações operacionais críticas

Toda pendência que **bloqueia o avanço do cliente por exigir ação humana** deve gerar notificação imediata para o proprietário e/ou integrantes que possuam a permissão necessária para resolver aquela ação.

Isso inclui, no mínimo:

- orçamento aguardando valor/decisão humana;
- desconto, parcelamento, juros ou condição especial aguardando aprovação;
- pagamento/comprovante aguardando verificação;
- cliente pedindo atendimento humano;
- garantia, reclamação ou conflito que exija humano;
- dúvida técnica/knowledge gap que impeça a IA de avançar com segurança;
- falha crítica de envio/IA que deixe o cliente sem continuidade.

Não notificar todos por qualquer mensagem recebida. O alerta forte existe para **pendência acionável**. O backend direciona a notificação somente a usuários autorizados para a ação, além do proprietário quando aplicável.

A pendência continua visível até ser assumida/resolvida. Apenas abrir ou marcar a notificação como lida não encerra a necessidade de ação.

Cadência de lembretes aprovada: imediato, 3 minutos, 10 minutos e depois a cada 30 minutos enquanto a pendência continuar aberta. O sistema interrompe os lembretes assim que alguém assumir ou resolver a pendência e deduplica o mesmo evento para não criar múltiplas pendências idênticas.

## 22. Encerramento `LOST`

A IA pode sugerir `LOST`, mas não pode confirmar o encerramento sozinha. A decisão final pertence ao proprietário ou usuário autorizado para a decisão comercial.

O painel exige motivo obrigatório entre: preço, timing/adiou, concorrente, confiança, sem orçamento/condição financeira, sem fit, sem resposta ou outro. `Outro` exige nota curta.

`LOST` exige evidência real de que a oportunidade não avançará. `Vou pensar`, silêncio curto, pedido de desconto, pagamento não localizado ou orçamento vencido não são suficientes por si só. O histórico permanece disponível caso o contato retorne.
