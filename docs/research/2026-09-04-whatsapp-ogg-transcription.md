# Transcrição de voice notes OGG do WhatsApp no Vercel AI Gateway

Data: 04/09/2026

## Problema observado

No smoke real da Pulso, um voice note do WhatsApp chegou como `audio/ogg`, foi baixado da Meta e armazenado no B2, mas `openai/gpt-4o-mini-transcribe` via Vercel AI Gateway respondeu HTTP 400 antes da transcrição. Nenhum teste sintético autenticado foi executado para investigar.

## Causa

A documentação oficial atual da OpenAI lista como formatos aceitos para speech-to-text: `mp3`, `mp4`, `mpeg`, `mpga`, `m4a`, `wav` e `webm`. `ogg` não aparece nessa lista.

Fonte oficial: https://platform.openai.com/docs/guides/speech-to-text

A documentação oficial do Google Gemini lista `audio/ogg` e `audio/opus` entre os MIME types de áudio suportados.

Fonte oficial: https://ai.google.dev/gemini-api/docs/audio

O catálogo público oficial do Vercel AI Gateway lista `google/gemini-3.5-transcribe` como modelo de transcrição com suporte à especificação v4 usada pela rota REST da Pulso.

Fonte oficial: https://ai-gateway.vercel.sh/v1/models

A documentação oficial do Vercel confirma que a rota REST de transcrição é `POST /v4/ai/transcription-model`, com `ai-model-id` no header e áudio em base64 junto de `mediaType` no JSON. Portanto, o formato do request da Pulso estava correto.

Fonte oficial: https://vercel.com/docs/ai-gateway/modalities/speech-to-text

## Decisão

Usar `google/gemini-3.5-transcribe` como default de `AI_GATEWAY_TRANSCRIPTION_MODEL` para o fluxo de voice notes do WhatsApp. Isso evita adicionar transcodificação, ffmpeg ou outra dependência apenas para converter OGG.

O adapter continua genérico: se `AI_GATEWAY_TRANSCRIPTION_MODEL` for configurado explicitamente, o valor configurado continua prevalecendo.

## Regra de custo para validação

Não executar chamada autenticada de smoke ao AI Gateway. A próxima validação real deve acontecer apenas quando o usuário enviar um áudio pelo WhatsApp e esperar a resposta da Pulso.
