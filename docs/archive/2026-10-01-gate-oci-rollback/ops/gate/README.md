# Gate oficial no Windows; instalacao OCI preservada

O único Gate oficial está novamente no PC Windows, em `Documents/Codex/gate`. Em 01/10/2026, o proprietário solicitou o retorno por lentidão na OCI. O conector permanece `https://gate.dashblock.fun/mcp` com o mesmo issuer e identidade OAuth; autostart local restaurado. Na OCI, `gate-current.service`, `gate-current-tunnel.service` e `gate-current-health.timer` estão inactive/disabled. Arquivos da instalação OCI preservados para rollback. A Pulso permanece na OCI sem alteração de release ou serviços.

O procedimento e as evidências de migração abaixo são históricos. Nenhum Gate OCI deve ser iniciado enquanto Windows for o Gate oficial.

## Instalacao OCI — historico, atualmente desativada

Origem: instalação Windows `Documents/Codex/gate`, Python 3.12.14, launcher `start-local.ps1` → `run.ps1` → `start_services.py` → `src/mcp_gateway.py`. Dependências canônicas em `requirements.txt`. Cloudflare Tunnel atual, OAuth com senha verificada por Argon2, PKCE e JWT RS256; chave e clientes registrados preservados. O registro MCP de subservidores está vazio.

Foram transferidos por SSH: `src/`, `requirements.txt`, `VERSION`, catálogo de skills legível, `config/.env`, `config/mcp.json`, `config/mcp-local.json`, `data/oauth_clients.json`, `data/oauth_codes.json`, `data/oauth_private_key.pem` e `runtime/gate-tunnel.json`. O caminho de `MCP_SKILLS_ROOT` foi adaptado para Linux. Não foram transferidos venv/binários Windows, logs, credenciais GitHub ou estado do Gate OCI antigo. Dois diretórios de skills Windows (`github`, `playwriter`) não puderam ser lidos por acesso negado; não estão disponíveis na OCI. O skill-creator integrado vem do próprio `src/`. Há 50 SKILL.md na instalação OCI. Ferramentas que dependem de desktop/browser Windows não se tornam equivalentes Linux com esta migração.

Segredos e estado ficam somente na instalação privada, com arquivos 0600 e diretório 0700. Não colocar arquivos `.env`, PEM, credenciais de tunnel ou JSON OAuth em Git/Issues/PRs. Preservar a chave é obrigatório para o conector existente continuar aceitando seus tokens. Nenhuma senha/token deve aparecer em comandos ou logs.

Preparação do venv realizada com Python 3.12.3 da OCI:

```bash
~/.local/bin/uv venv --python /usr/bin/python3 ~/gate/.venv
~/.local/bin/uv pip install --python ~/gate/.venv/bin/python -r ~/gate/requirements.txt
~/.local/bin/uv pip check --python ~/gate/.venv/bin/python
```

Instalação dos arquivos operacionais deste repo, depois da transferência privada da configuração:

```bash
install -m 600 ops/cloudflared/gate-current.yml ~/gate/config/cloudflared.yml
install -m 644 ops/systemd/gate-current.service ~/.config/systemd/user/
install -m 644 ops/systemd/gate-current-tunnel.service ~/.config/systemd/user/
sudo loginctl enable-linger ubuntu
systemd-analyze --user verify ~/.config/systemd/user/gate-current{,-tunnel}.service
~/.local/bin/cloudflared tunnel --config ~/gate/config/cloudflared.yml ingress validate
systemctl --user daemon-reload
systemctl --user enable --now gate-current.service
```

Validar o MCP em loopback antes do cutover. Parar o tunnel Windows antes de iniciar `gate-current-tunnel.service`, para nunca distribuir comandos entre Windows e OCI. Depois:

```bash
systemctl --user enable --now gate-current-tunnel.service
```

A unidade principal usa o venv diretamente com o mesmo objeto FastMCP, OAuth, middlewares e rotas da instalação original. `start_services.py` era supervisor/instalador; systemd assume essa supervisão. O binding foi limitado a `127.0.0.1:8761`; o tunnel usa métricas em `127.0.0.1:20242`. As portas 3000/3002/4173 e métricas 20241 da Pulso permanecem livres de conflito. `Restart=always`, intervalo de 5 segundos e linger mantêm o serviço sem sessão SSH e após boot. O timer `gate-current-health.timer` verifica a resposta HTTP a cada 30 segundos; após duas falhas locais, reinicia somente o Gate. Uma parada intencional do operador é respeitada. Logs stdout/stderr vão ao journal; logs funcionais permanecem em `~/gate/logs`. CPUWeight=20 e MemoryHigh=512M dão preferência à Pulso sob disputa; MemoryHigh não é um limite rígido de memória.

## Operação e recovery

Executar na OCI como ubuntu (por SSH ou pelo próprio Gate):

