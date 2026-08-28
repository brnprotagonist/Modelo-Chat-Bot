# Fluxo de orçamento e handoff — Robinson & Robinson

Status: **APROVADO como aplicação do fluxo padrão do motor**
Data: 22/08/2026
Atualizado: 26/08/2026

> Esta empresa usa a capacidade genérica descrita em `docs/product/QUOTE-APPROVAL.md`. Este documento mantém somente o detalhamento e exemplos específicos da Robinson & Robinson.

## Regra de preço da Robinson & Robinson

Para esta empresa, **todos os valores usam orçamento humano**. Não existe preço fixo aprovado no Playbook da tapeçaria.

O humano pode aprovar dois tipos de valor:

1. **estimativa prévia**, baseada em fotos, vídeo, medidas, quantidade e localização;
2. **valor final**, normalmente confirmado depois da visita e das medidas corretas.

A IA nunca calcula nenhum dos dois. Ela apenas apresenta o que o ADM aprovou. A função genérica de preço fixo continua existindo no motor para outras empresas, mas fica desativada nesta configuração.

---

## Objetivo

O vendedor virtual atende normalmente até o momento em que o cliente pede um preço/orçamento concreto, por exemplo:

- “quanto fica para fazer?”;
- “qual o valor?”;
- “me passa o orçamento”;
- “quanto você cobra nesse sofá?”.

Nesse momento, a IA **não inventa nem calcula valor**. O sistema reúne o contexto do pedido e pede ao humano uma estimativa prévia ou um valor final.

## Recomendação

Usar um fluxo híbrido com duas ações possíveis para o proprietário:

1. **Informar somente o valor** — o proprietário abre a pendência no Painel ADM, informa valor/condições e escolhe enviar deixando a IA continuar a venda.
2. **Assumir a conversa** — o bot entra em modo humano e fica totalmente silencioso até a conversa ser devolvida para a IA.

As duas ações devem ser explícitas. Nunca tentar adivinhar se o proprietário quer apenas aprovar preço ou assumir definitivamente o atendimento.

---

## Fluxo A — proprietário informa o valor e o bot continua

### 1. Cliente pede orçamento

O bot verifica se já possui as informações mínimas necessárias para aquele serviço.

Exemplo para reforma de estofado:

- tipo de peça;
- quantidade;
- fotos de vários ângulos;
- vídeo quando possível;
- estado atual;
- material/cor desejados quando informados;
- medidas aproximadas;
- localização;
- prazo/urgência quando relevante;
- almofadas soltas, módulos e detalhes de costura quando existirem.

Se faltar algo essencial, o bot coleta antes de chamar o proprietário.

### 2. Criar Solicitação de Orçamento

O backend cria uma solicitação única, por exemplo `ORC-1042`, vinculada à conversa e ao cliente.

Ela deve registrar o que o cliente realmente informou, sem a IA completar lacunas por suposição.

Exemplo de resumo interno:

```text
🧾 ORC-1042 — NOVO ORÇAMENTO

Cliente: João
Serviço: reforma de sofá-cama
Quantidade: 1
Material desejado: courino cinza
Medida informada: 2,10 m
Local: Centro, Bertioga
Urgência: sem urgência informada
Fotos: 3

Observações do cliente:
“Quero manter o formato, mas trocar o revestimento porque está descascando.”
```

### 3. Notificar o ADM

A Solicitação de Orçamento aparece imediatamente como pendência no Painel ADM. Como ela bloqueia o avanço do cliente, o sistema também envia a notificação externa configurada para os usuários autorizados, seguindo a cadência aprovada: imediato, 3 minutos, 10 minutos e depois a cada 30 minutos enquanto continuar aberta.

A notificação externa serve para chamar atenção e abrir a pendência correta. A decisão sensível acontece no painel autenticado.

### 4. Decisão do proprietário

Na Solicitação de Orçamento específica, o usuário autorizado informa apenas o necessário para aquele caso, incluindo:

- tipo de aprovação: estimativa prévia ou valor final;
- valor;
- condições autorizadas;
- observação necessária para a IA comunicar corretamente.

O backend valida:

- se o usuário possui `APROVAR_REJEITAR_ORCAMENTOS`;
- se a solicitação está aberta e pertence ao tenant autorizado;
- se o orçamento ainda pode ser aprovado para aquele escopo;
- se os campos obrigatórios estão válidos.

