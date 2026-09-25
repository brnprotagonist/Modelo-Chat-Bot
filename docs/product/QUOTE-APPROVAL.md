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
   │                    ┌────────┴────────┐
   │                    │                 │
   │              informar valor    assumir conversa
   │                    │                 │
   │              bot apresenta      IA silenciada
   │                    │                 │
   └───────────────> bot continua    humano atende
                         venda             │
                                          ↓
                                    devolver ao bot
                                          ↓
                                     IA continua
```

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

O proprietário não precisa assumir toda a conversa apenas para informar preço.

---

## Ação B — ADM assume a conversa

Quando a situação exigir negociação humana, o ADM pode escolher **Assumir conversa**.

Nesse momento:

- a IA fica totalmente silenciosa para aquele cliente;
- mensagens continuam sendo registradas;
- o humano conversa com o cliente pelo canal habilitado;
- o contexto continua sendo preservado;
- a IA volta após **Devolver ao bot** ou, em takeover manual, após 15 minutos sem resposta do proprietário; cada resposta humana reinicia essa janela; handoffs definitivos/terminais não usam esse timeout.

Nunca permitir que IA e humano respondam simultaneamente.

---

## Quando usar cada caminho

### Informar somente o valor

Preferir quando:

- o pedido está claro;
- o proprietário só precisa precificar;
- não existe negociação especial;
- o bot consegue continuar normalmente depois do valor.

### Assumir conversa

Preferir quando:

- cliente pede explicitamente um humano;
- existe reclamação/conflito;
- há negociação especial;
- desconto depende de conversa;
- escopo está ambíguo;
- contrato/condição é excepcional;
- proprietário decide conduzir pessoalmente.

---

## Regras anti-gargalo obrigatórias

### Contexto completo antes de chamar o ADM

O bot deve coletar as informações mínimas definidas no Playbook antes de abrir orçamento. O objetivo é evitar o proprietário virar coletor manual de dados.

### Correlação inequívoca

Cada orçamento possui identificador próprio. No primeiro MVP, decisões sensíveis de orçamento são executadas no Painel ADM sobre a Solicitação de Orçamento específica. Notificações externas podem alertar e direcionar o usuário para a pendência, mas não substituem a ação autenticada/autorizada no painel.

### Usuário autorizado

Estar cadastrado na empresa não basta. Aprovar/rejeitar orçamento exige `APROVAR_REJEITAR_ORCAMENTOS`; assumir conversa exige `ASSUMIR_CHAT`. O proprietário possui a autoridade inicial do piloto e pode delegar essas capacidades por meio das permissões definidas em `docs/product/ACCESS-CONTROL.md`.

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
- em quais situações o humano deve assumir a conversa;
- como a conversa volta para a IA.

Não criar código específico por cliente para isso.

---

## Regra para novos clientes

Durante a criação de qualquer Playbook Comercial, perguntar:

1. O preço é fixo ou depende de avaliação?
2. O bot pode informar algum preço sozinho?
3. Quais dados o vendedor humano precisa antes de calcular o valor?
4. Quem pode aprovar o orçamento?
5. O ADM quer apenas informar preço ou assumir a conversa em determinados casos?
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
