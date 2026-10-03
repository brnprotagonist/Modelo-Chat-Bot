# Operacao do runtime Pulso na OCI

Os arquivos desta pasta descrevem a configuracao versionada do runtime de producao da Pulso na OCI gratuita.

O procedimento operacional vigente esta em `RUNBOOK.md`. Use-o para release, migration, readiness, rollback, restore drill e registro de alertas.

- `systemd/pulso-api.service`: inicia API + Eve a partir de `/home/ubuntu/pulso/current` e do arquivo privado `~/.config/pulso/runtime.env`.
- `systemd/pulso-panel.service`: serve o build do painel em `127.0.0.1:4173` a partir do release ativo.
- `systemd/pulso-dashblock-tunnel.service`: mantem o Cloudflare Tunnel `dashblock.fun` conectado e reinicia em caso de falha.
- `cloudflared/pulso-dashblock.yml`: envia `pulso-api.dashblock.fun` e `/api/*` do painel para a API local; a raiz de `pulsoadm.dashblock.fun` vai para o painel local em `127.0.0.1:4173`.

O Gate atual administra a OCI diretamente por SSH. O Gate antigo da OCI, seu watchdog e o antigo tunnel `araujo.pro` permanecem desativados.

Segredos, tokens e variaveis de ambiente reais nao pertencem ao repositorio. O release e copiado para `/home/ubuntu/pulso/releases/<release>` e o symlink `/home/ubuntu/pulso/current` identifica a versao ativa.
