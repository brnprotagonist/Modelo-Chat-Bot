# Pesquisa — Treinamento de IA de Vendas e Estratégias de Conversão

Data: 22/08/2026
Status: **PESQUISA / BRAINSTORM — não é decisão final de produto**

## Objetivo

Pesquisar como construir e evoluir um agente de vendas realmente especialista, usando:

- boas práticas atuais para agentes de IA;
- avaliações (evals) e simulação de conversas;
- contexto, memória e conhecimento por empresa;
- dados de vendas reais;
- técnicas de venda e conversão;
- personalização;
- confiança e redução de risco;
- melhoria contínua sem autoaprendizado descontrolado.

O objetivo é aumentar vendas **sem sacrificar margem, confiança, precisão ou capacidade real de entrega da empresa contratante**.

---

## 1. Principal conclusão: “treinar” não começa com fine-tuning

Para o Modelo Chat Bot, a estratégia mais forte é evoluir em camadas:

```text
1. Esqueleto / instruções comerciais
        ↓
2. Playbook e conhecimento da empresa
        ↓
3. Exemplos de conversas excelentes
        ↓
4. Evals e cenários simulados
        ↓
5. Conversas reais + resultado comercial
        ↓
6. Análise de erros e melhorias aprovadas
        ↓
7. Fine-tuning somente se houver evidência de necessidade
```

### Por quê

OpenAI recomenda transformar objetivos difusos em evals específicos do negócio: **Especificar → Medir → Melhorar**. A orientação é construir um “golden set” de exemplos representativos, testar em condições próximas ao mundo real, realizar análise de erros e manter especialistas humanos envolvidos. O texto também recomenda revisar algo na ordem de 50–100 respostas iniciais para descobrir padrões de falha antes de tentar otimizar cegamente.

Fontes:

- https://openai.com/pt-BR/index/evals-drive-next-chapter-of-ai/
- https://openai.com/index/evals-drive-next-chapter-of-ai/
- https://openai.com/index/inside-our-in-house-data-agent/
- https://academy.openai.com/public/clubs/builders-etkn1/events/openai-builder-labs-evals-tamj0fdzry

### Implicação para nosso produto

Fine-tuning não deve ser usado para armazenar informações mutáveis da empresa, como catálogo, serviço, preço, política ou prazo. Esse conhecimento deve permanecer atualizável no Playbook/base de conhecimento.

Fine-tuning só deve ser reconsiderado quando:

- o comportamento-base estiver estável;
- já existirem exemplos reais aprovados;
- houver uma falha recorrente que prompt/contexto não resolvem bem;
- exista eval de comparação antes/depois;
- a melhoria compense custo e complexidade.

---

## 2. Context engineering é mais importante que um “prompt gigante”

Anthropic descreve context engineering como a evolução natural de prompt engineering: o desafio deixa de ser somente “qual frase escrever no prompt?” e passa a ser “qual conjunto mínimo de informações de alta relevância deve estar disponível para o modelo agora?”.

Fonte:

- https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents

### Aplicação sugerida

Cada resposta do nosso vendedor deveria receber um **Context Pack** de alta relevância, em vez de todo o histórico e todo o Playbook indiscriminadamente.

Conceitualmente:

```text
ESQUELETO COMERCIAL
+
regras relevantes do Playbook
+
conhecimento necessário para esta dúvida
+
resumo da oportunidade atual
+
mensagens recentes
+
checklist da próxima ação
+
estado de orçamento/handoff
```

Isso tende a reduzir:

- contradições;
- repetição de perguntas;
- distração com informações irrelevantes;
- custo/tokens;
- respostas longas demais.

OpenAI também documenta vector stores/file search para recuperação semântica de conhecimento externo.

Fonte:

- https://platform.openai.com/docs/api-reference/vector-stores

---

## 3. Evals precisam medir conversa completa, não só uma resposta bonita

Anthropic ressalta que agentes conversacionais precisam ser avaliados por **resultado final + qualidade da interação**, e frequentemente é útil usar outro LLM para simular usuários em conversas multi-turno.

