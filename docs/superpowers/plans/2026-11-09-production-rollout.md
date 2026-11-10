# Plano: implantação auditada e backup recuperável

Spec: docs/engineering/AUDIT-PRODUCTION-ROLLOUT.md. Issue #311. Base022fc07. Executor principal único; revisão auxiliar independente. CoexistênciaSTANDBY.

### Task1 — Backup, integridade e estado operacional

Files: apps/api/src/ops/backup.ts,backup-cli.ts,backup-health.ts; apps/api/tests/backup-operations.test.ts; apps/api/src/app.ts,server.ts,config/env.ts; ops/systemd/pulso-backup.service,timer e monitor; documentação.

Interface: snapshotPG+manifesto consistentes; armazenamentoS3 cifradoGPG; confirmaçãoHEAD/GET; retenção exata7dias; estado atômico sem segredos, healthcheck26h. Processo privilegiado separado, chave privada offhost.

- [x] TestesRED de status vencido/corrompido, upload/verificação falha, retenção fora do prefixo e preservação da última cópia.
- [x] Implementar contrato com SDK e ferramentas existentes, sem nova dependência.
- [x] Provar backup criptografado e recuperação isolada com chave offhost; registrarRTO.

### Task2 — Processos e servidor estático isolados

Files: apps/web/static-server.mjs,apps/web/tests/static-server.test.ts; ops/systemd/pulso-api.service,pulso-panel.service; scripts/publish-audit.py.

Interface: artefatos/toolchainroot-owned/opt/pulso, usuários pulso-api/pulso-panel, ambientes separados; servidorGET/HEADdist sem travessia, fallbackSPA e cabeçalhos atuais.

- [x] HTTPRED para arquivo,HEAD,SPA,asset ausente,método,traversal/symlink/cabeçalhos.
- [x] Implementar servidor pequeno e unidades sem privilégios; preservar modelo/worker.
- [x] Provar negação de sudo/Docker/leituraadmin/escritacódigo e health em ambiente controlado.

### Task3 — RLS real, migração e rollback

Files: scripts/publish-audit.py,docs/engineering/AUDIT-PRODUCTION-ROLLOUT.md e evidências sanitizadas.

Interface: fonte33→35 em restore; pulso_runtimeSQL sem privilégios/herança; operaçõesA/B corretas; oldcode+newrole compatível. Admin fora do processo público. Schema expandido sem remoções.

- [x] Backup recente, snapshot/fingerprints e restore isolado.
- [x] Migration/grants e provas positivas/negativas de papel na cópia.
- [x] Ensaiar rollback com papel restrito e bloquear corte sem prova.

### Task4 — CI, corte autorizado e prova final

Files: CURRENT-STATE,ops/README,registro de publicação,manifesto e PR.

- [x] Tipos/lint/formato/testes/evals/E2E e revisão auxiliar favoráveis.
- [x] Preparar role real/ambientes; drenar jobs e conferir envios incertos; migrar e trocar serviços/links atomically.
- [x] Health/readiness,autenticação,painelpúblico,callbacks preservados,fingerprints e flags sem alterações comerciais.
- [x] Backup externo real,recuperação, falha monitor detectada, timers habilitados e limpeza somente da tarefa; commits/push/PR e CI finais.

Rulings e resultados ficam no registro privado de execução e na evidência pública sanitizada. Não repetir suítes completas sem mudança/falha que justifique. Parar ao cumprir o contrato, sem iniciar coexistência.

Concluído no escopo autorizado em 09/11/2026. Aplicação publicada BBCAD561; provas e incidente de inicialização resolvido no [registro final](../../audits/2026-11-09-production-rollout.md). O harness de restauração desta revisão inclui a espera TCP definitiva comprovada em inicialização fria. Coexistência permanece STANDBY; sem merge compartilhado.
