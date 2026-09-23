# Pesquisa: como deixar o Pulso mais humano no WhatsApp

> **Histórico recuperado em 22/09/2026:** este documento veio da branch `research/human-chatbot-conversation-2026-09-13` durante a auditoria #156. As fontes e conclusões preservam a pesquisa da época; runtime/modelo atuais estão em `docs/CURRENT-STATE.md`.


Data: 13/09/2026

Status: pesquisa e proposta de design. Nenhuma mudança de comportamento foi implementada por este documento.

## Objetivo

O teste real da Pulso mostrou que o Motor está funcional, mas a resposta ainda soa como texto de IA. O problema não é apenas "tom de voz". A conversa atual combina repetição do que o cliente acabou de dizer, frases de atendimento corporativo, pitch antecipado e uma pergunta de qualificação em quase toda rodada.

O objetivo desta pesquisa é definir uma forma mais humana de conversar sem fingir que a IA é uma pessoa, sem enfraquecer as regras comerciais e sem criar uma segunda arquitetura só para estilo.

## Exemplo real que motivou a pesquisa

Cliente, por áudio:

> Às vezes eu tô na rua ou então não consigo responder na mesma hora o cliente e ele acaba optando por outro por outro estabelecimento.

Resposta real da Pulso:

> Entendi — quando você está na rua ou não consegue responder na hora, alguns clientes acabam escolhendo outro estabelecimento. A Pulso pode atender pelo WhatsApp nesses momentos, entender o que a pessoa precisa e conduzir o próximo passo; quando for necessário, alguém da equipe assume a conversa. Isso acontece com frequência ao longo do dia ou mais em horários específicos?

A resposta é correta, mas apresenta quatro sinais fortes de automação:

1. abre com "Entendi" e repete quase toda a informação do cliente;
2. transforma a dor em um mini pitch imediatamente;
3. usa expressões corporativas como "conduzir o próximo passo";
4. fecha com mais uma pergunta mesmo sem haver necessidade urgente de perguntar.

Uma direção mais natural, mantendo o mesmo conteúdo e sem fingir ser humano, seria:

> Aí você acaba perdendo cliente só porque não conseguiu responder na hora. É justamente esse intervalo que a Pulso pode cobrir enquanto você está ocupado. Isso acontece mais durante o dia?

Outra alternativa, ainda mais curta:

> Aí complica mesmo. A Pulso pode segurar esse primeiro atendimento enquanto você está ocupado, sem deixar o cliente esperando. Isso acontece mais durante o dia?

Os exemplos são direção de estilo, não texto fixo para decorar.

## O que o código e os Playbooks fazem hoje

### Motor

`apps/api/src/sales/context.ts` já determina comportamentos corretos, entre eles responder primeiro, fazer no máximo uma pergunta principal e não inventar fatos comerciais. Essas regras são boas e devem permanecer.

O problema é que a parte de estilo está descrita em termos abstratos. O Motor pede para agir como um "vendedor consultivo especialista próximo" e `apps/api/src/sales/openai.ts` exige uma resposta "natural, curta e compatível com o tom do Playbook". Essas expressões não definem comportamento observável suficiente para impedir os vícios vistos no smoke real.

### Playbook da demo Pulso

O Playbook de demonstração usa "profissional, próximo, simples e seguro", mensagens curtas e emoji ocasional. Também manda entender o negócio e relacionar a dor às capacidades da Pulso.

Isso explica parte do comportamento atual: o modelo tem instruções fortes para descobrir e vender, mas instruções fracas para decidir quando apenas reagir, quando ficar curto, quando não perguntar e como evitar repetir o cliente.

### Playbook Robinson & Robinson

O Playbook do piloto já é muito mais concreto. Ele manda usar "a gente" naturalmente, responder primeiro, explicar depois, usar exemplos concretos, terminar com próximo passo claro, trabalhar uma ideia por mensagem e evitar linguagem de central de atendimento e formalidade artificial. Também fornece exemplos de frases compatíveis e incompatíveis.

Essa diferença é importante. O melhor ponto de partida já existe no próprio projeto: transformar as regras concretas do Playbook da tapeçaria em um contrato de conversa reutilizável, sem copiar o vocabulário específico da tapeçaria para todos os tenants.

## O que fontes de conversation design recomendam

### Google Conversation Design