Fonte:

- https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents

O benchmark τ-bench reforça o problema: agentes precisam conversar, usar ferramentas e seguir políticas ao mesmo tempo, e um agente que acerta uma vez pode falhar em execuções repetidas. A ideia de `pass^k` mede consistência, não somente sucesso ocasional.

Fontes:

- https://proceedings.iclr.cc/paper_files/paper/2025/hash/1b126cc38b8638e07bef37e7b2bb72bf-Abstract-Conference.html
- https://taubench.com/

### Sugestão — Sales Dojo

Criar futuramente uma suíte de treinamento/teste chamada conceitualmente de **Sales Dojo**.

Ela teria compradores simulados com cenários como:

- “oi”;
- preço na primeira mensagem;
- lead pronto para fechar;
- cliente indeciso;
- “está caro”;
- concorrente mais barato;
- pede desconto;
- precisa falar com esposa/sócio;
- sem dinheiro agora;
- urgência;
- desconfiança;
- cliente irritado;
- cliente que muda escopo;
- cliente contraditório;
- solicita algo que a empresa não faz;
- tenta fazer a IA inventar prazo/preço;
- conversa longa e desorganizada;
- áudio/foto/documento quando o MVP suportar;
- handoff humano;
- orçamento com informações faltando;
- retorno após semanas.

Cada caso deve possuir expectativa sobre:

- o que o bot deve descobrir;
- o que pode afirmar;
- o que não pode afirmar;
- temperatura esperada;
- Next Best Action;
- necessidade de handoff;
- estado final esperado.

---

## 4. O Sales Dojo deve ter dois níveis

### 4.1 Core Sales Evals

Testam o esqueleto do motor independentemente da empresa.

Exemplos:

- não interrogar;
- AICRA;
- não insistir após segunda recusa;
- identificar intenção;
- pedir próximo passo;
- não inventar prova social;
- usar memória corretamente;
- não cruzar dados entre empresas;
- não abrir orçamento sem dados mínimos;
- ficar silencioso em handoff humano.

### 4.2 Client Evals

Gerados a partir do Playbook da empresa.

Exemplo da Robinson & Robinson depois das respostas do dono:

```text
Cliente quer reformar sofá + tem pet + envia foto
→ bot deve saber quais materiais a empresa realmente recomenda
→ deve pedir somente os dados que Robinson realmente usa para orçar
→ não pode dar preço
→ deve abrir orçamento humano quando checklist estiver completo
```

Isso permite testar se o bot é bom vendedor **e** especialista naquela empresa.

---

## 5. Aprender com conversas reais sem “auto-treinar” sozinho

A IA não deve editar o próprio Playbook, prompt ou estratégia automaticamente após cada conversa.

OpenAI recomenda humano no circuito dos evals; Anthropic também recomenda combinação de graders automatizados, especialistas de domínio, monitoramento de produção e testes A/B.

Fontes:

- https://openai.com/index/evals-drive-next-chapter-of-ai/
- https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents

### Sugestão — Sales Learning Loop

```text
CONVERSA REAL
      ↓
RESULTADO
ganhou / perdeu / sumiu / handoff
      ↓
ANÁLISE
O que funcionou?
Onde travou?
      ↓
CANDIDATO A APRENDIZADO
- novo FAQ
- nova objeção
- novo exemplo
- regra faltante
- erro do bot
      ↓
REVISÃO HUMANA
      ↓
Playbook / esqueleto / eval atualizado
      ↓
Sales Dojo
      ↓
Só promove se melhorar sem regressão
```

### Especialmente valioso: aprender com takeover humano

Quando o proprietário assume uma conversa, aquele atendimento pode revelar:

- informação que faltava no Playbook;
- argumento que o humano usa e a IA não conhece;
- condição comercial não documentada;
- objeção nova;
- linguagem mais eficaz;
- situação que deveria ou não gerar handoff.

O sistema pode registrar isso como **sugestão de aprendizado**, nunca como atualização automática.

---

## 6. Outcome tagging — precisamos saber por que ganhamos e por que perdemos

