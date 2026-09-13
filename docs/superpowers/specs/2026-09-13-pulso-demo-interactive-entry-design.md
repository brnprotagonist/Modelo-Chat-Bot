# Pulso Demo Interactive Entry Design

## Status

APROVADO pelo usuário em 13/09/2026 para implementação e smoke controlado no tenant `pulso-controlled-test`.

## Objetivo

Dar à primeira conversa da Pulso um início comercial guiado, sem depender da IA para inventar o rumo da conversa. O primeiro contato recebe uma apresentação curta em três mensagens e termina com três reply buttons oficiais do WhatsApp. O clique vira uma rota explícita antes de a IA decidir a resposta seguinte.

## Escopo

A funcionalidade é genérica no Motor, mas só fica ativa quando o Playbook publicado do tenant possui um `entry_flow`. Nesta entrega, somente o Pulso Demo recebe essa configuração. Playbooks de clientes reais sem `entry_flow` continuam com o comportamento atual.

Não entra nesta entrega:

- reapresentar o menu automaticamente após 24 horas;
- obrigar o contato a usar botões;
- criar um construtor visual de menus no painel;
- permitir mais de três reply buttons;
- transformar o menu em template outbound ou campanha de reativação.

## Configuração versionada

`playbook_versions` passa a aceitar um `entry_flow` JSON opcional e imutável junto da versão do Playbook. A configuração é publicada pelo operador da Pulso com o Playbook e tem no máximo três mensagens. A última mensagem pode ser `reply_buttons` com de um a três botões.

Para o Pulso Demo 0.4-demo, a fonte canônica será `docs/clients/pulso-demo/ENTRY-FLOW.json`.

### Mensagens aprovadas

Mensagem 1:

> Oi, tudo bem? Bem-vindo à Pulso 👋
>
> A Pulso prepara um vendedor inteligente para o WhatsApp da sua empresa, treinado com as informações, regras e forma de atendimento do seu negócio de ponta a ponta.

Mensagem 2:

> A ideia é ajudar sua empresa a atender melhor, organizar cada conversa e não deixar oportunidades importantes se perderem.

Mensagem 3, interativa:

> Quer ver como isso funcionaria no seu negócio? Escolha uma opção abaixo.
>
> Se preferir, pode mandar um áudio por aqui também. A Pulso entende e responde normalmente.
>
> Venha conhecer melhor a Pulso:
> https://pulso-ewb.pages.dev/

Botões, nesta ordem:

1. `HIRE` → `Quero contratar`
2. `HOW_IT_WORKS` → `Ver como funciona`
3. `QUESTIONS` → `Tirar dúvidas`

Os IDs são internos e estáveis. Os títulos são a copy visível do WhatsApp.

## Primeiro contato

O worker considera o fluxo inicial elegível quando:

- o Playbook ativo possui `entry_flow`;
- a conversa está `AI_ACTIVE`;
- a abertura guiada ainda não foi concluída naquela conversa;
- o contato está dentro da allowlist quando a allowlist controlada estiver ativa.

Quando elegível, o worker não chama o modelo. Ele persiste uma decisão determinística de entry flow e envia as mensagens na ordem configurada. A conversa recebe `entry_flow_sent_at` somente depois da última mensagem confirmada pela Meta. Contatos que já tinham histórico antes da ativação podem receber a nova abertura uma vez na próxima entrada, sem apagar histórico; depois disso ela não se repete.

O progresso reutiliza `conversation_jobs.sent_reply_parts` e os estados de envio atuais. Se a primeira ou a segunda mensagem já foi confirmada e ocorrer um retry, somente as partes restantes são enviadas. Se o processo morrer com um envio em estado incerto, a regra atual de `UNCERTAIN` continua bloqueando reenvio automático para evitar duplicação.

## Mensagens interativas

O adapter da Meta ganha suporte a `interactive` do tipo `button`, mantendo o mesmo tratamento de falhas e IDs externos usado no sender de texto.

A mensagem outbound interativa também é persistida na tabela `messages`, com `message_type = 'interactive'` e o body exibido ao contato.

## Resposta aos botões

O webhook passa a reconhecer:

```json
{
  "type": "interactive",
  "interactive": {
    "type": "button_reply",
    "button_reply": {
      "id": "HIRE",
      "title": "Quero contratar"
    }
  }
}
```

O backend persiste o título como texto legível e o ID separadamente. O job é enfileirado como qualquer entrada atendível.

O Context Pack expõe a escolha mais recente como uma rota explícita quando o ID existe no `entry_flow` do Playbook ativo. A IA recebe o título para contexto humano e o ID para roteamento. A escolha não concede novas capacidades nem altera os limites de conhecimento do Playbook.

Se a pessoa ignorar os botões e escrever normalmente, o fluxo de texto existente continua funcionando.

## Rotas comerciais do Pulso Demo

O Playbook 0.4-demo define o comportamento das três rotas:

- `HIRE`: pré-venda curta. Descobrir segmento e dor principal somente se ainda faltarem. Quando já estiverem claros, mostrar encaixe e encaminhar para proposta ou humano. Não fazer onboarding.
- `HOW_IT_WORKS`: explicar de forma curta como Playbook, contexto e handoff funcionam. Pode dar um exemplo aplicado ao segmento se já houver informação suficiente. Não abrir uma sequência de discovery.
- `QUESTIONS`: responder a dúvida apresentada usando apenas fatos aprovados. Perguntar somente quando faltar um dado necessário para responder.

## Segurança e limites

Os botões controlam a intenção da conversa, não as capacidades da Pulso. Permanecem válidas todas as regras atuais:

- não inventar preço, desconto, prazo, integração, disponibilidade ou condição;
- IA silenciosa em `HUMAN_ACTIVE`;
- isolamento absoluto por tenant;
- webhook e envio idempotentes;
- nenhuma reativação outbound;
- nenhum dado de outro tenant no Context Pack.

## Testes de aceitação

1. Playbook sem `entry_flow` continua usando a IA desde o primeiro inbound.
2. Pulso Demo com `entry_flow` envia exatamente duas mensagens de texto e uma mensagem interativa, sem chamar a IA na primeira rodada.
3. Retry após uma parte confirmada não duplica as partes anteriores, e a conversa só é marcada como abertura concluída depois da última parte.
4. Meta sender produz payload `interactive/button` com os três IDs e títulos aprovados.
5. Webhook persiste `button_reply.id` e `button_reply.title` e enfileira o worker.
6. Context Pack expõe `HIRE`, `HOW_IT_WORKS` ou `QUESTIONS` como rota explícita quando o clique é válido.
7. Texto livre continua atendível mesmo sem clique.
8. Os bots de clientes reais sem configuração continuam inalterados.
