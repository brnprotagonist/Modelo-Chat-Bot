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
## Comparação de custo em 04/09/2026

O catálogo público do Vercel AI Gateway lista:

- `google/gemini-3.5-transcribe`: US$ 2,00 por 1 milhão de tokens de entrada de áudio e US$ 12,00 por 1 milhão de tokens de saída.
- `openai/gpt-4o-mini-transcribe`: US$ 1,25 por 1 milhão de tokens de entrada de áudio e US$ 5,00 por 1 milhão de tokens de saída.

Fonte oficial: https://ai-gateway.vercel.sh/v1/models

A documentação do Google informa 32 tokens de áudio por segundo, ou 1.920 tokens por minuto. Com o preço atual do Gateway, um minuto de áudio custa cerca de US$ 0,00384 apenas na entrada. A saída é cobrada à parte, de acordo com o tamanho da transcrição. Por exemplo, 200 tokens de texto acrescentam cerca de US$ 0,0024, totalizando aproximadamente US$ 0,00624 naquele exemplo.

O Gemini custa 60% a mais por token de áudio de entrada e 140% a mais por token de saída que `openai/gpt-4o-mini-transcribe`. A vantagem para a Pulso é operacional: Gemini aceita `audio/ogg` e `audio/opus` diretamente, enquanto a documentação atual da OpenAI não lista OGG entre os formatos aceitos. Isso evita uma etapa de transcodificação no backend.

Fonte oficial para tokenização e formatos do Gemini: https://ai.google.dev/gemini-api/docs/audio

Fonte oficial para formatos aceitos pela OpenAI: https://platform.openai.com/docs/guides/speech-to-text

## Projecao mensal para um cliente piloto

Cenario de referencia: 200 clientes entram em contato em 30 dias; 80 deles enviam audio; cada cliente com audio envia de 1 a 2 voice notes; cada voice note dura de 15 a 30 segundos.

A documentacao do Google informa 32 tokens de audio por segundo. Para estimar os tokens de saida da transcricao, foi usada uma aproximacao operacional de fala conversacional de cerca de 150 palavras por minuto e aproximadamente 1,3 token por palavra. Essa parte e uma estimativa, nao uma regra de faturamento do provedor.

Com os precos do Vercel AI Gateway em 04/09/2026, `google/gemini-3.5-transcribe` custa US$ 2,00 por 1 milhao de tokens de entrada de audio e US$ 12,00 por 1 milhao de tokens de saida.

| Cenario | Audios no mes | Duracao media | Transcricao estimada | Custo mensal estimado |
| --- | ---: | ---: | ---: | ---: |
| Baixo | 80 | 15 s | ~49 tokens/audio | US$ 0,12 |
| Provavel | 120 | 22,5 s | ~73 tokens/audio | US$ 0,28 |
| Alto | 160 | 30 s | ~98 tokens/audio | US$ 0,50 |

Mesmo usando um cenario de folga de 160 audios de 30 segundos e 150 tokens de transcricao por audio, o custo estimado fica em cerca de US$ 0,60 por mes. O valor em reais depende do cambio e deve ser tratado apenas como conversao de referencia.

Para a mesma carga, `openai/gpt-4o-mini-transcribe`, se aceitasse diretamente o formato recebido do WhatsApp, ficaria aproximadamente entre US$ 0,07 e US$ 0,27 por mes. A economia maxima neste volume seria de cerca de US$ 0,23 por mes, pequena diante da complexidade adicional de transcodificar OGG no backend.