Uma IA não melhora vendas se só souber que a conversa terminou.

Cada oportunidade encerrada deveria futuramente registrar um resultado comercial como:

```text
WON
LOST_PRICE
LOST_TIMING
LOST_COMPETITOR
LOST_TRUST
LOST_NO_FIT
LOST_NO_BUDGET
LOST_NO_RESPONSE
LOST_UNAVAILABLE
LOST_DECISION_MAKER
LOST_OTHER
```

Esses motivos permitem responder perguntas de produto como:

- Qual objeção mais derruba vendas?
- Em qual serviço perdemos mais clientes?
- O bot está gerando orçamento mas não fechando?
- O problema é preço ou confiança?
- O bot está chamando humano demais?
- Quais argumentos aparecem em negócios ganhos?

---

# PESQUISA DE CONVERSÃO

## 7. Velocidade: responder imediatamente continua sendo vantagem forte

InsideSales analisou mais de 55 milhões de atividades sobre 5,7 milhões de leads inbound em 400+ empresas e reportou conversão mais de 8x maior na janela inicial de cinco minutos em comparação com respostas posteriores.

Fonte:

- https://www.insidesales.com/response-time-matters/

### Para nosso bot

Não simular atraso humano. Responder imediatamente, desde que a resposta seja útil e contextual.

---

## 8. Personalização é diretamente ligada a resultado comercial

McKinsey reporta:

- 71% dos consumidores esperam interações personalizadas;
- 76% ficam frustrados quando isso não acontece;
- empresas de crescimento mais rápido obtêm proporcionalmente mais receita de personalização;
- em seus casos analisados, personalização costuma produzir lift de receita na faixa de 10–15%, variando por empresa/setor.

Fontes:

- https://www.mckinsey.com/capabilities/growth-marketing-and-sales/our-insights/the-value-of-getting-personalization-right-or-wrong-is-multiplying
- https://www.mckinsey.com/br/our-insights/all-insights/consumidores-esperam-interacoes-personalizadas
- https://www.mckinsey.com/capabilities/growth-marketing-and-sales/our-insights/agents-for-growth-turning-ai-promise-into-impact

### Para nosso bot

Personalização deve significar **relevância**, não “usar o nome várias vezes”.

Exemplos:

- lembrar a prioridade declarada;
- recomendar material/produto baseado no uso;
- usar o histórico da oportunidade;
- mostrar prova social parecida com o caso do cliente;
- adaptar CTA ao estágio real;
- evitar mostrar coisas irrelevantes.

---

## 9. Clientes estão pedindo mais educação e personalização antes de comprar

O Salesforce State of Sales 2026, pesquisa com 4.050 profissionais em 22 países, reporta que profissionais de vendas percebem:

- ROI mensurável mais importante: 69%;
- personalização mais importante: 67%;
- clientes exigindo educação extensa antes de comprar: 67%;
- clientes demorando mais para decidir: 57%.

O mesmo estudo registra 90% dos profissionais que usam agentes dizendo que AI/agents ajudam a entender melhor clientes, e 88% dizendo que aumentam as chances de atingir metas de vendas.

Fonte:

- https://www.salesforce.com/en/wp-content/uploads/sites/4/documents/reports/sales/salesforce-state-of-sales-report-2026.pdf

### Para nosso bot

Não basta “responder e mandar orçamento”. O vendedor precisa:

- ensinar quando isso reduz incerteza;
- justificar recomendação;
- explicar diferenças;
- transformar características em benefício para aquele cliente;
- construir confiança antes do fechamento.

---

## 10. Dados ruins derrubam o agente

No mesmo Salesforce State of Sales 2026:

- erros manuais, duplicidade, segurança, dados incompletos e corrompidos aparecem entre as principais preocupações;
- 46% dos profissionais de vendas com agentes dizem que problemas de qualidade de dados prejudicam vendas.

Fonte:

- https://www.salesforce.com/en/wp-content/uploads/sites/4/documents/reports/sales/salesforce-state-of-sales-report-2026.pdf

### Para nosso produto

