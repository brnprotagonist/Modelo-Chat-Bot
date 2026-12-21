# Motor de Orçamento com Aprovação Humana

Status: **DECIDIDO — função padrão do motor do Modelo Chat Bot**
Data: 22/08/2026

## Objetivo

Permitir que o chatbot substitua a maior parte do trabalho do vendedor mesmo em empresas onde o preço não pode ser calculado automaticamente.

O bot conduz a conversa, entende o pedido, coleta o contexto necessário e só chama o proprietário/ADM no ponto em que uma decisão humana de preço ou negociação é realmente necessária.

Depois da aprovação, a IA retoma a venda e continua até o próximo ponto que exija intervenção humana.

---

## Princípio padrão

**A IA vende. O humano autoriza o que não pode ser decidido automaticamente.**

A solicitação de orçamento não encerra necessariamente o atendimento do bot. Ela pausa apenas a parte que depende do proprietário.

Fluxo padrão:

```text
cliente conversa com o bot
        ↓
bot entende necessidade
        ↓
bot coleta contexto necessário
        ↓
cliente pede preço/orçamento
        ↓
serviço tem preço fixo aprovado?
   ┌──────────────┴──────────────┐
   │                             │
  SIM                           NÃO
   │                             │
bot informa             Solicitação de Orçamento
preço aprovado                   ↓
   │                       ADM recebe resumo
   │                             ↓
   │                     ADM informa o valor
   │                             ↓
   │                     bot envia o orçamento
   │                             ↓
   └───────────────> bot continua a venda
```

A pendência fica aberta enquanto o orçamento não é enviado. O valor é assunto do dono: a IA nunca decide nem promete esse orçamento, mas continua atendendo o resto da conversa. Depois da ação humana que resolveu a pendência, a IA continua a venda; só uma mensagem real do dono ou um Assumir conversa mantêm o silêncio de 15 minutos.


---

## Política de preço por serviço

Cada serviço/produto configurado no Playbook Comercial deve indicar apenas uma das duas políticas abaixo quando aplicável.

### 1. Preço fixo aprovado

Usar quando a empresa possui preço explícito, atual e autorizado para aquele item/serviço.

O bot pode informar o preço sem pedir aprovação humana, desde que todas as condições necessárias estejam satisfeitas.

Exemplos:

- diária de hospedagem com tarifa atual conhecida;
- produto de catálogo com preço definido;
- serviço padronizado com preço único.

### 2. Orçamento humano

Usar quando o preço depende de avaliação, medidas, quantidade, condição, material, projeto, negociação ou qualquer variável que o Playbook não consiga resolver de maneira determinística.

Nesse modo, a IA nunca inventa nem estima um valor sem regra expressa da empresa.

**Este é o modo padrão para serviços personalizados.**

---

## Solicitação de Orçamento

Quando um orçamento humano for necessário, o motor cria uma **Solicitação de Orçamento** única ligada à empresa, cliente e conversa.

Ela deve guardar somente informações realmente fornecidas ou derivadas por regras aprovadas. A IA não preenche lacunas por suposição.

Campos conceituais mínimos:

- identificador único do orçamento;
- empresa;
- cliente/conversa;
- serviço ou interesse principal;
- resumo estruturado do pedido;
- anexos relevantes;
- informações ainda ausentes, se houver;
- data/hora da solicitação;
- status;
- ADM responsável quando aplicável.

O conjunto exato de informações obrigatórias antes de pedir preço é definido no Playbook de cada empresa e pode variar por serviço.

---

## Coleta, aviso único e retomada (#461)

Quando o pedido cai fora do catálogo, antes de chamar o dono a IA coleta o mínimo, uma pergunta curta por turno: o que é, quantidade, medidas ou foto e a data desejada. Um dado já respondido na conversa ou por foto não é perguntado de novo. A data é opcional quando o cliente prefere não informar.

Com o mínimo completo, a IA propõe o Handoff `UNCATALOGUED_QUOTE` e preenche `quote_request` com os campos estruturados. O backend monta o resumo do orçamento só a partir deles (por exemplo `Reforma de sofá 3 lugares · quantidade 1 · 2,10 m · foto enviada · para 10/12`) e o painel lê esse resumo na leitura da solicitação de orçamento.

