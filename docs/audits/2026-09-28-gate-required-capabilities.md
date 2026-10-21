# Provisionamento das capacidades essenciais do Gate atual

Data: 28/09/2026
Issue: #229

## Escopo

Preencher somente as cinco capacidades exigidas pelo fluxo atual do projeto, usando o Gate atual como fonte de verdade. Nenhuma configuracao de outro Gate foi importada ou restaurada.

## Estado validado

| Capacidade | Fonte / versao | Validacao |
| --- | --- | --- |
| `gate-usage` | skill local, copia canonica em `ops/gate-skills/gate-usage/` | descoberta pelo `skills_search` |
| `worktrunk` | `max-sixty/worktrunk` @ `ffbfcaf`; CLI `wt v0.80.0` | SHA256 do binario Windows `8cf52cbef86431403f558c483eaf23872dd1f8359356d8356bbc19d28cbbbb6e`; `wt list` passou no repositorio |
| `codex-handoff` | skill local, copia canonica em `ops/gate-skills/codex-handoff/`; Codex CLI `0.158.0` | autenticacao ChatGPT ativa; `codex exec -s read-only --ephemeral` retornou `CODEX_OK` sem modificar arquivos |
| `agent-browser` | `vercel-labs/agent-browser` @ `d01253d`; CLI `0.38.1` | abriu `https://example.com`, leu o titulo e encerrou a sessao; reutiliza o Chrome for Testing ja presente no Gate |
| `unslop` | `udecode/dotai` @ `e4bc2af` | `audit-prose.test.mjs`: 7/7 testes passaram |

As cinco skills aparecem no indice do Gate atual: `gate-usage`, `worktrunk`, `codex-handoff`, `agent-browser` e `unslop`.

## Decisoes de configuracao

- O Worktrunk foi instalado no runtime local do Gate e agora `wt` resolve para o binario do Worktrunk antes do `wt.exe` do Windows Terminal.
- Agent Browser e Codex foram instalados no runtime local do Gate, sem alterar o npm global do Windows.
- O wrapper do Agent Browser reutiliza o Chrome for Testing ja instalado no Gate, evitando um segundo download de navegador.
- O `codex-handoff` usa Codex somente em sandbox `read-only` e thread efemera para planejamento, investigacao ou revisao independente.
- `config/mcp-local.json` nao foi alterado. Nenhum servidor MCP adicional foi necessario para completar estas cinco capacidades.
- Nenhum segredo foi gravado no repositorio.

## Fontes preservadas no Gate

As copias de origem ficam em `data/skill-sources/` no Gate atual para rastreabilidade e atualizacao controlada:

- `agent-browser`
- `worktrunk`
- `dotai`

As duas skills sem upstream equivalente confiavel possuem copia versionada neste repositorio em `ops/gate-skills/`.