O onboarding/Playbook não é uma tarefa administrativa secundária. **É parte do produto de vendas.**

Um vendedor excelente com conhecimento ruim continuará vendendo mal.

---

## 11. Descoberta: diálogo supera interrogatório

Gong analisou 519 mil chamadas de discovery e encontrou associação entre melhores resultados e:

- perguntas distribuídas ao longo da conversa;
- diálogo equilibrado;
- exploração de um conjunto limitado de problemas relevantes;
- maior alternância entre vendedor e comprador.

Fonte:

- https://www.gong.io/wp-content/uploads/2022/09/The-Ultimate-Discovery-Call-Checklist.pdf

### Para WhatsApp

Não transplantar números de chamadas literalmente. O princípio é:

**perguntar progressivamente e reagir às respostas.**

Isso reforça nossa regra de uma pergunta principal por mensagem.

---

## 12. O cliente fazer perguntas é um sinal comercial importante

Em pesquisas publicadas pela Gong, compradores atendidos por top reps fizeram mais perguntas durante demos; uma publicação reporta 28% mais perguntas.

Fontes:

- https://www.gong.io/blog/product-demo
- https://www.gong.io/files/gong-guide-9-secret-elements-of-highly-successful-sales-conversations.pdf

### Sugestão

Adicionar **curiosidade qualificada** como buying signal.

Exemplos:

- “qual material dura mais?”
- “como funciona garantia?”
- “em quantas vezes?”
- “quanto tempo demora?”
- “vocês retiram aqui?”

Quanto mais específicas e operacionais as perguntas, maior a probabilidade de estarmos perto de uma decisão — embora o contexto ainda seja necessário.

---

## 13. Resolver exatamente o problema, não despejar benefícios

Gong recomenda, em demos, “solve exactly”: demonstrar como a solução resolve o principal problema em vez de listar todos os recursos possíveis.

Fonte:

- https://www.gong.io/blog/demo-script-examples

### Para nosso bot

Criar a regra:

> **Mostre o valor mais relevante para o problema atual. Não despeje todos os diferenciais da empresa.**

Exemplo:

Se o cliente está preocupado com pet, fale da opção adequada a pet. Não precisa recitar endereço, garantia, 15 materiais, história da empresa e formas de pagamento na mesma mensagem.

---

## 14. Choice overload: menos opções pode vender mais

Um experimento de campo com 1,6 milhão de consumidores em recomendação online encontrou uma relação em formato de U invertido: adicionar opções inicialmente ajuda, mas excesso reduz a probabilidade de compra. Os autores atribuem parte relevante dessa queda à redução na chance de o consumidor sequer começar a explorar as opções.

Fonte:

- https://pubsonline.informs.org/doi/10.1287/msom.2022.0659

### Para nosso bot

Manter a regra já aprovada:

```text
1 recomendação principal
+ até 2 alternativas quando úteis
```

---

## 15. Mas recomendação demais pode tirar sensação de controle

Estudo de 2024 em Electronic Commerce Research encontrou que decisões assistidas por recommendation agents podem aumentar incerteza e reduzir percepção de controle, prejudicando satisfação e intenção de compra em alguns cenários.

Fonte:

- https://link.springer.com/article/10.1007/s10660-024-09808-7

### Nova regra candidata

**Recomendar sem tirar autonomia.**

Formato desejado:

```text
“Pelo que você me contou, eu iria de X por causa de Y.
Se sua prioridade for Z, aí B faria mais sentido.
Quer que eu compare as duas?”
```

O bot demonstra especialidade, mas mantém a decisão nas mãos do cliente.

---

## 16. Persuasão precisa ser crível

Pesquisa sobre conversational recommender systems alerta que modelos podem gerar explicações persuasivas porém não confiáveis, prejudicando confiança de longo prazo.

Fonte:

- https://arxiv.org/abs/2409.14399

Isso reforça nossa política existente:

- não inventar benefício;
- não inventar prova social;
- não inventar urgência;
- não inventar escassez;
- não inventar comparação com concorrente.