Se a decisão estiver incompleta ou inválida, **não enviar ao cliente**; manter a pendência para correção.

### 5. Bot envia a proposta

O bot transforma a aprovação humana em uma mensagem natural para o cliente.

Exemplo conceitual:

```text
Consegui confirmar pra você 😊
Pelas fotos e informações que você mandou, o valor estimado fica em R$ 2.000.

Esse valor ainda depende da visita e das medidas finais. [margem e condições aprovadas, se houver]

Quer que eu já te explique como fazemos para dar andamento?
```

O valor sempre vem da aprovação humana. A IA apenas apresenta e conduz o próximo passo.

### 6. Bot retoma a venda

Após o orçamento ser enviado, a conversa retorna ao modo de IA e o bot pode:

- responder dúvidas sobre a proposta;
- lidar com objeções dentro das regras aprovadas;
- explicar pagamento;
- coletar dados necessários;
- tentar concluir o próximo passo comercial;
- chamar humano novamente quando necessário.

---

## Fluxo B — proprietário assume a conversa

Quando o orçamento ou negociação exigir conversa humana, o proprietário escolhe **Assumir conversa**.

Estado:

```text
AI_ACTIVE -> HUMAN_ACTIVE
```

Enquanto estiver em `HUMAN_ACTIVE`:

- a IA não envia respostas ao cliente;
- novas mensagens continuam sendo persistidas;
- o proprietário recebe as mensagens normalmente;
- o sistema mantém o contexto para eventual retorno à IA.

### Como o proprietário responde

No primeiro MVP, o atendimento humano usa a inbox do Painel ADM e o mesmo canal oficial da Cloud API. O painel é a fonte de verdade para assumir/devolver conversa e para registrar quem controla o atendimento.

**Coexistence** com o WhatsApp Business App não é dependência do MVP. Se a conta real for elegível e o recurso trouxer benefício operacional, ele pode ser avaliado depois sem alterar a regra central de `HUMAN_ACTIVE` nem a autorização do backend.

### Retorno ao bot

O retorno deve ser explícito:

```text
HUMAN_ACTIVE -> AI_ACTIVE
```

Recomendação de MVP: botão/ação interna **“Devolver ao bot”**.

Não usar uma palavra secreta enviada dentro da conversa com o cliente, pois ela seria visível para ele.

Também não retornar automaticamente para IA imediatamente após uma mensagem do proprietário: isso cria risco de humano e bot responderem juntos.

---

## Estados mínimos da conversa

Ponytail: não criar uma state machine enorme.

Para este fluxo, os estados mínimos são:

```text
AI_ACTIVE
QUOTE_PENDING
HUMAN_ACTIVE
CLOSED
```

A proposta/orçamento possui status próprio:

```text
PENDING
APPROVED
SENT
CANCELLED
```

Não misturar “estado da conversa” com “estado do orçamento”.

---

## Principais gargalos e como evitá-los

### 1. Dois orçamentos sendo confundidos

**Risco:** proprietário possui várias solicitações abertas e aplica um valor ao cliente errado.

**Proteção:** cada solicitação tem ID próprio e a decisão acontece dentro da pendência específica no Painel ADM, já vinculada a tenant, contato, oportunidade e conversa.

### 2. Bot chamar o proprietário antes de coletar dados suficientes

**Risco:** o ADM precisa voltar várias vezes perguntando foto, medida ou material.

**Proteção:** checklist mínimo por tipo de serviço antes de criar `QUOTE_PENDING`.

### 3. Cliente ficar esperando sem saber o que aconteceu

**Proteção:** assim que o orçamento for encaminhado internamente, o bot envia uma confirmação curta ao cliente de que está validando o valor.

Nunca prometer “já volto em 2 minutos” sem SLA real.

### 4. Proprietário demorar a responder

**Proteção:** registrar `requested_at`, manter a pendência visível e usar a cadência aprovada de alertas: imediato, 3 minutos, 10 minutos e depois a cada 30 minutos enquanto a ação continuar bloqueando o cliente.

O bot não promete ao cliente um SLA de orçamento que a empresa não tenha assumido. O piloto mede o tempo real antes de criar qualquer promessa operacional.

### 5. Bot e humano responderem ao mesmo tempo

**Proteção crítica:** lock por estado da conversa. Se `HUMAN_ACTIVE`, nenhuma resposta de IA pode sair.

