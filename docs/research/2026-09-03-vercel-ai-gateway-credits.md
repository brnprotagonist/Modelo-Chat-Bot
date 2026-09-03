# Vercel AI Gateway como saldo de IA da Pulso

Data: 03/09/2026

Status: pesquisa concluída; adaptação do runtime implementada no candidato integrado, ainda sem chamada real ao Gateway.

## Pergunta

A Pulso pode usar créditos existentes do Vercel AI Gateway no lugar de comprar créditos diretamente na OpenAI para o smoke e o início do piloto?

## Conclusão

Sim. O Vercel AI Gateway aceita uma `AI_GATEWAY_API_KEY`, debita o custo das requisições do saldo de AI Gateway Credits da equipe Vercel e oferece modelos OpenAI, entre outros, por uma API compatível. O Gateway suporta a OpenAI Responses API, structured outputs, imagens e arquivos, que cobrem o Motor comercial e a interpretação de mídia atuais da Pulso.

A transcrição também é suportada, mas não pela rota OpenAI `audio.transcriptions` que o código atual usa. No Gateway, a transcrição REST usa `POST https://ai-gateway.vercel.sh/v4/ai/transcription-model`, com o modelo no header `ai-model-id`. Portanto, a troca completa exige uma pequena adaptação específica para áudio.

## Como os créditos são consumidos

- A chave autentica a Pulso no AI Gateway; não é uma chave de provedor OpenAI.
- Cada chamada é cobrada do saldo de AI Gateway Credits da equipe dona da chave.
- O custo depende do modelo, provider selecionado e quantidade de tokens ou modalidade processada.
- A Vercel declara zero markup sobre tokens, usando como base o preço de lista do provedor.
- `GET /v1/credits` permite consultar saldo restante e gasto acumulado.
- É possível colocar budget por API key, equipe, projeto ou usuário para limitar gasto.
- Saldo zerado retorna HTTP `402`; budget atingido também bloqueia novas requisições.

Fontes oficiais:

- https://vercel.com/docs/ai-gateway
- https://vercel.com/docs/ai-gateway/getting-started
- https://vercel.com/docs/ai-gateway/pricing
- https://vercel.com/docs/ai-gateway/observability-and-spend/usage
- https://vercel.com/docs/ai-gateway/authentication-and-byok/api-keys

## Compatibilidade com a Pulso

### Motor comercial

O Motor atual usa o SDK oficial `openai` com `client.responses.parse()` e JSON Schema via `text.format`.

O AI Gateway suporta a OpenAI Responses API em:

```text
https://ai-gateway.vercel.sh/v1
```

A documentação oficial orienta apontar o SDK OpenAI para essa `baseURL`. Structured outputs com `text.format` também são suportados. Portanto, o Motor pode manter o SDK e o schema atuais, trocando autenticação, base URL e slug do modelo.

Fontes:

- https://vercel.com/docs/ai-gateway/sdks-and-apis/responses
- https://vercel.com/docs/ai-gateway/sdks-and-apis/responses/structured-outputs

### Imagem e PDF

A interpretação atual envia imagem ou arquivo pela Responses API. O AI Gateway documenta suporte a images/file attachments na Responses API. A mesma conexão do Motor pode ser usada para essa parte.

Fonte:

- https://vercel.com/docs/ai-gateway/sdks-and-apis/responses

### Áudio

O código atual chama:

```text
OpenAI SDK -> audio.transcriptions.create()
```

Esse caminho não deve ser simplesmente redirecionado para `/v1`, porque a interface documentada do AI Gateway para transcrição usa:

```text
POST https://ai-gateway.vercel.sh/v4/ai/transcription-model
Authorization: Bearer <AI_GATEWAY_API_KEY>
ai-model-id: openai/gpt-4o-mini-transcribe
```

O payload leva o áudio em base64 e `mediaType`. Como a Pulso já usa `fetch`, a menor implementação é trocar somente o trecho de transcrição por essa chamada REST, sem adicionar o AI SDK da Vercel como nova dependência.

Fonte:

- https://vercel.com/docs/ai-gateway/modalities/speech-to-text

## Modelos relevantes confirmados no catálogo em 03/09/2026

### Motor e análise de mídia

`openai/gpt-5.6-luna` está disponível no catálogo do AI Gateway e é apropriado como primeira opção de custo baixo para os testes da Pulso.

Preço listado no catálogo no momento da pesquisa:

- input: US$ 0,20 por 1 milhão de tokens;
- output: US$ 1,20 por 1 milhão de tokens;
- cached input read: US$ 0,02 por 1 milhão de tokens.

O modelo suporta reasoning, file input, vision e tool use.

`openai/gpt-5.6-sol` também está disponível, mas custa mais e não é necessário para o primeiro smoke comercial.

### Transcrição

`openai/gpt-4o-mini-transcribe` está disponível no AI Gateway. Também existem `openai/gpt-4o-transcribe` e `openai/whisper-1`.

Fonte de catálogo ao vivo:

- https://ai-gateway.vercel.sh/v1/models

## Alteração mínima recomendada no projeto

Não reutilizar o nome `OPENAI_API_KEY` para uma chave da Vercel. Isso esconderia a origem da credencial e facilitaria configuração errada no futuro.

Adicionar ao runtime:

```text
AI_GATEWAY_API_KEY
AI_GATEWAY_BASE_URL=https://ai-gateway.vercel.sh/v1
AI_GATEWAY_MODEL=openai/gpt-5.6-luna
AI_GATEWAY_TRANSCRIPTION_MODEL=openai/gpt-4o-mini-transcribe
```

A implementação mínima é:

1. Motor e análise de imagem/PDF continuam usando o pacote `openai`, com `apiKey=AI_GATEWAY_API_KEY` e `baseURL=AI_GATEWAY_BASE_URL`.
2. Áudio usa `fetch` direto para `/v4/ai/transcription-model` com a mesma chave.
3. Manter `SALES_WORKER_ENABLED=false` durante configuração.
4. Primeiro consultar `/v1/credits` e executar uma chamada estruturada de smoke sem WhatsApp.
5. Depois habilitar o worker temporariamente e repetir o fluxo real do número de teste Meta.

## Segurança e custo

Criar uma API key exclusiva para a Pulso, por exemplo `pulso-controlled`, e configurar um budget pequeno no AI Gateway para o primeiro smoke. Não colocar a chave no GitHub nem no chat; salvar somente no Railway.

Essa abordagem permite usar os créditos Vercel já existentes sem comprar saldo diretamente na OpenAI agora. Se no futuro a Pulso decidir chamar a OpenAI diretamente, o adapter pode voltar ao endpoint OpenAI sem alterar o domínio comercial do Motor.


## Proteção de custo no smoke controlado

O candidato integrado adiciona `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON`. Quando configurada, o sales worker carrega apenas o contexto mínimo do job e compara `whatsapp_user_id` antes de processar mídia ou chamar o modelo. Um contato fora da allowlist é finalizado sem envio e sem chamada ao AI Gateway.

O check `pnpm onboarding:check conversation` exige essa allowlist. O `smoke` completo usa o conjunto normal de provedores e continua exigindo as notificações externas Meta. Nenhum teste automatizado deste adapter usa a chave real; o teste de transcrição substitui `fetch` por mock.