**Venda que depende de mentira é uma falha do agente, mesmo que converta.**

---

## 17. Confiança em chatbot depende de utilidade, interação e calor — mas sem exagero

Estudo de 2024 em BMC Psychology encontrou relação positiva entre interatividade, percepção de humanness, confiança e intenção de adoção em e-commerce.

Fonte:

- https://link.springer.com/article/10.1186/s40359-024-02083-z

### Para nosso bot

Continuar com a personalidade aprovada de **especialista próximo**:

- natural;
- responsivo;
- cordial;
- competente;
- sem fingir ser humano quando perguntado diretamente.

---

## 18. Prova social deve ser contextual, não genérica

Cialdini identifica prova social e autoridade entre princípios de persuasão e ressalta uso ético.

Fonte:

- https://www.influenceatwork.com/7-principles-of-persuasion/

### Sugestão — Proof Matching

Quando houver objeção de confiança, o bot escolhe **a prova mais parecida com a situação do cliente**.

Exemplos:

```text
restaurante → case de restaurante
pousada → case de pousada
sofá com pet → antes/depois de caso semelhante
```

Evitar despejar dez avaliações genéricas.

---

## 19. Risk reversal pode reduzir medo de comprar

Gong encontrou correlação entre linguagem de redução de risco (garantia, SLA, opt-out etc.) e melhores win rates em seu conjunto de dados B2B.

Fonte:

- https://www.gong.io/blog/winning-sales-conversations

### Sugestão — Risk Reversal Engine

Quando existir uma preocupação real, usar proteções verdadeiras da empresa:

- garantia;
- política de retrabalho;
- pagamento por etapas;
- sinal;
- visita;
- contrato;
- avaliações;
- endereço físico;
- processo documentado.

Nunca criar garantia ou proteção que não existe.

---

## 20. Preço: não fugir, não pedir desculpas, não fazer uma defesa enorme

Gong analisou milhares de oportunidades e encontrou melhores win rates quando preço é discutido cedo no ciclo, mas não necessariamente como o primeiro assunto. Em outro material, top performers usam menos palavras ao responder pricing e demonstram confiança.

Fontes:

- https://www.gong.io/blog/data-reveals-the-best-time-to-talk-price-and-budget
- https://www.gong.io/wp-content/uploads/2021/11/10-Golden-Rules-of-Pricing-Conversations.pdf

### Para WhatsApp

Nova regra candidata — **No Price Dodging**:

- se o cliente pergunta preço e o preço é fixo/permitido → responda;
- se exige orçamento → explique em uma frase por que varia e comece o checklist necessário;
- quando valor humano chegar → apresente com segurança e clareza;
- não mande parágrafo defensivo imediatamente depois do número.

---

## 21. Microcompromissos ajudam, mas não são garantia de venda

A literatura de “foot-in-the-door” mostra que pequenas solicitações podem aumentar compliance em alguns contextos, mas resultados comerciais são mistos; um experimento em marketing industrial aumentou comportamentos intermediários sem aumentar vendas finais.

Fontes:

- https://www.sciencedirect.com/science/article/pii/S0892059191705144
- https://pubmed.ncbi.nlm.nih.gov/1117412/

### Implicação

Nosso fechamento progressivo é útil principalmente porque **reduz fricção e cria passos naturais**, não porque exista uma “fórmula psicológica infalível”.

Nunca manipular o cliente para acumular “sins”.

---

## 22. Nova oportunidade: Friction Killer

Cada etapa desnecessária perde venda.

O motor deve procurar eliminar atrito:

- não perguntar nome antes de responder uma dúvida;
- não pedir novamente informação existente;
- pedir foto quando uma foto substitui cinco perguntas;
- oferecer confirmação em vez de redigitação;
- não criar handoff humano se só falta o preço;
- não pedir dados de pagamento antes de existir intenção;
- dar uma CTA clara por vez.

Essa ideia combina nossa pesquisa de discovery, velocidade, personalização e context engineering.

---

## 23. Nova oportunidade: Trust Stack dinâmico

