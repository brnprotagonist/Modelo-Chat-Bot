# Validação da configuradora — Issue #276

Escopo: [Issue #276](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/276), conforme o plano aprovado no [PR #277](https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/277).

Base: `3c4ec76`, com publicação versionada de perfil, catálogo e simulador existentes. Implementação em `feat/assistant-configurator-276`.

## Contratos preservados

- A configuradora prepara propostas; salvar não publica.
- Perfil e catálogo continuam com confirmação humana, concorrência, histórico e rollback próprios.
- O modelo da configuradora é `openai/gpt-6-luna`; o modelo da Eve e o `AI_GATEWAY_MODEL` global não mudam.
- Texto e áudio do painel não são enviados ao WhatsApp. Transcrição é editável antes do envio à configuradora.
- Motor, Playbook ativo, Meta e dados de produção não fazem parte desta alteração.

## Ambiente de validação

PostgreSQL 18.4 local, escutando exclusivamente em `127.0.0.1:55432`, com bases exclusivas `pulso_276_test`, `pulso_276_e2e` e `pulso_276_eval`. Testes da API usam schemas isolados por arquivo. Não há acesso ao Neon de produção.

Baseline anterior à implementação: **20 testes aprovados** em `assistant-draft.test.ts` e `assistant-simulation.test.ts`.

`python scripts/validate-preflight.py`: aprovado. No Windows, `pnpm preflight` procura `python3`, que resolve para o atalho da Microsoft Store; o mesmo validador foi executado diretamente com o Python disponível.

`pnpm evals` com `EVAL_DATABASE_URL` local: saída zero, incluindo **27 Client Evals aprovados** e nenhum cenário reprovado. Os probes usam o runtime real com adaptadores de teste, sem inferência paga ou mensagens externas.

## Implementação

Conversa, correções naturais, resumo dos sete requisitos e retomada ficam separados do rascunho publicável. A resposta estruturada é validada por Zod; lacunas são derivadas no servidor. A empresa vem da sessão autenticada. Configurações avançadas, simulador determinístico, teste com IA separado, publicação e histórico existentes continuam disponíveis.

Uma única tabela nova, `assistant_configurator_sessions`, guarda uma linha por empresa: revisão, sessão, lease e contadores. É necessária porque o rascunho existente exige nome/objetivo completos e permite leitura por integrantes, enquanto a conversa incompleta deve ser exclusiva do OWNER. Não há nova tabela de catálogo ou perfil. RLS é ENABLE/FORCE; o backend revalida OWNER antes de persistir e devolver a resposta. A migration foi aplicada apenas a bases locais descartáveis.

Preços e itens sob orçamento são propostas, nunca publicação automática. Importar propostas apenas prepara o editor de catálogo, preservando sua confirmação, versão, auditoria e rollback. O catálogo atual usa BRL e as unidades já suportadas; outras moedas/unidades devem permanecer pendentes. Orientações não recebem preços. Fatos do negócio não viram Playbook nem prompt privilegiado.

Antes de publicar o perfil, o OWNER confirma o rascunho, o resumo e suas lacunas. O backend verifica a revisão da configuradora, inclusive dentro da transação de publicação. Salvar um rascunho incompleto continua permitido com campos explicitamente marcados PENDENTE; a conversa não pode publicar por si.

## Configuração e limites

As variáveis novas estão em `.env.example`. `ASSISTANT_CONFIGURATOR_ENABLED=false` é o padrão. Para ativar futuramente em ambiente autorizado, fornecer `ASSISTANT_CONFIGURATOR_API_KEY` e manter `ASSISTANT_CONFIGURATOR_MODEL=openai/gpt-6-luna`; o endpoint do Gateway e o transcriber têm variáveis próprias. Nenhuma chave da Eve é usada como fallback. Não houve ativação ou alteração de ambiente real.

- Texto: uma chamada por mensagem, sem polling, `maxRetries=0`, raciocínio baixo, saída máxima de 2.500 tokens, timeout de 30 segundos, mensagem de até 2.000 caracteres e histórico limitado.
- Cotas persistentes: uma chamada em andamento por empresa; intervalo mínimo de um segundo; até 40 tentativas por sessão, 100 mensagens e 10 transcrições por dia/empresa, sujeitas também ao orçamento reservado.
- Orçamento conservador de reservas: US$ 0,01 por tentativa de texto e US$ 0,05 por transcrição; máximo de US$ 0,25 reservado por dia/empresa. Falha ou reinício não restitui reservas. Reservas são um limite operacional de tentativas, **não um extrato de cobrança nem garantia do preço do provedor**.
- Uso: tokens de entrada/saída medidos pelo adaptador e custo estimado a partir das tarifas documentadas. Custos efetivamente faturados ficam indisponíveis (`null`) quando o provedor não os informa. Transcrições sem contagem de tokens são marcadas como não medidas; não se estima preço por minuto. Contadores sem conteúdo sobrevivem a reset/expiração.
- Áudio: WAV PCM/float, WebM, Ogg/Opus e MP4, até 4 MB e 120 segundos. Duração é conferida no contêiner pelo servidor; o valor do navegador não autoriza a chamada. MP3 não faz parte dos formatos deste release. Gravação é interrompida antes de dois minutos; microfone negado mantém anexo e texto disponíveis.
- Retenção: conversa expira após sete dias de inatividade. O worker de ciclo de vida existente remove conteúdo expirado em sua execução horária; acesso após expiração já devolve sessão vazia. Reset apaga mensagens sem zerar cotas/contadores. Áudio não é persistido, não entra em logs e o buffer é descartado após a transcrição.

Referências de tarifa, sem pressupor créditos disponíveis: [Luna no Gateway](https://vercel.com/ai-gateway/models/gpt-6-luna) e [Gemini Transcribe no Gateway](https://vercel.com/ai-gateway/models/gemini-3.5-transcribe). Estimativa não substitui medição faturada antes de escalar.

## Evidências

- Suíte completa com banco: **308 testes aprovados em 45 arquivos** antes dos dois últimos cenários adicionais de revisão/configuração.
- Revalidação final dos caminhos alterados: **37 testes aprovados**, incluindo os 17 novos testes, rascunho e simulador existentes.
- E2E em base limpa: **20 cenários desktop/mobile aprovados**, incluindo gravação WebM real no Chromium, transcrição por adaptador de teste, texto editável, microfone negado, conflitos, cotas, refresh, troca de conta, catálogo e histórico/rollback.
- Typecheck da API, web e database; lint; preflight e Core/Client Evals executados. Formatação e checks finais são registrados no PR.
- Testes do provedor interceptam HTTP e comprovam o modelo Luna, JSON schema, limite de tokens e ausência de retry automático. Não houve inferência paga nem envio externo.

Revisão independente dos patches identificou um P2: o reset da conversa deixava propostas de preço no componente pai. O E2E novo reproduziu a falha antes da correção. O callback de atualização da sessão agora invalida propostas antigas, sem alterar o catálogo editado/publicado. Após a correção, **sete E2E da configuradora passaram**, incluindo a regressão que confirma preços descartados e catálogo preservado. Os Core/Client Evals foram reexecutados na implementação final, com saída zero e 27 Client Evals aprovados.

## Revalidação final em 27/10/2026

- Suíte completa: **310 testes aprovados em 45 arquivos**; **10 Core Evals e 27 Client Evals aprovados**.
- E2E completo: saída zero, **60 cenários aprovados na primeira tentativa e um aprovado no retry**. O cenário preexistente de scroll do histórico (`panel.spec.ts:217`) apresentou intermitência. O teste antigo do simulador foi adaptado para abrir as configurações avançadas e selecionar a aba mobile.
- Typecheck completo, lint, formatação e preflight aprovados. `release:migrate-and-check` aprovou as **28 migrations** no PostgreSQL local descartável. Bases finais usam o prefixo `pulso_276_ready_`.
- Zod atualizado para 4.6.6; overrides de Undici preservam as versões principais em 7.30.1/8.12.2. `pnpm audit --prod --audit-level high` passou: cinco alertas baixos, seis moderados e nenhum alto/crítico. Revisão independente do diff não encontrou bloqueadores; auditoria não foi suprimida.
- Smoke real aprovado com `scripts/smoke-assistant-configurator.ts --from-clipboard`: `openai/gpt-6-luna`, resposta validada pelo schema, 895 tokens de entrada e 386 de saída; `google/gemini-3.5-transcribe`, WAV sintético de 3,89 segundos e transcrição recebida. Custos faturados não informados pelo provedor (`null`). Não houve acesso ao banco, Meta ou publicação nesse smoke. A chave autorizada foi copiada pelo Brave, consumida em memória e removida da área de transferência; nenhum segredo foi salvo no repositório.

## Limites para uma futura ativação

O procedimento de ativação, teste humano no painel e rollback está em `MEU-ASSISTENTE-CONVERSACIONAL-276-ROLLOUT.md`. Não houve gravação física em dispositivos iOS/Android. Conferir faturamento antes de escalar e aguardar todos os gates remotos do PR. Merge, deploy, configuração de credenciais em produção e migration em banco real permanecem fora desta entrega.
