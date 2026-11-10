# Pulso — gates de publicação e recuperação

Este documento prepara uma publicação revisável. A auditoria não executou migração/deploy em produção. O runtime publicado ainda usava identidade privilegiada quando inspecionado. Não publicar o gate de startup sem preparar a credencial: ele rejeitará corretamente a identidade atual.

## Pré-condições e responsáveis

Confirmar a release base e os diffs da linha editorial e da linha de coexistência. Um manifesto deve identificar SHA do backend, frontend, migrations, runtime comercial e configuração de recursos, sem segredos. Os SHAs observados foram backend5e5a398b46f4200a2bebb5d8b1a46471ec53ebbd e frontendf94fd09ef512a3d355dcce0a8e2e8b2c987f08b4; não assumir equivalência de deploys.

Exigir revisão/CI e autorização de publicação da branch compartilhada conforme WORKFLOW. O próximo operador deve confirmar ambiente, empresa de teste e janela de manutenção. Credenciais nunca devem aparecer em issue, PR, terminal compartilhado, print ou arquivo versionado.

## Banco: identidade de migração e identidade de runtime

1. Guardar backup do estado atual e manifestar ponto de restauração. Ensaiar em cópia controlada antes do corte.
2. Manter migrator separado, proprietário dos objetos, fora do ambiente da API. Não conceder esse papel ao runtime, nem como papel assumível.
3. Criar runtime com LOGIN, NOSUPERUSER,NOBYPASSRLS,NOCREATEDB,NOCREATEROLE. Password/secret deve ser emitido pelo mecanismo seguro do provedor. Não colocar senha no SQL versionado.
4. Runtime recebe CONNECT no banco, USAGE no schema e privilégios DML necessários nas tabelas de domínio. Não recebe ownership, CREATE no schema/banco ou papéis privilegiados. schema_migrations exige apenas leitura para readiness quando aplicável.
5. Ajustar permissões padrão do migrator para novas tabelas/sequências de domínio e revogar CREATE público no schema da aplicação após avaliar outros consumidores. Não executar REASSIGN OWNED indiscriminadamente em schema compartilhado.
6. Aplicar migration0034 com o migrator. Ela concede leitura ao lifecycle para descobrir SENDING, limpeza restrita por tenant, leitura de tenant para ingestão/scheduler confiáveis e inserção outbound restrita ao sales.
7. Validar permissões com a nova identidade antes de iniciar a API candidata. current_user não deve ser dono/super/bypass/createdb/createrole, nem conseguir assumir papel com esses poderes. Sem GUC de tenant/worker, contatos e empresas devem retornar zero.

O script release:migrate-and-check atualmente lê DATABASE_URL. No passo de release, fornecer temporariamente a credencial de migração somente àquele processo. No serviço/API, DATABASE_URL deve apontar ao runtime. Não exportar a credencial migrator ao processo start:production e seus filhos. Em hosting com preDeploy compartilhado, configurar um job/secret específico antes da mudança.

A identidade runtime é confiada ao backend, que define GUCs transacionais. Usuários do produto não recebem SQL nem connection string. Políticas globais de workers já existiam; a migration não pretende impedir um backend comprometido de definir app.worker. Mitigações: prevenção de SQL injection, consultas parametrizadas, credencial fora do browser e restrições de acesso. Papéis/pools separados por worker podem ser uma defesa adicional futura se o modelo de ameaça exigir.

## Validação controlada após migração