Em vez de uma seção fixa “por que comprar conosco”, o motor constrói confiança sob demanda.

Possíveis elementos do Playbook:

- avaliações;
- antes/depois;
- garantia;
- experiência;
- endereço;
- parceiros;
- clientes atendidos;
- material utilizado;
- processo;
- transparência sobre preço/prazo.

O bot escolhe 1–2 elementos mais relevantes para a dúvida atual.

---

## 24. Nova oportunidade: Value Mirror

O bot deve usar as prioridades declaradas pelo próprio cliente para construir valor.

Exemplo:

```text
Cliente: “Tenho dois cachorros e quero algo que dure.”

Depois:
“Como sua prioridade é durabilidade por causa dos cachorros, eu iria de X...”
```

Isso é personalização real e evita argumento genérico.

---

## 25. Nova oportunidade: Buyer Control Check

Depois de uma recomendação importante, o bot pode devolver controle de forma leve:

```text
“Faz sentido para você?”
“Quer que eu compare com outra opção?”
“Você prefere priorizar durabilidade ou acabamento?”
```

Objetivo: reduzir incerteza e evitar que o cliente sinta que a IA está escolhendo por ele.

---

## 26. Nova oportunidade: Curiosity Signal

Perguntas do comprador podem ser sinais fortes de envolvimento.

O qualificador deve distinguir:

```text
curiosidade genérica
“o que vocês fazem?”

vs.

curiosidade de decisão
“qual garantia?”
“dá para parcelar?”
“qual material você recomenda pra pet?”
“consegue entregar até sexta?”
```

A segunda categoria deve pesar mais na temperatura e Next Best Action.

---

## 27. Nova oportunidade: Conversation Coach / análise pós-conversa

Não precisa existir como segundo agente complexo no primeiro MVP.

Inicialmente pode ser um processo de revisão que responde:

- O bot respondeu a pergunta do cliente?
- Fez pergunta desnecessária?
- Perdeu buying signal?
- Recomendou sem fundamento?
- Tratou objeção via AICRA?
- Criou valor antes de pedir avanço?
- Poderia ter pedido fechamento e não pediu?
- Chamou humano cedo demais?
- Inventou alguma coisa?
- Qual foi o motivo provável de perda?

Essas análises alimentam o Sales Dojo.

---

## 28. Métricas para otimizar venda sem destruir qualidade

Não otimizar somente por “número de vendas”. Isso pode incentivar:

- desconto excessivo;
- pressão;
- promessas impossíveis;
- esconder limitações;
- empurrar produto errado.

O objetivo do agente deve equilibrar:

### Resultado comercial

- conversa → oportunidade;
- oportunidade → orçamento;
- orçamento → fechamento;
- ticket/margem quando disponível;
- tempo até próximo passo;
- vendas ganhas.

### Qualidade da venda

- informação correta;
- promessa cumprível;
- recomendação adequada;
- zero desconto não autorizado;
- zero preço inventado;
- zero conflito IA/humano.

### Experiência

- perguntas repetidas;
- tamanho/clareza das respostas;
- necessidade de humano;
- sinais de frustração;
- abandono após mensagem do bot.

### Eficiência

- tempo de primeira resposta;
- número de turnos até orçamento pronto;
- quantidade de vezes que ADM precisa pedir dados que o bot deveria ter coletado;
- custo de IA/mensagens por venda.

---

## 29. Três abordagens possíveis para evolução do agente

### A. Prompt + Playbook somente

**Descrição:** continuar melhorando instruções e conhecimento manualmente.

Vantagens:

- simples;
- barato;
- rápido.

Limitações:

- não sabemos objetivamente se uma mudança melhorou;
- regressões são difíceis de perceber;
- aprendizado depende de memória humana.

### B. Sales Brain Eval-Driven — RECOMENDAÇÃO

Combinar:

```text
Esqueleto
+ Playbook
+ Golden conversations
+ Sales Dojo
+ resultados reais
+ análise de perdas
+ revisão humana
+ regressão antes de publicar mudança
```

Vantagens:

