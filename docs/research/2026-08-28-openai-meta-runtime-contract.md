# Pesquisa — contratos atuais OpenAI Responses e Meta outbound

Data: 28/08/2026
Escopo: Ticket #49 — decisão estruturada e resposta de texto.

## Fontes primárias

- OpenAI Structured Outputs: https://developers.openai.com/api/docs/guides/structured-outputs
- OpenAI Structured Outputs (Markdown): https://developers.openai.com/api/docs/guides/structured-outputs.md
- Meta WhatsApp Cloud API — Send Messages: https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages/
- Meta WhatsApp Cloud API — Messages reference: https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages/

## Findings usados na implementação

1. A OpenAI recomenda Structured Outputs para respostas que precisam obedecer a um JSON Schema.
2. Na Responses API, o formato estruturado é configurado em `text.format` com `type: json_schema`, `strict: true` e schema explícito.
3. Todos os campos do schema estrito devem ser obrigatórios; valores opcionais são representados com `null` quando necessário, e objetos precisam usar `additionalProperties: false`.
4. A documentação oficial recomenda o helper Zod do SDK JavaScript para evitar divergência entre tipo TypeScript/Zod e JSON Schema. Por isso o runtime usa o SDK oficial somente na fronteira OpenAI.
5. Refusals são um caso distinto do output estruturado normal e não devem virar ação de negócio.
6. A Meta envia texto por `POST https://graph.facebook.com/<API_VERSION>/<PHONE_NUMBER_ID>/messages` com `Authorization: Bearer`, `messaging_product: whatsapp`, destinatário e `type: text`.
7. A resposta aceita da Meta retorna um identificador `wamid...`; esse ID é persistido antes de considerar a geração concluída.
8. Não foi encontrado nas referências oficiais consultadas um mecanismo de idempotency key controlado pelo cliente para o envio de mensagens. Portanto o worker usa persistência local e política de segurança contra reenvio após um estado de envio ambíguo.

## Decisões mínimas do Ticket #49

- OpenAI: SDK oficial `openai` + `zodTextFormat`, sem abstração multi-provider.
- Meta outbound: `fetch` nativo, sem SDK adicional.
- Worker: job persistido no PostgreSQL, um por conversa, com coalescência curta e fixa de mensagens.
- Serialização: row lock/lease coordenados pelo PostgreSQL; nenhum Redis/broker.
- Saída inválida, refusal ou resposta que tente inventar preço não é enviada.
- Se um processo morrer antes do envio começar, o job pode ser retomado; se morrer depois que o envio fica em estado ambíguo, o runtime prefere não reenviar automaticamente para evitar mensagem duplicada.
