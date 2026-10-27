## Summary

Implementa #276 conforme o plano aprovado em #277: configuradora por texto/áudio com `openai/gpt-6-luna` isolada da Eve, sete requisitos, correções, resumo, retomada e configurações avançadas preservadas.

```text
texto/áudio → transcrição editável → configuradora → proposta revisável
                                              → rascunho → confirmação OWNER → perfil
                                              → catálogo → confirmação OWNER → versão
```

Reutiliza simulador gratuito, teste com IA separado, catálogo, histórico e rollback. A configuradora não publica Playbook, altera Motor/Meta/modelo global ou envia WhatsApp.

## Evidence

- 310 testes aprovados na suíte completa, em 45 arquivos.
- E2E completo com saída zero: 60 aprovados diretamente e um cenário preexistente de scroll aprovado no retry. Cobertura desktop/mobile de conversa, gravação, transcrição editável, simulador, publicação, catálogo e rollback.
- Smoke real aprovado: Luna com schema validado e transcrição de WAV sintético pelo Gateway. Credencial somente em memória, sem dados de clientes ou publicação.
- Revisão independente dos patches encontrou um P2 no reset de propostas. Reproduzido em RED e corrigido; os sete E2E da configuradora passaram em seguida, incluindo a regressão de descarte sem alteração do catálogo publicado.
- Typecheck completo, lint, formatação, preflight, 10 Core Evals e 27 Client Evals aprovados. As 28 migrations passaram em banco local descartável.
- FORCE RLS com papel sem bypass, concorrência e OWNER revalidado após inferência. Testes HTTP comprovam Luna, JSON schema, limite de tokens e ausência de retry automático.
- Contratos e limites: `docs/engineering/MEU-ASSISTENTE-CONVERSACIONAL-276-VALIDATION.md`.

## Merge Danger

**Door:** two-way

Flag desativada por padrão, credenciais próprias e migration aditiva aplicada somente no PostgreSQL local descartável. Uma tabela por tenant mantém sessão exclusiva do OWNER e contadores persistentes separados do rascunho. Smoke real de Luna/transcrição aprovado; teste físico iOS/Android permanece para a ativação autorizada. Procedimento e rollback em `docs/engineering/MEU-ASSISTENTE-CONVERSACIONAL-276-ROLLOUT.md`.

**Blast Radius:** assistant

Áudio suporta WAV, WebM, Ogg/Opus e MP4 até 4 MB/120 s; MP3 fica fora deste release. Reservas limitam tentativas e não representam cobrança real. Custos não informados pelo provedor permanecem desconhecidos; medir faturamento antes de escalar.

**Dependências:** Zod 4.6.6 e Undici 7.30.1/8.12.2 corrigem os alertas altos da base. Auditoria passou sem supressões: cinco baixos, seis moderados, nenhum alto/crítico. Revisão independente não identificou bloqueadores no diff das dependências. Todos os gates remotos devem passar antes da integração.

Closes #276. Sem merge, deploy ou uso de Astra.