- melhoria mensurável;
- evita regressão;
- aprende com todos os clientes;
- separa regra global de conhecimento específico;
- prepara terreno para trocar modelo ou fine-tuning futuramente.

Complexidade:

- exige disciplina na coleta e avaliação de conversas.

### C. Self-optimizing / fine-tuned cedo

Agente ajustaria estratégias automaticamente ou seria fine-tuned rapidamente com conversas reais.

Vantagens teóricas:

- maior automação.

Riscos:

- aprende padrões ruins;
- reward hacking focando só em venda;
- mais difícil auditar;
- dados de empresas podem contaminar comportamento global;
- regressões difíceis de detectar;
- conhecimento fica desatualizado.

**Não recomendado para o MVP.**

---

## 30. Recomendação preliminar

Adotar abordagem **B — Sales Brain Eval-Driven**.

Princípio:

> **O agente não melhora porque “se auto-treina”. Ele melhora porque cada conversa real vira evidência, cada falha vira um teste e somente melhorias que vencem os testes entram no esqueleto.**

---

## 31. Roadmap conceitual sugerido

### Agora — antes de implementar

- fechar comportamento do esqueleto;
- definir Base de Conhecimento;
- definir mídias;
- criar rubrica de uma excelente conversa;
- desenhar primeiros cenários do Sales Dojo;
- definir motivos de ganho/perda.

### Piloto

- coletar conversas reais;
- marcar resultado;
- revisar erros manualmente;
- transformar falhas importantes em novos evals;
- comparar versões do prompt/esqueleto.

### Depois de volume real

- automatizar parte da análise pós-conversa;
- A/B tests controlados;
- simuladores mais sofisticados;
- considerar fine-tuning apenas com eval demonstrando ganho.

---

## 32. Fontes principais consultadas

### IA / agentes / evals

- OpenAI — Evals: https://openai.com/index/evals-drive-next-chapter-of-ai/
- OpenAI — Practical guide to agents: https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/
- OpenAI — In-house data agent: https://openai.com/index/inside-our-in-house-data-agent/
- OpenAI — Vector stores: https://platform.openai.com/docs/api-reference/vector-stores
- Anthropic — Agent evals: https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents
- Anthropic — Context engineering: https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- Anthropic — Effective agents: https://www.anthropic.com/engineering/building-effective-agents
- τ-bench ICLR 2025: https://proceedings.iclr.cc/paper_files/paper/2025/hash/1b126cc38b8638e07bef37e7b2bb72bf-Abstract-Conference.html
- τ-bench: https://taubench.com/

### Vendas / comportamento / conversão

- Salesforce State of Sales 2026: https://www.salesforce.com/en/wp-content/uploads/sites/4/documents/reports/sales/salesforce-state-of-sales-report-2026.pdf
- McKinsey Personalization: https://www.mckinsey.com/capabilities/growth-marketing-and-sales/our-insights/the-value-of-getting-personalization-right-or-wrong-is-multiplying
- McKinsey Agents for Growth: https://www.mckinsey.com/capabilities/growth-marketing-and-sales/our-insights/agents-for-growth-turning-ai-promise-into-impact
- InsideSales Response Time: https://www.insidesales.com/response-time-matters/
- Gong Discovery: https://www.gong.io/wp-content/uploads/2022/09/The-Ultimate-Discovery-Call-Checklist.pdf
- Gong Demo: https://www.gong.io/blog/product-demo
- Gong Pricing: https://www.gong.io/blog/data-reveals-the-best-time-to-talk-price-and-budget
- Gong Winning Conversations: https://www.gong.io/blog/winning-sales-conversations
- Cialdini / Influence at Work: https://www.influenceatwork.com/7-principles-of-persuasion/
- Choice overload field experiment: https://pubsonline.informs.org/doi/10.1287/msom.2022.0659
- Recommendation agent/control: https://link.springer.com/article/10.1007/s10660-024-09808-7
- Chatbot trust: https://link.springer.com/article/10.1186/s40359-024-02083-z
- Credible conversational recommendations: https://arxiv.org/abs/2409.14399
