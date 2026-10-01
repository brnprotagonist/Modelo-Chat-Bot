# Operacao do runtime Pulso na OCI

Os arquivos desta pasta descrevem a configuracao versionada do runtime de producao da Pulso na OCI gratuita.

- `systemd/pulso-api.service`: inicia API + Eve a partir de `/home/ubuntu/pulso/current` e do arquivo privado `~/.config/pulso/runtime.env`.
- `systemd/pulso-panel.service`: serve o build do painel em `127.0.0.1:4173` a partir do release ativo.
- `systemd/pulso-dashblock-tunnel.service`: mantem o Cloudflare Tunnel `dashblock.fun` conectado e reinicia em caso de falha.
- `cloudflared/pulso-dashblock.yml`: envia `pulso-api.dashblock.fun` e `/api/*` do painel para a API local; a raiz de `pulsoadm.dashblock.fun` vai para o painel local em `127.0.0.1:4173`.

O Gate atual foi migrado do Windows para `/home/ubuntu/gate` na OCI, mantendo o conector e a identidade OAuth. As unidades `gate-current.service` e `gate-current-tunnel.service` mantem o Gate 24/7; veja [operacao e evidencias](gate/README.md). O Gate antigo da OCI, seu watchdog e o antigo tunnel `araujo.pro` permanecem desativados.

Segredos, tokens e variaveis de ambiente reais nao pertencem ao repositorio. O release e copiado para `/home/ubuntu/pulso/releases/<release>` e o symlink `/home/ubuntu/pulso/current` identifica a versao ativa.