- Startup com papel privilegiado deve falhar de forma segura; startup com runtime restrito deve passar.
- Login da empresaA deve listar seus dados; ID da empresaB deve retornar404; contexto SQL vazio não vê empresas/contatos.
- Receber webhook sintético assinado, deduplicar, persistir, ver no inbox e gravar resposta com adaptador falso. O teste automatizado desta branch cobre esse percurso com NOBYPASSRLS.
- Verificar manualmente, em ambiente controlado, takeover, orçamento, conferência de pagamento, CRM, convites, mídia, notificações e ciclo de retenção. Não declarar todos os workers homologados somente porque o worker comercial passou.
- Exclusão: impedir envio novo, limpar conteúdo e decisões derivadas, revogar download imediatamente e remover objeto depois. Se há envioSENDING incerto, retornar conflito/deferir e investigar entrega antes de liberar nova tentativa.
- Retenção: com batch1, um contatoSENDING antigo não deve impedir outro elegível; testa também duas empresas sob RLS.
- Health e readiness devem ser os endpoints JSON da API, não o HTML da SPA. Verificar a origem e status autenticado de prova sem burlar controlesCloudflare.
- Validar cabeçalhos publicados no HTML/JS/mídia conforme hosting. CSP pode precisar de origens MetaSDK quando EmbeddedSignup for integrado; não liberar wildcard por conveniência. HSTS somente em origemHTTPS.
- Smoke de recarga/voltar/avançar, convite e reset. A URL de callback não deve virar hash de navegação por engano.

## Backup, retenção e recuperação

O restore de5 nov registrou39 tabelas/31 migrations. Isso prova aquele ensaio; não comprova os34passos atuais nem rotina diária. A inspeção não encontrou jobPulso nas crons/timers examinadas, o que não prova ausência em todos os serviços externos.

Definir com o negócio: RPO,RTO, janela, retenção, destino fora do host, criptografia, controle de acesso e responsável por alerta. Testar perda do host e acesso às chaves. Um exemplo de política a discutir é backup diário com retenção7/30dias, mas não apresentá-lo como compromisso já implantado.

Usar backup:restore:drill com origem e destino diferentes e descartáveis; o script recusa o mesmo banco. Ele compara tabelas/linhas/migrations, mas não prova por si só recuperação completa de storage, emails, segredos, configuraçãoMeta e DNS. Medir tempo real de restore; não inventar RTO com base apenas no exit0.

Dados devem ser mantidos somente pelo prazo definido na política do produto e bases aplicáveis. A auditoria corrige os prazos de12 meses já codificados; não é parecer jurídico sobre adequação desses prazos. Validar a política de privacidade com responsável apropriado antes de prometer conformidadeLGPD.

## Rollout e rollback

Publicar primeiro em homologação com migration e credencial restrita; depois canário controlado. Registrar início, SHA, estado do schema, resultado dos smokes e sintomas esperados. Monitorar rejeição de decisão, idade da fila, falhas de ingestão/envio, conexão e exclusões pendentes.

Falha de publicação: parar a candidata e voltar à última release comprovadamente compatível com RLS e schema34. Não contornar o gate com BYPASSRLS. Se a release anterior depender desses privilégios, manter operação pausada ou preparar backport compatível; o rollback não está validado até esse ensaio existir.

Migration0034 adiciona políticas e não remove dados. A limpeza de dados de uma exclusão aprovada é intencionalmente irreversível no banco ativo; não “restaurar” dados pessoais apagados para desfazer uma release. Restore de incidente exige reconciliar pedidos de exclusão e eventos externos.

## Conexão real

A homologaçãoMeta/BSP depende de conta, permissões e número elegível autorizados. Não enviar mensagens a clientes reais como teste da auditoria. Identificar interlocutores de teste, quantidade, custo e consentimento. Documentar limites do histórico e testar revogação/portabilidade antes de afirmar coexistência concluída.

TarifasMeta e regras de coexistência precisam ser conferidas na conta/documentação oficial atual. Divergências de páginas públicas não são autorização para cobrar com premissa de custo zero.

## Encerramento do ambiente de auditoria

Preservar evidência sanitizada no repositório. Parar exclusivamente o preview/túnel identificados nos arquivos da tarefa e o container pulso-audit-20261106. O scratch remoto é /home/ubuntu/pulso/audit-20261106; nunca remover /home/ubuntu/pulso/current, releases, bancos reais ou worktrees alheios. Excluir credenciais temporárias após encerrar o uso. Evidências e logs privados não devem virar commits.
