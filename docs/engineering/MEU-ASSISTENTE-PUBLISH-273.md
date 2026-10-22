# Issue #273 - Meu Assistente: publicacao, historico e runtime

## Objetivo
Entregar ao proprietario a configuracao do proprio assistente no painel, com publicacao explicita de perfil/instrucoes e catalogo, historico imutavel, reversao auditada, runtime isolado e simulador seguro. Preparar PR para revisao humana, sem ativacao de producao.

## Criterios de aceite
- [ ] OWNER autenticado edita nome, personalidade, objetivo e instrucoes como rascunho tenant-scoped; MEMBER so consulta; suporte/plataforma nao recebe acesso implicito.
- [ ] Salvar rascunho nao altera atendimento, Meta, catalogo, Playbook nem invoca IA; formulario valida limites, instrucao indevida e conflito de revisao (409).
- [ ] Publicacao de perfil requer confirmacao explicita, revisao salva e expectedVersion; captura snapshot imutavel com autor, timestamp, revisao e auditoria.
- [ ] GET exibe versao ativa e historico; rollback de perfil exige escolha e confirmacao e cria nova versao imutavel, preservando historico e rascunho.
- [ ] Catalogo: somente OWNER publica dados revisados (nome/tipo/unidade/preco aprovado), sem precos implicitos; versao otimista, historico e reversao com nova versao e auditoria.
- [ ] Dados comerciais do catalogo publicado, nunca do rascunho, chegam ao Context Pack somente no tenant habilitado; controle de preco, desconto, pagamento, orcamento, WON e HUMAN_ACTIVE permanecem no Motor.
- [ ] Perfil publicado entra no runtime como intencao nao privilegiada do OWNER, sem substituir regras de Motor/Playbook; troca de versao atinge novas decisoes, nao envia mensagem retroativa.
- [ ] Sem Playbook ativo: preparacao inicial da base e opt-in explicito do OWNER, com perfil e catalogo ja publicados, sem sobrescrever Playbook existente ou conferir autoridade adicional ao texto livre.
- [ ] Simulador do painel permite comparar rascunho sem publicar; pre-visualizacao deterministica sem custo de IA e teste real somente se flag/limite/precondicoes liberarem; nunca envia WhatsApp real nem grava oportunidades.
- [ ] Autenticacao, isolamento entre empresas, RLS forca, conflito concorrente, auditoria e idempotencia nas operacoes sensiveis verificados; nao ha referencia cruzada a dados de outros tenants.
- [ ] Interface clara em desktop e mobile, preserva dados locais em falha/conflito, diferencia rascunho, ativo, historico, publicacao e reversao e evita clique duplicado.
- [ ] Fluxo comercial de catalogo exibe somente valor exato aprovado, sem inventar unidade/preco/desconto, e nao confirma pagamento por comprovante.
- [ ] Flags ficam desligadas por padrao, escopo por tenant, sem alteracao global acidental; falha permite desligar influencia no runtime mantendo snapshots.
- [ ] Testes unitarios/API, PostgreSQL descartavel com RLS e multi-tenancy, contexto/worker, E2E desktop/mobile, typecheck, lint, revisao de diff e checks do PR executados; registrar falhas ou lacunas.

## Restricoes e nao objetivos
- Continuar SOMENTE na branch feat/assistant-publish-273 e worktree Modelo-Chat-Bot-assistant-publish. Preservar Modelo-Chat-Bot-onboarding e PR #269.
- O usuario aprova producao em etapa posterior: sem merge, deploy, migracao real, mudanca na configuracao Meta/WhatsApp, WABA, webhook ou numero final 4565.
- Meta/coexistencia e a vinculacao do numero 4565 permanecem com o usuario; ele ainda nao esta no Business App.
- Apoio externo somente codexwebgpt se necessario; nao usar Astra.
- Migracao SQL pode constar no PR para revisao, mas so aplicar em ambiente local isolado nos testes ate autorizacao explicita.
- Nao alterar Playbook comercial ja ativo, dados financeiros ou permissoes de outras empresas. A preparacao/publicacao de Playbook permanece operacao autorizada da Pulso; nao criar endpoint owner self-service.

## Entrega
- Commits Conventional Commits e PR em brnprotagonist/Modelo-Chat-Bot, referenciando #273, com checklist de testes e riscos.
- Evidencia de isolamento, publicacao/rollback, simulador e gates antes do proximo passo.