O cliente recebe a mensagem fixa do orçamento **uma única vez por solicitação**. Depois disso, cobranças do assunto em espera usam a mensagem fixa de espera, no máximo uma a cada 30 minutos.

Quando o dono aprova o valor, o envio do orçamento resolve a pendência. A observação opcional do pop-up (`note`) acompanha o valor e é enviada ao cliente como condição do orçamento aprovado. A partir daí o valor aprovado é o preço escrito pelo dono naquela conversa: o Context Pack entrega `approved_quote` e a IA repete exatamente esse valor e essas condições, seguindo a venda com Pix e agenda. Nenhum outro valor pode ser dito antes ou depois da aprovação.

### Envio incerto: o dono confirma a chegada ou pede o reenvio

Qualquer falha da Meta no envio do orçamento aprovado deixa a versão incerta (`UNCERTAIN`), nunca falhou: um preço nunca é reenviado sozinho. A pendência `QUOTE_SEND_UNCERTAIN` fica aberta com o dono, sem calar a IA, que segue atendendo o resto da conversa e nunca repete o valor enquanto o envio não for apresentado. **Devolver para a IA** continua recusando enquanto ela está aberta.

Quem tem `APROVAR_REJEITAR_ORCAMENTOS` resolve pelo backend (`POST /api/quote-requests/:requestId/send-resolution`), com auditoria:

- **Chegou para o cliente** (`outcome: "arrived"`): o dono confere no WhatsApp que o orçamento chegou. O backend apresenta a versão aprovada (`SENT`, com a validade normal de 7 dias), move a solicitação e a Etapa como no envio comum, resolve a pendência sem janela de silêncio e libera o valor para a IA repetir. Nenhuma mensagem é enviada e nenhuma mensagem é inventada no histórico: a auditoria carrega o fato.
- **Não chegou, reenviar** (`outcome: "resend"`): o backend rearma a **mesma** versão aprovada, com o mesmo valor e as mesmas condições, e envia uma vez pela mesma maquinaria do envio original. Sucesso apresenta a versão, resolve a pendência e libera o valor; qualquer falha devolve a versão para `UNCERTAIN`, mantém a mesma pendência aberta (sem duplicar) e responde o erro de envio incerto.

As duas ações só valem com o pedido ainda `APPROVED`, a versão mais recente incerta e a pendência aberta; clique duplo concorrente faz uma única transição/envio. Se o escopo muda e o pedido sai de `APPROVED` para revalidação, a pendência do envio incerto é substituída e as duas ações recusam (409): o preço antigo não é apresentado nem reenviado. Resolvida a pendência, **Devolver para a IA** volta a funcionar.

## Ação A — ADM informa somente o valor


Este é o **caminho padrão recomendado**.

O ADM recebe um resumo do pedido já qualificado e responde apenas com a informação comercial que faltava.

Exemplo:

```text
🧾 ORC-1042 — NOVO ORÇAMENTO

Cliente: João
Serviço: reforma de sofá-cama
Material: courino cinza
Medida: 2,10 m
Local: Centro, Bertioga
Fotos: 3

Observação:
“Quero manter o formato, mas trocar o revestimento porque está descascando.”
```

O ADM responde à mensagem correspondente:

```text
850
```

ou, se necessário:

```text
850 | 50% de entrada | prazo 7 dias
```

O sistema associa essa resposta à Solicitação de Orçamento correta e a IA volta a conduzir a venda.

A IA pode então:

- apresentar o valor de forma natural;
- explicar condições aprovadas;
- tratar objeções permitidas;
- orientar pagamento;
- coletar dados finais;
- avançar para fechamento;
- pedir nova autorização se surgir uma condição não aprovada.

O proprietário não precisa conduzir toda a conversa apenas para informar preço.

---

## Regras anti-gargalo obrigatórias

### Contexto completo antes de chamar o ADM

O bot deve coletar as informações mínimas definidas no Playbook antes de abrir orçamento. O objetivo é evitar o proprietário virar coletor manual de dados.