A checagem ocorre imediatamente antes do envio, não apenas no início do processamento da mensagem.

### 6. Webhook duplicado gerar duas propostas

**Proteção:** idempotência por `message_id` da Meta e por solicitação de orçamento.

### 7. Cliente alterar o pedido depois que o preço foi calculado

Exemplo: orçamento era para courino e depois o cliente escolhe outro material.

**Proteção:** alteração material do escopo invalida/reabre a solicitação. O bot não reaproveita automaticamente o valor anterior.

### 8. ADM mandar valor incorreto

**Proteção:** registrar quem aprovou, horário, texto original e versão da proposta. Enquanto não foi enviada ao cliente, pode ser corrigida. Depois de enviada, nova alteração vira nova versão; nunca sobrescrever histórico.

### 9. Pessoa não autorizada tentar aprovar orçamento

**Proteção:** allowlist de números/usuários ADM. Só aprovação vinda de identidade autorizada é aceita.

### 10. Janela de 24 horas do WhatsApp

A Meta permite mensagens livres dentro da janela de atendimento aberta por mensagem do usuário. Fora dela, mensagens iniciadas pela empresa precisam usar template aprovado.

Isso afeta dois pontos:

- se o proprietário demorar mais de 24h para devolver o orçamento ao cliente;
- se o sistema quiser notificar o número do ADM pela Cloud API fora de uma janela aberta com ele.

Providência: prever templates de utilidade adequados para retomada de orçamento e, se o WhatsApp for usado como canal interno do ADM, para notificação quando necessário.

### 11. Mídia/fotos do pedido

As fotos que embasam o orçamento precisam ficar ligadas à solicitação. Não enviar apenas um resumo textual se o proprietário precisa olhar o estado real da peça.

No MVP, encaminhar/anexar as imagens essenciais junto ao resumo ou fornecer acesso seguro a elas.

### 12. Orçamento abandonado

Toda solicitação pendente precisa ter:

- responsável;
- data/hora de criação;
- último evento;
- status.

Assim é possível listar “orçamentos aguardando ADM” sem depender da memória do proprietário.

---

## Recomendação operacional final

### Padrão

Usar o **Fluxo A** para a maioria dos casos:

```text
bot coleta -> ADM informa valor -> bot apresenta -> bot continua venda
```

É o caminho que mais preserva o objetivo do produto de substituir o vendedor e reduz a carga manual do proprietário.

### Exceção

Usar o **Fluxo B** quando:

- cliente pede atendimento humano;
- negociação é especial;
- desconto precisa ser discutido;
- escopo está confuso;
- há reclamação/conflito;
- proprietário decide que quer conduzir pessoalmente.

Assim o humano entra apenas onde realmente agrega valor.

---

## Validade aprovada para a Robinson & Robinson

Estimativas e valores finais aprovados possuem validade padrão de **7 dias corridos** a partir da apresentação ao cliente.

```text
orçamento apresentado
→ válido por até 7 dias corridos se o escopo não mudar
→ venceu
→ valor vira histórico
→ bot solicita revalidação/atualização humana
→ somente depois apresenta novo valor/condições
```

Mudança relevante de material, quantidade, medida, estrutura ou serviço exige nova aprovação mesmo dentro dos 7 dias.

---

## Política aprovada de parcelamento e juros

No primeiro piloto, quantidade de parcelas e juros são sempre definidos por decisão humana para o orçamento específico. A IA não calcula juros e não promete condição de parcelamento.

```text
cliente pergunta parcelamento/juros
→ IA identifica a dúvida
→ solicita decisão humana
→ responsável informa condição exata aprovada
→ IA repassa exatamente parcelas/valores/juros aprovados
```

Condições aprovadas anteriormente não podem ser reutilizadas automaticamente em outro orçamento. A condição padrão permanece 50% de sinal e 50% na entrega, salvo aprovação humana diferente para o caso.

---

## Política aprovada de desconto

O primeiro piloto não possui desconto automático nem limite percentual pré-autorizado para a IA. Todo desconto é decisão humana caso a caso.

```text
cliente pede desconto
→ IA entende a objeção e reforça valor real
→ se desconto ainda for necessário, cria/usa decisão de orçamento
→ proprietário ou usuário com APROVAR_REJEITAR_ORCAMENTOS decide
→ IA comunica somente a condição aprovada
```