```bash
systemctl --user status gate-current.service gate-current-tunnel.service --no-pager
systemctl --user start gate-current.service gate-current-tunnel.service
systemctl --user stop gate-current-tunnel.service gate-current.service
systemctl --user restart gate-current.service
systemctl --user restart gate-current-tunnel.service
journalctl --user -u gate-current.service -u gate-current-tunnel.service -n 100 --no-pager
journalctl --user -u gate-current.service -u gate-current-tunnel.service -f
loginctl show-user ubuntu -p Linger
```

Em falha de processo, systemd reinicia automaticamente. Se o MCP local responde mas o endpoint público falha, verificar primeiro a unidade do tunnel e `curl http://127.0.0.1:20242/ready`; reiniciar somente o tunnel do Gate. Não reiniciar API, Eve, painel, tunnel Pulso nem OCI para recuperar Gate.

Smoke autenticado, usando segredo privado e cliente OAuth já registrado sem imprimir credenciais:

```bash
~/gate/.venv/bin/python ~/gate/runtime/smoke.py --base-url http://127.0.0.1:8761
~/gate/.venv/bin/python ~/gate/runtime/smoke.py
```

O script verifica 401 sem token, login + PKCE, troca de token e executa `echo GATE_OK`, `pwd`, `uname -a` por MCP. Durante a instalação foi copiado para `~/gate/runtime/smoke.py`. Os comandos continuam retornando o formato de fila do Gate atual.

## Windows e rollback

O Gate local foi parado após validação pública, restart e recuperação automática. O atalho `Gate.lnk` saiu de `%APPDATA%/Microsoft/Windows/Start Menu/Programs/Startup` e foi preservado em `gate/runtime/autostart-backup/Gate.lnk.disabled`. Código, venv, configurações e dados locais continuam intactos.

Rollback exige primeiro executar `systemctl --user disable --now gate-current-health.timer gate-current-tunnel.service gate-current.service`, parando e desabilitando **ambas** as unidades OCI para manter um único Gate inclusive após reboot. Depois restaurar o atalho (renomeando para Gate.lnk) à pasta Startup e executar `start-local.ps1`. Como clientes OAuth podem mudar na OCI, sincronizar o estado privado necessário de volta por SSH antes de reativar Windows, sem publicar segredos. Não reativar o Gate antigo da OCI. Esta operação não faz deploy/release da Pulso, não faz merge e não usa GitHub Actions.

## Evidência em 01/10/2026 (America/Sao_Paulo)

- Unidades Gate: active/enabled; `Linger=yes`.
- OAuth signing key igual à origem (comparação SHA-256, sem exposição do valor).
- 74 pacotes compatíveis em `uv pip check`; units e ingress validados.
- Conector existente do ChatGPT, depois do Windows parado e SSH fechado: execução `exec_b5601e26be684879`, exit_code=0, em 00:46:50:

```text
GATE_OK
/home/ubuntu/gate
Linux vnic 7.0.0-1012-oracle ... aarch64 aarch64 aarch64 GNU/Linux
```

- Restart manual: PID 12796 → 13599, smoke público passou.
- Queda simulada somente no Gate com SIGKILL: PID 13599 → 13685, recuperação automática em aproximadamente 8 segundos, smoke público passou. `NRestarts=1` é desse teste e ficou estável; tunnel `NRestarts=0`. OCI não foi reiniciada.
- Amostra de 10 segundos em repouso: Gate 73,2 MiB / 0,138% de um núcleo; tunnel 17,1 MiB / 0,166%; total aproximadamente 90,3 MiB / 0,304%. OCI tinha aproximadamente 10,5 GiB disponíveis. Valores de cgroup incluem memória compartilhada/cache e variam com atividade; não são teste de carga.
- Pulso active: API PID 12113, painel 12115, tunnel 12114; PIDs estáveis desde baseline após linger, NRestarts=0. Health HTTP 200 `{"status":"ok"}`; readiness HTTP 200 `{"status":"ready","database":"ok"}`; painel HTTP 200; `/api/me` HTTP 401 sem sessão.
- A inspeção inicial encontrou `Linger=no`, serviços de usuário encerrados no logout e API 502 durante startup. Habilitar linger resolveu a dependência de sessão; nenhum restart/deploy manual da Pulso foi feito.
- Gate Windows sem listener 8761 e sem atalho ativo. Gate OCI antigo/tunnel compartilhado antigo não foram utilizados; `oci-shared-tunnel.service` permanece disabled.
- Validação observa persistência após logout e recuperações do processo; não comprova uptime futuro nem testa reboot completo da OCI.

## Correção de indisponibilidade em 01/10/2026, 14h (America/Sao_Paulo)

O processo continuava active, mas não atendia HTTP. O tunnel tinha quatro conexões prontas, enquanto o health local/publico expirava. Duas capturas de stack com py-spy identificaram uma thread segurando o GIL em `normalize_command`, `command_guard.py:95`: o regex permitia separadores dentro do trecho repetido de caminhos, causando backtracking exponencial num caminho longo sem executável reconhecido. O teste regressivo com um caminho benigno de 40 segmentos expirou em 3 segundos antes da correção.

