# Corte Neon e homologação — 21/10/2026

Publicação explicitamente autorizada pelo usuário nesta tarefa.

- Release ativa: `20261021-d50abdc`; commit `d50abdcd9f8756d38798e9a2638d541f67cd8252`.
- CI aprovada: https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/39666882215
- Alterações: https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/257
- Destino: projeto Neon Free `Modelo-Chat-Bot`, branch `production`.
- Restauração independente em PostgreSQL descartável: aprovada, 27 tabelas e 23 migrations, às 20h13 UTC.
- Migrações verificadas novamente antes do corte. Builds do painel e da Eve concluídos.
- Às 20h18 UTC, `/health` e `/readiness` em https://pulso-api.dashblock.fun retornaram 200; https://pulsoadm.dashblock.fun retornou 200.
- Empresa ativa `Pulso - Homolog`, slug `pulso-homolog`; número do bot final 4656 vinculado exclusivamente a ela.
- Worker habilitado somente para o testador autorizado, final 7588. Nenhum número completo ou segredo foi incluído neste registro.
- Identidade do fundador verificada e login confirmado pelo usuário; administrador de plataforma sem concessão automática de OWNER.
- Playbook neutro `homolog-20261021` publicado; não reaproveita dados comerciais da Robinson nem autoriza vendas ou pagamentos.
- Teste real confirmado pelo usuário e comprovado em consulta somente leitura às 20h22 UTC: mensagem recebida às 20h21min02s, resposta em duas partes enviada às 20h21min24s e 20h21min26s, ambas `DELIVERED` pela Meta até 20h21min28s. Job com geração 1 processada, `send_state=SENT`, sem erro. Consulta restrita ao tenant e testador autorizado, sem divulgar conteúdo ou identificadores pessoais. O processamento não esperou o intervalo ocioso de 15 minutos.

## Operação e economia

Atualização automática do painel a cada 15 minutos, preservando carregamento inicial e ações explícitas. Worker ocioso também espera até 15 minutos; novos webhooks confirmados acordam o processamento imediatamente, sem aguardar o ciclo ocioso. Retentativas e leases continuam duráveis. Silêncio durante atendimento humano permanece inalterado. O painel pode ficar desatualizado entre atualizações; o processamento do bot não depende desse polling.

Isso reduz consultas ociosas, mas não comprova consumo mensal nem garante permanência no plano Free. Mensagens, autenticação, tarefas periódicas e verificações de saúde também podem consumir banco. Não foi alterado cadastro WABA, DNS ou modalidade de coexistência do aplicativo WhatsApp.

## Rollback preservado

Release anterior: `/home/ubuntu/pulso/releases/20261006-6c5624c`. Configuração privada anterior: `/home/ubuntu/.config/pulso/runtime.env.pre-neon-20261021-d50abdc`, permissões 600. Resultado remoto: `/tmp/pulso-cutover-d50abdc.json`. O publicador restaura configuração e symlink automaticamente se a prontidão local falhar. O banco anterior continua pausado pela quota; rollback de aplicação não remove essa limitação.

Auxiliares operacionais: `scripts/check-neon-foundation-restore.ts` e `scripts/publish-neon-homologation.ts`. Credenciais são fornecidas somente ao processo; configuração pessoal permanece fora do Git.
