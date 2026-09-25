# Operação do backend Pulso na OCI

Os arquivos desta pasta descrevem a configuração versionada do runtime gratuito adotado na issue #197.

- `systemd/pulso-api.service`: inicia API + Eve a partir de `/home/ubuntu/pulso/current` e do arquivo privado `~/.config/pulso/runtime.env`.
- `systemd/oci-shared-tunnel.service`: mantém o Cloudflare Tunnel conectado e reinicia em caso de falha.
- `cloudflared/oci-shared.yml`: roteia os hostnames públicos aos serviços locais.

Segredos, tokens e variáveis de ambiente reais não pertencem ao repositório. O release é copiado para `/home/ubuntu/pulso/releases/<release>` e o symlink `/home/ubuntu/pulso/current` identifica a versão ativa.