Foi aplicada a correção mínima versionada em `patches/command-normalization.patch`, excluindo barras dos segmentos e preservando detecção de comandos destrutivos. Backup privado: `~/gate/src/command_guard.py.pre-regex-fix`. A instalação local Windows não foi modificada. Antes de iniciar um Gate recriado com o código original, aplicar o patch com verificação:

```bash
cd ~/gate
patch --dry-run -p1 < /caminho/do/repo/ops/gate/patches/command-normalization.patch
patch --backup --suffix=.pre-regex-fix -p1 < /caminho/do/repo/ops/gate/patches/command-normalization.patch
```

Se o patch já estiver aplicado, o dry-run falha em vez de reaplicar; verificar o diff antes de qualquer mudança. Quando atualizar o Gate, confirmar que o fix continua presente e executar os testes. Não desabilitar o guard para contornar este problema.

Instalar a recuperação de travamento:

```bash
install -m 600 /caminho/do/repo/ops/gate/check-health.sh ~/gate/runtime/check-health.sh
install -m 644 /caminho/do/repo/ops/systemd/gate-current-health.service ~/.config/systemd/user/
install -m 644 /caminho/do/repo/ops/systemd/gate-current-health.timer ~/.config/systemd/user/
bash -n ~/gate/runtime/check-health.sh
systemd-analyze --user verify ~/.config/systemd/user/gate-current-health.{service,timer}
systemctl --user daemon-reload
systemctl --user enable --now gate-current-health.timer
systemctl --user status gate-current-health.timer --no-pager
journalctl --user -u gate-current-health.service -n 30 --no-pager
```

`Restart=always` sozinho recupera quedas, mas não travamentos; o timer cobre falta de resposta HTTP. Seu serviço oneshot normalmente aparece inactive entre verificações: o timer deve estar active/enabled. A checagem respeita Gate deliberadamente parado e não altera tunnel/domínios/serviços da Pulso.

Validação: 59 testes do guard passaram (49 testes existentes + 10 regressões), incluindo detecção de comandos destrutivos com paths; syntax bash e units systemd validados; fluxo OAuth/PKCE/MCP público passou; o conector existente retornou GATE_OK, /home/ubuntu/gate e Linux aarch64 com exit_code=0 às 14:09:52. Uma pausa SIGSTOP controlada apenas no Gate validou a recuperação automática pelo timer; evidência fica no journal de gate-current-health.service.

## Retorno oficial ao Windows em 01/10/2026

Solicitação do proprietário: manter Gate no computador porque a experiência na OCI estava lenta. Foram desativados o timer de saúde, seu serviço de verificação e as duas unidades Gate/tunnel; nenhuma unidade Pulso foi parada ou reiniciada. Linger de ubuntu permanece habilitado para a Pulso.

O estado OAuth atual (`oauth_clients.json`, `oauth_codes.json`, `oauth_private_key.pem`) foi sincronizado privadamente da OCI para `gate/data` no Windows. Estado local anterior e `command_guard.py` foram copiados para um diretório privado `gate/runtime/windows-restore-<timestamp>` antes da alteração. Nenhum segredo foi versionado ou impresso. A correção do regex de paths foi aplicada também no Windows; os arquivos originais continuam no backup.

Autostart: o atalho salvo `gate/runtime/autostart-backup/Gate.lnk.disabled` foi copiado como `Gate.lnk` para `%APPDATA%/Microsoft/Windows/Start Menu/Programs/Startup`. O Gate foi iniciado imediatamente pelo mesmo `start-local.ps1`, em janela oculta, com logs em `gate/logs/autostart.log`. O túnel atual foi retomado pelo Windows depois de parar o túnel OCI, mantendo apenas um host servindo comandos.

Validação do retorno:

- Conector existente: `echo GATE_OK && cd && ver`, exit_code=0, saída `GATE_OK`, caminho `Documents/Codex/gate` e `Microsoft Windows [versão 10.0.26200.9457]`.
- Health Windows em 127.0.0.1:8761 HTTP 200 e health público em gate.dashblock.fun HTTP 200.
- 58 testes do guard/regressão passaram no Windows. Um teste POSIX de resolução de HOME foi excluído depois de confirmar a mesma falha no código original: Windows Path.home usa USERPROFILE. Ambos os códigos continuam negando a exclusão recursiva; não houve regressão causada pelo patch.
- Gate OCI + tunnel + timer inactive/disabled; nenhuma instalação removida.
- Pulso API/painel/tunnel active, mesmos PIDs 12113/12115/12114 e NRestarts=0; health/readiness/painel HTTP 200.

Para iniciar manualmente no Windows, executar `start-local.ps1` na instalação existente. Para logs, consultar `logs/autostart.log` e `logs/services/gateway.log`. O autostart atual acontece no login do usuário Windows. Gate agora depende do PC ligado, conectado e sem suspensão; a operação da Pulso continua independente do PC.