A IA não pode inventar margem, antecipar um percentual possível nem usar descontos anteriores como autorização para novos casos.

---

## Política aprovada de cancelamento após sinal

Depois que o sinal for pago, qualquer pedido de cancelamento exige decisão humana. O bot não pode prometer devolução, retenção ou percentual.

```text
cliente pede cancelamento após sinal
→ bot reconhece o pedido
→ cria/encaminha pendência para responsável autorizado
→ não promete resultado financeiro
→ humano avalia estágio do serviço, materiais e contexto
→ decisão humana é registrada
→ bot comunica somente a decisão aprovada, se a conversa ainda estiver sob IA
```

---

## Procedimento aprovado de garantia e retrabalho

A garantia de serviço comunicável pela IA é de **90 dias** para defeito de fabricação ou falha da execução da empresa.

```text
cliente relata problema
→ IA coleta identificação + descrição + fotos/vídeo quando útil
→ IA não admite culpa nem promete cobertura/reparo
→ encaminha para análise humana
→ responsável classifica causa e cobertura
→ se aprovado como garantia, humano define avaliação/retrabalho
→ IA comunica somente a decisão autorizada, se ainda estiver conduzindo a conversa
```

Casos fora dos 90 dias também podem ser analisados, mas sem promessa automática. Garantias de materiais dependem das condições do fabricante e nunca são inventadas pela IA.

---

## Identidade operacional aprovada para o piloto

- proprietário inicial: **Daniel Prado**;
- WhatsApp comercial: **+55 13 99732-4724**;
- contato pessoal para acesso/notificações internas: registrado em `OWNER-ACCESS.md` e proibido para exposição ao cliente.

---

## Decisões operacionais consolidadas para o piloto

1. **Tempo de resposta:** não existe SLA prometido ao cliente. A pendência gera alertas imediato, 3 minutos, 10 minutos e depois a cada 30 minutos; o tempo real será medido no piloto.
2. **Quote Ready:** não haverá questionário rígido por serviço no MVP. A IA deve obter tipo de peça, quantidade, evidência visual suficiente, medidas quando relevantes, localização e problema/objetivo; material, vídeo, urgência, uso e detalhes estruturais entram quando mudarem a capacidade de precificar. Se o ADM ainda não tiver contexto suficiente, a solicitação volta para coleta sem inventar dado.
3. **Canal de decisão:** aprovação/rejeição de orçamento e condições acontece no Painel ADM. Notificação externa apenas alerta e direciona para a pendência.
4. **Coexistence:** não é requisito nem bloqueio do MVP. Pode ser avaliado depois se a conta real for elegível.
5. **Mudança de escopo:** qualquer alteração que possa mudar preço, trabalho ou viabilidade — peça/quantidade, medidas, material, estrutura/reparo, acabamento, localização/logística ou outro componente precificado — invalida a aprovação anterior quando não houver regra expressa de preservação. Na dúvida, exigir nova aprovação humana.

---

## Base técnica consultada

### Meta / WhatsApp Business Platform

A coleção oficial da Meta no Postman documenta que:

- mensagens recebidas via webhook podem conter um `context` quando são resposta a uma mensagem anterior;
- esse contexto inclui o `id` da mensagem respondida;
- mensagens enviadas pela Cloud API possuem IDs próprios e seus estados `sent`, `delivered`, `read` e `failed` podem ser acompanhados por webhook;
- fora da janela de atendimento de 24 horas, mensagens iniciadas pela empresa precisam usar templates aprovados.

Referências:

- https://www.postman.com/meta/whatsapp-business-platform/folder/hysdhqs/context-object
- https://www.postman.com/meta/whatsapp-business-platform/folder/1dtuocp/messages-object
- https://www.postman.com/meta/whatsapp-business-platform/folder/tduohwq/webhook-payload-reference
- https://www.postman.com/meta/whatsapp-business-platform/folder/fuaee8l/statuses-object
- https://www.postman.com/meta/whatsapp-business-platform/request/o65u5m5/send-message-template-text

### Coexistence

O uso simultâneo do WhatsApp Business App e Cloud API pode depender de elegibilidade/onboarding específico. Para este projeto, Coexistence ficou explicitamente **fora das dependências do MVP**. A operação inicial usa Cloud API + Painel ADM; qualquer adoção futura precisa preservar o lock de conversa e a autorização do backend.