### Correlação inequívoca

Cada orçamento possui identificador próprio. No primeiro MVP, decisões sensíveis de orçamento são executadas no Painel ADM sobre a Solicitação de Orçamento específica. Notificações externas podem alertar e direcionar o usuário para a pendência, mas não substituem a ação autenticada/autorizada no painel.

### Usuário autorizado

Estar cadastrado na empresa não basta. Aprovar/rejeitar orçamento exige `APROVAR_REJEITAR_ORCAMENTOS`; confirmar pagamento exige `APROVAR_PAGAMENTOS`. O proprietário possui a autoridade inicial do piloto e pode delegar essas capacidades por meio das permissões definidas em `docs/product/ACCESS-CONTROL.md`.

### Lock bot/humano

Se o atendimento estiver sob controle humano, nenhuma mensagem gerada pela IA pode ser enviada. A verificação deve acontecer antes do envio efetivo.

### Idempotência

Uma mesma mensagem/webhook não pode criar orçamento ou enviar proposta duas vezes.

### Mudança de escopo

Se o cliente mudar uma informação relevante depois da aprovação — quantidade, produto, material, dimensão, plano, datas etc. — o motor deve avaliar se o preço continua válido. Quando a regra não permitir decidir automaticamente, cria nova aprovação.

### Histórico de aprovação

Guardar quem aprovou, quando, valor e condições. Correções posteriores não apagam a versão anterior.

### Orçamentos pendentes

Toda solicitação precisa ser rastreável por status e horário para não depender da memória do ADM.

### Cliente informado

Ao encaminhar o orçamento para aprovação, o bot deve informar ao cliente de forma curta que está confirmando o valor. Não prometer tempo de resposta que a empresa não tenha aprovado.

### Janela do WhatsApp

O motor precisa respeitar as regras vigentes da WhatsApp Business Platform para mensagens dentro e fora da janela de atendimento, utilizando templates quando exigido.

---

## Estados conceituais mínimos

Ponytail: manter estados pequenos e separar conversa de orçamento.

### Conversa

- IA atendendo;
- aguardando decisão humana de orçamento;
- humano atendendo;
- encerrada.

### Orçamento

- pendente;
- aprovado;
- enviado;
- cancelado.

Os nomes técnicos finais podem ser definidos na implementação. O domínio deve preservar a distinção: **quem controla a conversa** não é a mesma coisa que **qual o estado do orçamento**.

---

## Configurações por empresa

O motor implementa a capacidade uma vez. O Playbook de cada empresa decide:

- quais serviços têm preço fixo aprovado;
- quais serviços exigem orçamento humano;
- quais dados são obrigatórios antes da solicitação;
- quais ADMs podem aprovar;
- qual canal o ADM usa;
- quais condições a IA pode apresentar sozinha;
- se desconto exige humano;
- quando orçamento perde validade;
- quais mudanças exigem nova aprovação;
- em quais situações a IA abre um Handoff;
- como a pendência do Handoff é resolvida.

Não criar código específico por cliente para isso.

---

## Regra para novos clientes

Durante a criação de qualquer Playbook Comercial, perguntar:

1. O preço é fixo ou depende de avaliação?
2. O bot pode informar algum preço sozinho?
3. Quais dados o vendedor humano precisa antes de calcular o valor?
4. Quem pode aprovar o orçamento?
5. Em quais casos o ADM precisa agir pelo card do CRM?
6. Quais condições de pagamento a IA pode informar sem nova autorização?
7. Desconto exige humano?
8. O que invalida um orçamento já aprovado?

Esse bloco passa a fazer parte do template padrão de onboarding comercial do Modelo Chat Bot.

---

## Fora do MVP

Não construir agora:

- motor genérico de cálculo de orçamento;
- regras financeiras complexas;
- aprovação em múltiplos níveis;
- filas/escalonamento corporativo sofisticado;
- workflow builder visual;
- roteamento entre vários departamentos;
- negociação automática de desconto sem regra explícita.

Adicionar somente quando empresas reais demonstrarem necessidade.
