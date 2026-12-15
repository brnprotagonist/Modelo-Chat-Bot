# Operação do runtime Pulso na OCI

A configuração de publicação auditada da issue #311 usa serviços do systemd do sistema:

- pulso-api.service: API e Eve como pulso-api, código root-owned em /opt/pulso/current, ambiente privado /etc/pulso/runtime.env, credencial PostgreSQL restrita e, quando a integração está ligada, /etc/pulso/google-calendar.env com GOOGLE_CALENDAR_CLIENT_ID e GOOGLE_CALENDAR_CLIENT_SECRET.
- pulso-panel.service: arquivos estáticos em127.0.0.1:4173, como pulso-panel, com o servidor fixado em /opt/pulso/ops-tools.
- pulso-backup.timer: backup externo diário às03:15America/Sao_Paulo; retenção7dias apenas no prefixo próprio. pulso-backup-monitor.timer verifica frescura e falhas a cada hora. Readiness degrada após26h ou falha; liveness continua separado.
- O Cloudflare Tunnel existente continua no serviço de usuário pulso-dashblock-tunnel.service, com a configuração privada atual. Não reinstalar a unidade histórica desta pasta durante o corte.
- O domínio canônico novo é `pulsozap.online`: landing em `/`, painel em `/painel/`, privacidade em `/privacidade/` e API/webhooks por caminho, tudo pelo mesmo túnel. Os hostnames `*.dashblock.fun` continuam como antes. Mapa, ordem de corte e consoles externos: [dominio-pulsozap](../docs/engineering/dominio-pulsozap.md).

A OCI e administrada diretamente por SSH. O servico antigo, seu watchdog e o antigo tunnel `araujo.pro` permanecem desativados.

## Monitoramento externo: use /health, nunca /readiness

- `/health` responde sem tocar no banco e é o único alvo de uptime check externo (UptimeRobot, ping, Cloudflare, watchdog).
- `/readiness` consulta o PostgreSQL. Um check externo nele acorda a compute do Neon a cada rodada e, com intervalo menor que 5 minutos, mantém a compute ligada o mês inteiro até estourar a franquia Free.
- `/readiness` continua existindo para a validação de release e para quem já aceita o custo de uma consulta ao banco; nunca para monitor de minuto em minuto.

A VM é compartilhada com serviços de terceiros. Nada pertencente a José, Sooscka/zeck, rsshub ou picoflux pode ser alterado, parado, removido ou reconfigurado: serviços, containers, diretórios, arquivos, cron/timers, túneis e credenciais desses donos ficam intocados. Todo deploy, limpeza ou migração deve confirmar antes que o alvo é da Pulso.

Código e Node/pnpm pertencem a root. API e painel não podem ler ambientes administrativos, usar sudo/Docker nem alterar artefatos. Somente o diretório local de dados do Eve é montado de /var/lib/pulso-api/eve-workflow como gravável.

A especificação e a sequência de validação ficam em [AUDIT-PRODUCTION-ROLLOUT](../docs/engineering/AUDIT-PRODUCTION-ROLLOUT.md). O procedimento versionado é scripts/publish-audit.py; preparação de chaves e configuração são separadas. A restauração real é verificada por scripts/verify-backup-recovery.py e scripts/verify-audit-database.ts.

Segredos nunca pertencem ao repositório. O material privado de recuperação está na pasta protegida do proprietário fora do host. As chaves públicas e fingerprints fixados ficam em ops/backup/. O registro de execução e o registro do wiki PM-20261110-ba4257f4 (Release ativa é 20261109-audit-ops-311) distinguem preparação de implantação concluída.

Rollback de aplicação usa a base auditada022fc07, com schema35 e papel restrito. O código legado5e5 e a identidade administrativa nunca são fallback automático.