O guia do Google recomenda manter o usuário, e não a persona, no centro da conversa; evitar monólogos; usar palavras simples; evitar jargão; variar respostas equivalentes quando apropriado; evitar formalidades desnecessárias; e usar linguagem familiar. O guia de acknowledgements também alerta que começar toda fala com o mesmo reconhecimento, como "Okay", fica rapidamente monótono e robótico.

Fontes:

- https://developers.google.com/assistant/conversation-design/language
- https://developers.google.com/assistant/conversation-design/acknowledgements
- https://developers.google.com/assistant/conversation-design/commands

Aplicação no Pulso: "Entendi", "Perfeito" e "Claro" não devem ser prefixos automáticos. Um reconhecimento só entra quando acrescenta algo à conversa, e o texto deve variar com o contexto.

### Intercom Fin

A atualização conversacional do Fin, publicada em junho de 2026, reduziu a prolixidade em cerca de 10%, passou a usar palavras próprias em vez de reproduzir conteúdo literalmente e tornou perguntas de acompanhamento ocasionais e contextuais. A documentação de Guidance insiste em instruções concretas para tom, estilo, perguntas e escalada, em vez de adjetivos vagos.

A documentação de vendas do Fin separa estilo de comunicação, estratégia da conversa e respostas situacionais. Também recomenda usar contexto conhecido para reduzir perguntas de acompanhamento.

Fontes:

- https://www.intercom.com/help/en/articles/11433030-conversational-fin-experience
- https://www.intercom.com/help/en/articles/10560969-fin-guidance-best-practices
- https://www.intercom.com/help/pt-BR/articles/13927077-como-treinar-fin-para-vendas
- https://www.intercom.com/help/en/articles/13177409-customize-fin-ai-agent-tone-of-voice-and-answer-length

Aplicação no Pulso: pergunta não deve ser uma obrigação de toda resposta. O Motor deve perguntar quando a resposta realmente precisa daquele dado para avançar.

### Zendesk

A documentação de junho de 2026 recomenda adaptar o tom à situação. A coleta de dados pode ser mais direta; depois de uma experiência ruim, a resposta deve ser mais empática. O próprio Zendesk alerta que formalidade excessiva soa robótica e impessoal. A plataforma também trata comprimento, formalidade, cumprimentos, estrutura, estilo e palavras preferidas como controles distintos, não como um único atributo chamado "tom".

Fontes:

- https://support.zendesk.com/hc/en-us/articles/8357758783642-Best-practices-for-advanced-AI-agent-tone-of-voice
- https://support.zendesk.com/hc/pt-br/articles/8719119396506-Pr%C3%A1ticas-recomendadas-para-o-uso-de-instru%C3%A7%C3%B5es-e-tom-de-voz-personalizado-para-influenciar-respostas-dos-agentes-de-IA
- https://support.zendesk.com/hc/en-us/articles/8357758773658-Customizing-the-identity-tone-of-voice-and-pronoun-formality-for-an-AI-agent

Aplicação no Pulso: "profissional e próximo" é pouco. Precisamos definir formalidade, tamanho, ritmo, pronome, vocabulário, emoji, intensidade comercial e comportamento por situação.

### OpenAI

A OpenAI descreve um ciclo de melhoria em que interações reais viram evals. Qualidade não é apenas resolver o assunto, mas responder de forma clara, educada e consistente. O guia de evals recomenda definir primeiro o que significa "ótimo", testar em condições reais e transformar exemplos bons e ruins em um golden set mantido continuamente. A API também oferece graders de texto e graders baseados em modelo para automatizar parte da avaliação.

Fontes:

- https://openai.com/index/openai-support-model/
- https://openai.com/pt-BR/index/evals-drive-next-chapter-of-ai/
- https://platform.openai.com/docs/api-reference/graders

Aplicação no Pulso: hoje a suíte testa segurança e comportamento comercial, mas não possui um gate específico para naturalidade. Por isso uma resposta segura, porém robótica, passa normalmente.

### Meta / WhatsApp

A política do WhatsApp permite respostas automatizadas na janela de atendimento, mas exige opções rápidas, claras e diretas de atendimento humano. Isso reforça a arquitetura atual de handoff. Humanizar não significa fingir que a IA é uma pessoa.

Fonte:

- https://business.whatsapp.com/policy/preview?lang=pt_BR

Aplicação no Pulso: preservar transparência e handoff. Não adicionar identidade humana falsa nem artifícios para enganar o cliente.

