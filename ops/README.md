# Operacao do backend Pulso na OCI

Os arquivos desta pasta descrevem a configuracao versionada do runtime de producao gratuito restaurado na issue #236.

- `systemd/pulso-api.service`: inicia API + Eve a partir de `/home/ubuntu/pulso/current` e do arquivo privado `~/.config/pulso/runtime.env`.
- `systemd/pulso-dashblock-tunnel.service`: mantem o Cloudflare Tunnel `dashblock.fun` conectado e reinicia em caso de falha.
- `cloudflared/pulso-dashblock.yml`: envia `pulso-api.dashblock.fun` e `/api/*` do painel para a API local; o restante de `pulsoadm.dashblock.fun` vem de `pulsoadm.pages.dev`.

O Gate atual administra a OCI diretamente por SSH. O Gate antigo da OCI, seu watchdog e o antigo tunnel `araujo.pro` permanecem desativados.

Segredos, tokens e variaveis de ambiente reais nao pertencem ao repositorio. O release e copiado para `/home/ubuntu/pulso/releases/<release>` e o symlink `/home/ubuntu/pulso/current` identifica a versao ativa.
