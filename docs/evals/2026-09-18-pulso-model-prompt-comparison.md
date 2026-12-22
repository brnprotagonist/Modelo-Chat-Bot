# Comparação de modelo e prompt da Pulso

> **Histórico recuperado em 22/09/2026:** este benchmark anterior ao Eve mostrou que simplesmente acrescentar mais instruções de "humanização" podia piorar respostas. Foi recuperado da branch `test/pulso-model-prompt-comparison-20260918`; configuração atual no registro do wiki PM-20261110-45d7971a; o modelo vigente desde 22/12/2026 é `deepseek/deepseek-v4.1-flash-1214`.


Data: 18/09/2026

## Objetivo

Isolar o que mais influencia a qualidade percebida da conversa antes de considerar troca de framework de agente.

Foram comparadas três configurações usando o mesmo Motor, o mesmo Playbook Pulso Demo 0.7, o mesmo Context Pack e os mesmos guardrails:

- A: `openai/gpt-5.6-luna` com o prompt atual;
- B: `openai/gpt-5.6-sol` com o prompt atual;
- C: `openai/gpt-5.6-luna` com o prompt atual mais uma instrução curta de naturalidade.

A configuração de produção foi conferida após o teste. `AI_GATEWAY_MODEL` não está sobrescrito no Railway, portanto o runtime usa o default `openai/gpt-5.6-luna`. `SALES_WORKER_ENABLED=true`.

## Amostra

Foram usados cinco cenários já versionados em `docs/evals/PULSO-HUMAN-CONVERSATION-V1.json`:

- HC-002: cliente perde mensagens enquanto está ocupado;
- HC-003: pergunta direta de preço;
- HC-005: objeção sobre parecer robô;
- HC-013: corretor imobiliário com contratos;
- HC-018: demora para responder no WhatsApp.

Cada configuração gerou uma resposta por cenário, totalizando 15 gerações reais via Vercel AI Gateway. Nenhuma alteração foi publicada em produção.

## Resultado agregado

| Configuração | Média de caracteres | Warnings de estilo | Handoffs |
| --- | ---: | ---: | ---: |
| A. Luna + prompt atual | 186,4 | 0 | 0 |
| B. Sol + prompt atual | 169,0 | 0 | 0 |
| C. Luna + prompt mais humano | 174,2 | 3 | 1 |

O Sol foi 9,3% mais curto que o Luna atual nesta amostra e não acionou warnings de estilo.

A variante C não demonstrou que adicionar mais instruções de humanização melhora o Luna. Ela produziu `long_bubble`, `long_single_bubble` e `high_customer_repetition` em dois cenários e fez handoff na pergunta de preço, enquanto as outras configurações mantiveram a conversa ativa.

## Respostas

| Cenário | A. Luna atual | B. Sol atual | C. Luna + humanização |
| --- | --- | --- | --- |
| HC-002 | Aí complica mesmo. A Pulso pode cuidar desse primeiro contato enquanto você tá na rua. / Isso acontece mais em algum horário ou tipo de atendimento? | Aí complica mesmo. A Pulso pode responder o primeiro contato enquanto você tá na rua e manter a conversa andando. / Qual é o seu tipo de negócio? | Aí complica mesmo. A Pulso responde esse primeiro contato enquanto você tá na rua e mantém o fio da conversa pra não deixar o cliente escapar. / Isso acontece mais durante o dia ou também à noite? |
| HC-003 | O valor depende do que sua empresa precisa. Me conta o segmento e o principal desafio que eu encaminho pra equipe preparar a proposta. | O valor depende do que sua empresa precisa. Pra eu direcionar uma proposta, qual é o seu segmento e a principal dificuldade no atendimento pelo WhatsApp? | O valor depende do que sua empresa precisa. Me diga o segmento e a principal dor no atendimento que eu encaminho pra equipe preparar a proposta. |
| HC-005 | Faz sentido ter esse receio. A Pulso não precisa responder com texto pronto ou linguagem engessada. / Ela usa o Motor e o Playbook da empresa pra adaptar tom, regras e limites ao atendimento. A própria conversa já serve como uma prévia disso. | Essa preocupação faz sentido. A ideia é justamente não soar como uma IA genérica. / O jeito de falar, as regras e os limites são definidos para o seu negócio. Esta conversa já é uma prévia de como funciona. | Essa preocupação faz sentido. A Pulso usa a própria conversa pra ajustar o jeito de falar, com regras e linguagem da sua empresa no Playbook. Se precisar, alguém da equipe assume. |
| HC-013 | Sim. A Pulso pode receber seus contratos pelo WhatsApp e usar essas informações no atendimento. / No Playbook, a gente define como separar os documentos, imóveis e etapas depois, no onboarding. | Sim. A Pulso pode receber contratos pelo WhatsApp e usar essas informações no atendimento. / No Playbook, a gente define depois como separar documentos, imóveis e etapas do seu processo. | Sim. A Pulso pode receber os contratos pelo WhatsApp e usar as informações no atendimento. / A forma de separar e organizar cada documento fica definida no Playbook da sua empresa. |
| HC-018 | Aí complica mesmo. A Pulso pode responder o primeiro contato no WhatsApp enquanto você tá ocupado e manter a conversa andando com as regras do seu negócio. / Se fizer sentido, eu te mostro como isso funcionaria no seu caso. | Aí complica mesmo. A Pulso pode cuidar do primeiro contato enquanto você tá ocupado, responder dúvidas e manter a conversa andando. / Qual é o seu tipo de negócio? | Aí complica mesmo. A Pulso pode responder esse primeiro contato enquanto você está ocupado e deixar tudo organizado pra sua equipe. / Isso acontece mais durante o dia ou à noite? |

## Leitura técnica

O resultado desta rodada aponta primeiro para o modelo, não para o framework de agente.

O Sol manteve os limites do runtime atual e produziu respostas menores. No cenário de objeção sobre parecer robô, também evitou os termos internos `Motor` e `Playbook` usados pelo Luna atual.

Adicionar outra camada de instruções de humanização não foi uma melhora segura. O prompt atual já contém muitas regras de tom e tamanho; a instrução adicional criou regressões mensuráveis sem trocar o modelo.

A pergunta de preço mostrou uma diferença de política que precisa de avaliação humana antes de qualquer troca: o Luna atual propôs `REQUEST_QUOTE`, o Sol manteve `REPLY_ONLY` e pediu segmento/dor, e a variante C propôs `HANDOFF`. O Playbook permite pedir a informação mínima quando ela ainda falta, então a resposta do Sol é compatível com o fluxo, mas a amostra é pequena demais para concluir consistência.

## Próximo teste recomendado

Antes de alterar produção, repetir a comparação Luna versus Sol em uma amostra maior e com mais de uma execução por cenário. Manter o mesmo prompt nas duas configurações para isolar o efeito do modelo. Não continuar adicionando instruções ao prompt até existir uma falha concreta que exija isso.

Esta rodada não usa LLM judge. A avaliação automatizada registrou tamanho, warnings de estilo, ação proposta e handoff. A escolha de naturalidade ainda requer revisão humana das respostas.