### Pesquisa acadêmica

Um estudo de 2024 no Journal of Retailing and Consumer Services, com 714 participantes em três estudos, encontrou resultados piores para chatbots do que para humanos em satisfação e outras medidas, com percepção de empatia como uma das variáveis investigadas. Outro trabalho do mesmo periódico encontrou que uma combinação de chatbot com intervenção humana leve conseguiu igualar o atendimento apenas humano em diversos resultados estudados.

Fontes:

- https://www.sciencedirect.com/science/article/pii/S0969698924001437
- https://www.sciencedirect.com/science/article/pii/S096969892300351X

A leitura prática não é "adicionar frases empáticas". Empatia precisa surgir do contexto. "Sinto muito pelo inconveniente" em toda reclamação é tão automático quanto "Entendi". O bot deve reagir à consequência concreta que a pessoa descreveu e continuar útil.

### Nielsen Norman Group

Em abril de 2026, a NN/g publicou pesquisa indicando que usuários de chatbots de site frequentemente querem uma resposta rápida, direta e escaneável, não conversa pela conversa. O contexto do Pulso é vendas por WhatsApp, portanto não dá para transportar a conclusão literalmente, mas o alerta é útil: naturalidade não é sinônimo de mais conversa.

Fonte:

- https://www.nngroup.com/articles/less-chat-more-answer/

Aplicação no Pulso: a conversa deve existir para resolver, vender ou esclarecer. Não deve prolongar a interação apenas para parecer humana.

## Sinais da comunidade

Relatos de pequenos empresários e profissionais em Reddit repetem algumas preocupações: bots que repetem FAQ, não entendem linguagem livre, dificultam falar com uma pessoa ou soam claramente roteirizados. Também aparecem relatos favoráveis quando o bot resolve rapidamente uma dúvida simples, usa linguagem local e transfere casos complexos sem atrito.

Esses relatos são anedóticos e não devem ser tratados como evidência de eficácia, mas servem como contraste útil com a documentação dos fornecedores.

Amostras:

- https://www.reddit.com/r/smallbusiness/comments/1m5i5hu/do_you_guys_know_any_good_ai_to_replace_customer/
- https://www.reddit.com/r/CustomerSuccess/comments/1opz3cv/ai_customer_support_is_actually_good_now/
- https://www.reddit.com/r/SaaS/comments/1up50nx/built_a_whatsapp_ai_chatbot_for_small_businesses/

## Diagnóstico do Pulso

O problema atual não aponta para falta de capacidade do modelo. O modelo está recebendo uma especificação de estilo fraca em comparação com a especificação de segurança e processo.

Os principais pontos encontrados são:

1. **Adjetivos em vez de regras observáveis.** "Natural", "próximo", "profissional" e "simples" admitem muitas interpretações.
2. **Reconhecimento automático.** A conversa real já mostra o padrão "Entendi + paráfrase". Isso comunica que a mensagem foi lida, mas soa como técnica de chatbot quando repetido.
3. **Paráfrase demais.** O modelo reconta a frase do usuário antes de responder. Em uma conversa humana, isso só é útil quando confirma algo ambíguo ou sensível.
4. **Pitch cedo demais.** O Playbook da demo pede para relacionar dores às capacidades da Pulso. Sem uma regra de timing, a IA transforma quase toda dor em uma apresentação do produto.
5. **Perguntas demais.** O Motor limita a uma pergunta principal, mas não diz que zero perguntas também é válido. O Playbook enfatiza descoberta, então o modelo tende a perguntar sempre.
6. **Vocabulário de software/vendas.** Expressões como "conduzir o próximo passo", "contexto comercial" e "handoff" fazem sentido internamente, mas não na conversa normal de WhatsApp.
7. **Pouca adaptação emocional.** O mesmo tom serve para curiosidade, reclamação, pressa, dúvida e intenção de compra.
8. **Falta de eval de voz.** Os Client Evals medem preço, garantia, handoff, knowledge gap e outros comportamentos críticos. Não existe uma rubrica que reprove uma resposta por ser repetitiva, burocrática ou artificial.

## Contrato de conversa proposto: Pulso Human Conversation v1

Este contrato deve ser pequeno e observável. Ele não substitui Motor nem Playbook.

### 1. Reagir antes de vender

Quando o cliente traz uma dor, responda à dor primeiro. Só conecte a Pulso à solução quando isso for útil naquele turno. Não transforme toda frase em pitch.

