## Summary

Implementa #276 conforme o plano aprovado em #277: configuradora por texto/áudio com `openai/gpt-6-luna` isolada da Eve, sete requisitos, correções, resumo, retomada e configurações avançadas preservadas.

```text
texto/áudio → transcrição editável → configuradora → proposta revisável
                                              → rascunho → confirmação OWNER → perfil
                                              → catálogo → confirmação OWNER → versão
```

Reutiliza simulador gratuito, teste com IA separado, catálogo, histórico e rollback. A configuradora não publica Playbook, altera Motor/Meta/modelo global ou envia WhatsApp.

## Evidence

- 308 testes aprovados na suíte completa; revalidação final com 37 testes focados aprovados, incluindo 17 novos.
- 20 E2E desktop/mobile aprovados: conversa/correção/refresh, conflitos/cotas, microfone negado, WAV, gravação WebM no Chromium, transcrição editável, isolamento entre contas, catálogo e histórico/rollback.
- Revisão independente dos patches encontrou um P2 no reset de propostas. Reproduzido em RED e corrigido; os sete E2E da configuradora passaram em seguida, incluindo a regressão de descarte sem alteração do catálogo publicado.
- Typecheck completo, lint, formatação, preflight e Core/Client Evals aprovados; 27 Client Evals sem falhas.
- FORCE RLS com papel sem bypass, concorrência e OWNER revalidado após inferência. Testes HTTP comprovam Luna, JSON schema, limite de tokens e ausência de retry automático.
- Contratos e limites: `docs/engineering/MEU-ASSISTENTE-CONVERSACIONAL-276-VALIDATION.md`.

## Merge Danger

**Door:** two-way

Flag desativada por padrão, credenciais próprias e migration aditiva aplicada somente no PostgreSQL local descartável. Uma tabela por tenant mantém sessão exclusiva do OWNER e contadores persistentes separados do rascunho. Antes da ativação autorizada, conferir migration, credenciais e smoke real de Luna/transcrição. Não houve smoke pago nem teste físico iOS/Android.

**Blast Radius:** assistant

Áudio suporta WAV, WebM, Ogg/Opus e MP4 até 4 MB/120 s; MP3 fica fora deste release. Reservas limitam tentativas e não representam cobrança real. Custos não informados pelo provedor permanecem desconhecidos; medir faturamento antes de escalar.

**Bloqueio de CI:** `pnpm audit --prod --audit-level high` falha por três alertas altos já presentes na base: [Zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) e [Undici 7/8](https://github.com/advisories/GHSA-xjj6-f33q-929c). Lockfile e manifests estão inalterados contra `origin/main`. Preflight remoto aprovado; a auditoria não foi suprimida. O PR permanece em rascunho até corrigir dependências e concluir CI.

Closes #276. Sem merge, deploy ou uso de Astra.
