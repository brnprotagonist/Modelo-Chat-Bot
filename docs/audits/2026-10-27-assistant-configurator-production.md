# Meu Assistente em produção — 27/10/2026

Publicação autorizada pelo usuário nesta conversa. PR #278 integrado no commit `39159a593fdfefb7d43fdb1acedd122b3a437f9b`; artefato de produto `2eb708019911528c4668c3dd2683bd85bf9c2f78`, mesma árvore funcional.

## Corte inicial às 15h41 (America/Sao_Paulo)

- Release OCI `20261027-configurator-276`, anterior `20261022-3c4ec76` preservada.
- Instalação frozen-lockfile e builds na OCI ARM64. Preservado o contrato existente `apps/eve-agent/dist -> .output`.
- Dump privado com diretório 700 e arquivo 600. Restauração independente aprovada: 32 tabelas e 27 migrations; migration candidata aplicada e validada também na cópia descartável antes do banco real. Banco real agora com 28 migrations.
- Configuração anterior preservada com permissão 600. Mudanças restritas às variáveis `ASSISTANT_CONFIGURATOR_*`, com chave fornecida por stdin, sem segredo em logs/Git. Comparação automática preservou as demais variáveis.
- Luna `openai/gpt-6-luna` somente na configuradora. Transcrição `google/gemini-3.5-transcribe`. Eve permanece `deepseek/deepseek-v4.1-flash`, runtime Eve e worker habilitados como antes; Meta e Playbook não alterados.
- API pública `/health` e `/readiness`, e painel canônico responderam 200. `/api/me` e configuradora responderam 401 sem sessão. O urllib padrão recebeu bloqueio 403 na borda; curl e Brave confirmaram as respostas reais acima.
- Brave autenticado entrou na empresa Pulso - Homolog em escopo proprietário, sem mudar membership. Chat real respondeu, proposta refletiu o nome na prévia e resumo, e a transcrição de WAV sintético foi concluída com texto editável sem nova chamada à configuradora.

## Ajuste encontrado no smoke

O provedor incluiu a mesma pergunta em `reply` e `nextQuestion`. O compositor concatenava ambas. Teste de regressão reproduziu a duplicação antes da correção; os 11 testes focados passaram depois, incluindo os três casos com pergunta embutida, separada e ausente. Typecheck API e lint aprovados. A correção preserva o schema e o campo estruturado, removendo apenas a concatenação redundante. Schema exige `reply` string não vazia, excluindo os casos nulo/vazio levantados pela revisão independente.

Nenhum perfil, catálogo ou Playbook de cliente foi publicado pelo smoke, e nenhuma mensagem WhatsApp foi enviada. Testes físicos de microfone iOS/Android e aceite final do proprietário continuam humanos; não representam garantia de ausência de defeitos.

## Auditoria posterior ao corte inicial

O CI do hotfix encontrou avisos recém-publicados de Better Auth que ainda não constavam na auditoria anterior: [OAuth state crítico](https://github.com/advisories/GHSA-965c-763c-88jm), [OAuth proxy](https://github.com/advisories/GHSA-r4xp-prcw-77qf) e [device approval](https://github.com/advisories/GHSA-q84f-53jg-9ppm). Better Auth foi atualizado de 1.6.23 para 1.7.7 por override, com Better Call 1.4.0 e Better Fetch 1.3.2 alinhados aos peers publicados. A auditoria voltou a zero alertas altos/críticos, sem supressões. O Managed Better Auth externo não é hospedado pela API; o lockfile inclui seu SDK e dependências transitivas. Gates completos e login real devem ser reconferidos para a release final.

## Rollback

Preservar o banco aditivo e o dump privado. Restaurar configuração anterior e symlink da release, reiniciar API/painel e conferir readiness; o publicador faz isso automaticamente em falha do corte. Não apagar a tabela nova nem reverter o banco do serviço ativo para testar rollback. O código anterior não consulta a tabela aditiva.

Procedimento executado em `scripts/publish-assistant-configurator.py`; os caminhos privados de backup permanecem no host. A chave não deve ser copiada para este documento.
