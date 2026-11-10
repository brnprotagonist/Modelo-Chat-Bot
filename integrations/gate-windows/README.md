# Ajustes locais do Gate no Windows

Fontes não secretas da instalação ativa em `~/gate`, preservadas para revisão e recuperação. Não são um instalador e não devem ser executadas diretamente nesta subpasta.

- `start-gate.ps1`: copiar para `~/gate/launcher/` se for necessário restaurar o launcher. Usa somente Cloudflare, mutex e até 12 tentativas de disponibilidade, com intervalo de 10 segundos.
- `run.ps1`: snapshot do launcher na raiz do Gate. O padrão local é Cloudflare; avisos nativos no stderr não substituem a avaliação do código de saída.
- `environment_config.py`: copiar para `~/gate/src/` ao restaurar o leitor de configuração. Aceita UTF-8 com BOM, comum no Windows.
- `test_environment_config_bom.py`: teste correspondente, em `~/gate/tests/`.
- `gate-sync.ps1`: versão local em `~/Projects/scripts/`; preserva entradas e usa junção de diretório quando o Windows não permite link simbólico sem elevação.

O código do Gate é de `spelcc/gate`; os ajustes são locais. Antes de atualizar o Gate, comparar estas correções com a nova versão para não sobrescrever melhorias upstream. Não copiar arquivos privados para o GitHub: `.env`, segredo/hash de acesso, dados OAuth, chaves, cert.pem e credenciais Cloudflare continuam apenas no computador.

A instrução operacional para assistentes está em `integrations/gate-plugin/skills/gate-operacao/SKILL.md`. O protocolo vigente é Gate e Codex, sem executores externos; o antigo documento de workflow deixou de ser instrução (registro do wiki PM-20261110-3c7a769f, Sem skills obrigatórias; AGENTS.md só com detalhes do projeto). A tarefa `Gate` inicia por VBScript oculto no login interativo, com atraso de um minuto, nível limitado e sem limite de duração. `Gate Restart` é independente.

Validação em 21/10/2026: saúde local/pública, OAuth PKCE, recusa sem autenticação, execução autenticada, descoberta/leitura das skills, screenshot e navegação em aba descartável. O teste Gate → Orca → OpenCode usou Run `run_76d2e187722e`, Task `task_f62225e6c759` e Dispatch `ctx_23c0d1458412`: resultado `succeeded`, recurso `released`, relatório devolvido pelo Gate. Nenhuma ação de produção foi executada.

O teste de orquestração acima é histórico e não autoriza retomar esse fluxo. As skills dedicadas `orchestration`, `pulso-orca-workflow` e `pulso-gate-executor` foram retiradas dos catálogos ativos. As demais skills e as credenciais foram preservadas. Login/reboot real do Windows não foi testado nesta validação.
