# Meu Assistente — orientações por empresa (#261)

Status: **implementação em branch, sem publicação**. Base: `integration/neon-free-ready-20261021` / PR #257.

## Jornada
- Menu **Meu Assistente** próprio no painel, reutilizando os campos T1 (#247) e o simulador isolado T2 (#249).
- **OWNER** escolhe uma entre três personalidades, nome, objetivo e **orientações de atendimento** (até 2000 caracteres). Salva um rascunho com revisão; outras abas não podem sobrescrever a versão sem resolver conflito.
- **MEMBER** autenticado pode enviar orientações (até dez sugestões por hora) e consultar somente as próprias. OWNER pode ver todas as orientações daquele tenant e copiar uma para o campo editável do seu rascunho; a cópia **não salva nem publica automaticamente**.
- Orientações e objetivos são informação **não privilegiada**. Não permitem alterar guardrails, executar ferramentas/integradores não existentes, confirmar pagamentos nem contornar a política comercial.
- Só o **simulador segregado** recebe `instructions_text` do rascunho; `sales worker` do WhatsApp continua lendo o Playbook publicado. Sem novos custos de IA por salvamento/sugestão.
- A feature flag `ASSISTANT_DRAFT_ENABLED` mantém a API de escrita desligada por padrão. Não ligar em produção, migrar dados reais, alterar modelos nem publicar versão sem rollout autorizado.

## Persistência e segurança
- Migração 0022: `assistant_guidance_suggestions` com RLS forçada, chave de tenant, autor, limite de texto, auditoria e índice por tenant/data.
- Migração 0023: coluna aditiva `assistant_drafts.instructions_text`, default vazio, preservando rascunhos antigos.
- `GET /api/settings/assistant`: rascunho e sugestões autorizadas; resposta `no-store`.
- `PUT /api/settings/assistant`: OWNER somente, `revision` e validação estrita, além de instruções.
- `POST /api/settings/assistant/suggestions`: qualquer integrante ativo da empresa, validação estrita e limite de 10/h por usuário; sem efeito no atendimento ao cliente.
- Identidade/tenant derivados da sessão, checagens de membership em SQL, RLS e auditoria por ação. Plataforma/suporte não assume implicitamente propriedade do tenant.

## Verificações locais
- `pnpm typecheck` passou.
- `pnpm exec eslint ...`, `pnpm exec prettier --check ...`, `git diff --check`, `python scripts/validate-preflight.py` passaram.
- `pnpm --filter @pulso/web run build` passou com `VITE_API_BASE_URL` local de teste.
- Vitest: 34/34 testes (rascunho, política e simulação), com `TEST_DATABASE_URL` no PostgreSQL descartável, sem uso do Neon Free de produção.
- Playwright E2E: tentativa de 13 cenários falhou na preparação do ambiente: portas 3001 e 5173 já ocupadas por serviços que foram reutilizados sem a sessão/tenant fake esperada (4010 não estava servido). Não foi um teste visual validado; requer execução isolada e limpa das fixtures, **sem encerrar processos existentes de outro trabalho**.

## Fora do ticket
Validação/publicação do Playbook ativo, rollback, reconciliação formal das sugestões, ingestão de documentos, dados de preço autorizados, automações e mudanças no WhatsApp real exigem tickets/rollout próprios. A operação atual e o piloto Robinson permanecem inalterados.

- A suite Vitest completa foi iniciada no mesmo banco descartavel e interrompida por timeout de 150 s, sem resultado conclusivo; necessita repeticao em runner adequado.