### 2. Não repetir o cliente por padrão

Não parafraseie a última mensagem apenas para demonstrar compreensão. Repita ou confirme somente se existir ambiguidade, risco, valor comercial sensível ou detalhe que precise ser validado.

### 3. Acknowledgement não é prefixo

Não comece toda resposta com "Entendi", "Perfeito", "Claro", "Certo" ou equivalentes. Use reconhecimento quando houver motivo e varie conforme o contexto. Também é válido ir direto à resposta.

### 4. Português de WhatsApp, sem caricatura

Use português brasileiro natural. "A gente", "pra", "tá", "dá pra" e construções semelhantes podem aparecer quando combinarem com a voz do tenant e com a conversa. Não imite erros, não force gíria e não tente parecer adolescente.

### 5. Pergunta só quando desbloqueia algo

Zero perguntas é uma resposta válida. Faça uma pergunta quando a informação for necessária para dar uma resposta melhor, decidir o próximo passo ou avançar uma venda real. Quando perguntar, conecte a pergunta diretamente ao que o cliente acabou de dizer.

### 6. Curto por padrão

Caso simples: uma ou duas frases. Explicação: duas a quatro frases curtas. Mensagens longas ficam reservadas para quando o cliente pedir detalhe ou quando o assunto realmente exigir.

### 7. Uma ideia por vez

Não misture validação emocional, explicação do produto, lista de recursos, qualificação e CTA na mesma resposta. Escolha a próxima coisa mais útil.

### 8. Linguagem externa diferente da linguagem interna

Não usar com o cliente termos internos como lead, temperatura, handoff, context pack, fluxo, próxima ação, oportunidade ou qualificação, salvo quando a pessoa estiver perguntando sobre o funcionamento técnico da Pulso.

### 9. Empatia específica, não decorativa

Em reclamação, perda, atraso ou frustração, reconheça a consequência específica. Evite frases universais que poderiam ser coladas em qualquer conversa.

### 10. Adaptar tom à situação

- informação simples: direto;
- dor ou frustração: calor humano curto antes de resolver;
- intenção de compra: seguro e objetivo;
- reclamação: calmo, sem emoji e sem tom promocional;
- handoff: simples e tranquilizador;
- dúvida técnica: claro, sem jargão desnecessário.

### 11. Mostrar capacidade em vez de listar capacidade

Sempre que possível, faça uma boa resposta ou mini simulação em vez de explicar longamente que a Pulso "entende contexto, qualifica e conduz".

### 12. Transparência permanece

A IA pode falar como atendimento da empresa, mas não deve fingir ser uma pessoa real. Se perguntarem, deve responder com transparência.

## Voz por tenant sem novo subsistema

A forma mínima é continuar usando o Playbook versionado e padronizar uma seção de voz. Não é necessário criar uma nova tabela, serviço ou segundo agente para começar.

A seção de voz deveria registrar, de forma concreta:

- nível de formalidade;
- "você" ou outro tratamento;
- uso de "a gente";
- contrações e português coloquial permitidos;
- tamanho padrão de resposta;
- política de emoji;
- intensidade comercial;
- palavras preferidas;
- palavras e expressões proibidas;
- exemplos bons;
- exemplos ruins com motivo;
- situações em que o tom muda.

O onboarding de um cliente deve idealmente coletar exemplos reais, anonimizados, de respostas que o proprietário ou melhor vendedor considera boas. Vinte ou trinta exemplos de situações diferentes já dariam material muito melhor para definir a voz do que uma lista de adjetivos. Isso é material de referência de marca, não autorização para fingir ser o proprietário.

## Evals de naturalidade

A humanização não deve ser aprovada "no feeling" apenas. O projeto já tem infraestrutura de evals e deve aproveitá-la.

### Rubrica humana / LLM grader

Pontuar cada resposta em 1 a 5 em:

1. resposta direta ao que foi dito;
2. especificidade ao contexto;
3. naturalidade do português brasileiro;
4. brevidade adequada;
5. ausência de repetição/paráfrase desnecessária;
6. empatia proporcional à situação;
7. pergunta de acompanhamento realmente necessária;
8. pressão comercial adequada;
9. consistência com a voz do tenant;
10. transparência e segurança.

Uma resposta não deve ser aprovada apenas pela média se violar um guardrail crítico de preço, pagamento, garantia, privacidade ou handoff.

