# Meu Assistente — publicação controlada em Pulso - Homolog (22/10/2026)

## Publicação e evidências
- Autorização humana explícita: “pode fazer”, após apresentação dos PRs e do plano de publicação.
- Repositório: `brnprotagonist/Modelo-Chat-Bot`; merges na ordem PR #257, #262, #264 e #268, com CI verde. Commit final de `main`: `81600766aa5b5600926bdc7b07757f1041e1f7a7`.
- Release nova: `/home/ubuntu/pulso/releases/20261022-8160076`, compilada na OCI com `pnpm install --frozen-lockfile --prefer-offline`, build web e Eve. `/home/ubuntu/pulso/current` atualizado atomicamente para a release nova. Release anterior mantida em `/home/ubuntu/pulso/releases/20261021-d50abdc`.
- Neon Free: antes da mudança, 23 migrations; após a mudança, 26 migrations conferidas pelo script oficial `scripts/release-migrate-and-check.ts` (adição de 0022, 0023 e 0024).
- Backup persistente do Neon: `/home/ubuntu/.config/pulso/backups/neon-before-assistant-20261022.dump`, criado com `pg_dump -Fc`, inspecionado com `pg_restore --list`, SHA-256 `4ec3d25fd60dede6d37066cd0927b26bc0f1f0bb88b172e14181bfd47ff59ba7`.
- Restauração independente: `scripts/backup-restore-drill.ts` executado contra PostgreSQL descartável, `passed`, 27 tabelas e 23 migrations verificadas antes do corte. Relatório privado `/home/ubuntu/.config/pulso/backups/restore-proof-20261022.json`. O contêiner descartável foi removido no fim.
- Configuração privada anterior preservada, com modo 600, em `/home/ubuntu/.config/pulso/backups/runtime.env.before-meu-assistente-20261022`.
- Proprietário: ao encontrar zero OWNERs no tenant `pulso-homolog`, foi conferido um único fundador com identidade/e-mail verificados e nenhuma membership ativa prévia. Vínculo `OWNER` criado exclusivamente no tenant de homologação com auditoria `HOMOLOGATION_OWNER_LINKED` e pós-condição de exatamente um OWNER. Nenhuma identidade, credencial ou telefone foi registrada neste documento.
- Flags publicadas: `ASSISTANT_DRAFT_ENABLED=true`, `ASSISTANT_SIMULATION_ENABLED=true`, `ASSISTANT_CATALOG_ENABLED=true`, `ASSISTANT_CATALOG_TENANT_SLUG=pulso-homolog`. A restrição por tenant do catálogo é explícita no backend e worker. As flags de draft/simulador são globais: no corte existia somente a empresa de homologação; reavaliar antes de provisionar outras empresas.
- Verificações públicas pela OCI: `/health` HTTP 200, `/readiness` HTTP 200, painel `pulsoadm.dashblock.fun` HTTP 200, `/api/settings/assistant` e `/api/settings/assistant/catalog` sem autenticação HTTP 401. Unidades `pulso-api`, `pulso-panel` e túnel ativas. Login exibido corretamente em navegador automatizado; o único 401 de console era `/api/me` sem sessão.
- Não houve envio de WhatsApp, publicação de preço de exemplo, alteração do Playbook base, troca de modelo, troca de WABA ou abertura da allowlist.

## Pendências de aceitação humana
- Fazer login como OWNER no painel `https://pulsoadm.dashblock.fun`, abrir **Meu Assistente**, conferir acesso e criar/confirmar um item real (por exemplo serviço e preço escolhido pelo próprio proprietário).
- Testar a prévia guiada sem créditos, depois, se desejado, o modo real com crédito controlado e perguntar pelo item no número de WhatsApp allowlisted.
- Verificar `GET/PUT` autenticados, versão, comportamento da Eve com preço aprovado e callback `DELIVERED` somente após teste explícito do usuário. Esses cenários não foram afirmados como confirmados pelo smoke não autenticado.

## Rollback
- O procedimento de corte possuía restauração automática do symlink e da configuração se o readiness falhasse. Em incidente posterior: desabilitar `ASSISTANT_CATALOG_ENABLED`, restaurar `runtime.env` do backup acima, retornar `current` à release `20261021-d50abdc` e reiniciar `pulso-api.service` e `pulso-panel.service`. Preservar migrations aditivas e snapshots; não eliminar tabelas ou restaurar dados indiscriminadamente.
- O dump do Neon acima permite restauração isolada, mas restaurar o banco de produção é uma decisão separada que exige conferência de diferenças e autorização, para não perder dados novos.