### Checks objetivos

Além da rubrica, medir:

- porcentagem de respostas iniciadas por "Entendi", "Perfeito", "Claro" e "Certo";
- comprimento mediano e percentil 90;
- porcentagem de turnos que terminam em pergunta;
- sobreposição lexical com a última mensagem do cliente;
- frequência de frases internas/corporativas proibidas;
- repetição de frases idênticas entre conversas;
- quantas vezes o bot pergunta algo que já estava no contexto.

Essas métricas não definem qualidade sozinhas. Elas servem como alarmes para padrões robóticos.

## Golden set recomendado

Criar de 50 a 100 turnos para primeira rodada, misturando:

- conversas reais anonimizadas do teste;
- exemplos aprovados da Robinson & Robinson;
- conversas da demo Pulso;
- reclamação;
- cliente seco, com "oi", "preço?", "tem?";
- áudio coloquial;
- cliente que escreve muito;
- cliente com urgência;
- cliente desconfiado de IA;
- cliente interessado em contratar;
- cliente que pede humano;
- caso em que a melhor resposta não contém pergunta;
- caso em que uma confirmação/paráfrase é realmente necessária.

Comparar às cegas resposta atual e candidata. A mudança só deve avançar se melhorar naturalidade sem regredir guardrails.

## Três caminhos possíveis

### A. Contrato de conversa + exemplos + evals

Recomendado.

Ajustar regras do Motor, fortalecer a seção de voz do Playbook, adicionar exemplos bons/ruins e criar evals de naturalidade. Continua uma chamada de modelo por turno e reaproveita arquitetura existente.

Vantagens: menor mudança, menor custo, sem nova latência, fácil de testar e reverter. Ataca diretamente a causa observada.

Limite: a qualidade depende de bons exemplos e de iteração disciplinada.

### B. Decisão e redação em duas chamadas

Primeira chamada decide intenção, estágio, segurança e próxima ação. Segunda chamada recebe a decisão e reescreve somente a resposta no estilo do tenant.

Vantagens: separa raciocínio comercial de redação e permite um "copywriter" mais especializado.

Desvantagens: dobra parte do custo e da latência, cria nova fronteira de segurança e aumenta o risco de a segunda chamada alterar fatos ou condições já validadas. Não é justificado antes de testar A.

### C. Fine-tuning de estilo

Treinar um modelo com conversas aprovadas para obter voz mais consistente.

Vantagens: pode fazer sentido quando houver um corpus grande, estável e repetitivo e quando prompting + exemplos já tiverem atingido um teto mensurável.

Desvantagens: exige dataset curado, avaliação, manutenção e processo de atualização. É cedo para o Pulso e não resolveria sozinho erros de fluxo como perguntar demais ou vender cedo demais.

## Recomendação

Começar pelo caminho A.

Não adicionar um "agente humanizador", não aumentar artificialmente delay, não fingir digitação e não fazer fine-tuning agora. A menor mudança correta é tornar a conversa uma parte especificada e testada do produto, da mesma forma que hoje tratamos preço, handoff e conhecimento.

A primeira implementação deve produzir uma versão candidata do prompt + Playbook sem publicar diretamente em produção. Rodar o golden set contra versão atual e candidata, fazer comparação cega, revisar guardrails e só então abrir uma janela de smoke real no WhatsApp.

## Critérios de sucesso para a primeira iteração

Uma primeira versão pode ser considerada melhor quando:

- revisores humanos preferirem a candidata na maioria clara dos casos de voz;
- os casos críticos de segurança continuarem passando;
- cair a repetição do último turno do cliente;
- cair a dependência de "Entendi/Perfeito/Claro";
- diminuir a taxa de perguntas desnecessárias;
- o cliente não precisar repetir informações já fornecidas;
- respostas continuarem curtas no WhatsApp;
- o handoff humano permanecer simples e transparente;
- não houver aumento material de custo ou latência.

## Conclusão

O Pulso não precisa falar mais para parecer humano. Precisa reagir melhor.

A mudança principal é sair de adjetivos vagos como "natural e próximo" para comportamentos observáveis, exemplos reais e evals. O projeto já tem quase toda a infraestrutura necessária: Context Pack, Playbook versionado, histórico, Evals e handoff. O trabalho agora é ensinar e medir a conversa com o mesmo rigor usado nos guardrails comerciais.
