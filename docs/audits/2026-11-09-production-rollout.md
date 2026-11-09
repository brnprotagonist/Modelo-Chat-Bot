# Publicação e recuperação da auditoria Pulso — 09/11/2026

Status: publicada e validada no escopo da issue #311. Aplicação ativa bbcad561f8d4824c06ad7742bdc56180cf0528d9, release /opt/pulso/releases/20261109-audit-ops-311. Publicação consolidada às 13h44 de Brasília; conferência posterior em 09/11 confirmou a operação contínua. [PR #312](https://github.com/brnprotagonist/Modelo-Chat-Bot/pull/312).

## Resultado entregue

As candidatas da auditoria, Clientes, jornada do assistente, consumo de IA, correções de interação e histórico paginado estão em produção. API, Eve e painel respondem200; rotas protegidas recusam acesso sem sessão. O acesso real do proprietário confirmou nove rotas200, dois contatos incluindo leads e consultas de ficha, conversa e mensagens200.

O runtime PostgreSQL é pulso_runtime, sem SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE, propriedade de tabelas ou permissão para criar estrutura. As35 migrações e 41 tabelas foram verificadas. As provas positivas de acesso legítimo e negativas de isolamento/DDL passaram; perfis e catálogos publicados conservaram seus fingerprints.

API/Eve executam como pulso-api e o painel como pulso-panel, com código e toolchain pertencentes a root. Foram recusados leitura dos ambientes administrativos, escrita no código, sudo e acesso ao Docker. A leitura do ambiente do processo confirmou a conexão restrita e a ausência das variáveis administrativas NEON_API_KEY e META_ADMIN_ACCESS_TOKEN. Os 46 campos usados pela aplicação foram preservados; somente a conexão de banco foi substituída e a leitura de estado de backup acrescentada.

Eve permanece em deepseek/deepseek-v4.1-flash; a configuradora permanece em openai/gpt-6-luna. CRM, worker e demais flags usadas mantêm os valores anteriores. Os testes operacionais não enviaram mensagens nem acionaram inferências reais.

## Backup e recuperação comprovados

O backup diário está habilitado às 03h15 de America/Sao_Paulo, com retenção de 7 dias somente no prefixo próprio do B2. O monitor horário está habilitado e executou com Result=success. Falha ou idade superior a 26h degradam readiness; liveness continua separado. A falha sintética do monitor gerou o sinal crítico esperado sem alterar o backup real.

O dump e o manifesto usam o mesmo snapshot PostgreSQL. O bundle inclui banco e sete arquivos de configuração, é cifrado com GPG e possui assinatura Ed25519 de origem nos metadados. O upload só registra sucesso após HEAD e GET com SHA-256. A chave privada de recuperação GPG fica fora do servidor, na pasta protegida do proprietário; a assinatura possui identidade pública fixada no repositório e chave privada protegida em root.

A cópia final da release publicada foi baixada no computador do proprietário, autenticada, conferida e descriptografada fora do servidor. O dump recuperado foi restaurado em PostgreSQL 18 descartável iniciado a frio: 41 tabelas, 35 migrações, contagens exatas e fingerprints publicados iguais. Os testes de papel restrito e isolamento foram repetidos nessa cópia. A etapa de restaurar o banco no contêiner mediu 2,843 s; esse valor não inclui download, descriptografia, criação de host ou DNS e não constitui RTO integral nem SLA.

A ferramenta de restauração desta revisão aguarda o servidor TCP definitivo do PostgreSQL. O servidor Unix temporário do initdb não é suficiente para iniciar a restauração. O laboratório e os arquivos temporários em claro foram removidos; cópias cifradas e chaves de recuperação do proprietário foram preservadas.

## Validação registrada

- CI da aplicação publicada: 482 testes, 37 avaliações e 117 cenários de navegador, com os quatro checks aprovados. [Execução integral](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42656988330).
- Revisão auxiliar estática do código e dos deltas: sem achados P1/P2 remanescentes. As provas de execução foram realizadas pelo implementador principal; a revisão auxiliar não representa execução independente.
- Sessão real do proprietário: atendimento, contatos, CRM, assistente, configurações e consumo de IA disponíveis; consulta de ficha e histórico validada.
- O console registrou o bloqueio por CSP do beacon automático do Cloudflare; não houve exceção funcional da aplicação nesse smoke. A política de scripts próprios foi preservada.
- [Evidências sanitizadas](evidence/2026-11-09-production-rollout.json). Nenhum token, ambiente privado, dump ou dado pessoal foi incluído.

## Incidentes encontrados e resolvidos durante o corte

O primeiro corte aplicou o schema e o papel com sucesso, mas o painel encerrou com código 0: o entrypoint absoluto continha um symlink e não correspondia ao caminho real comparado pelo guard ESM. A API permaneceu na base auditada022fc07 com papel restrito. O implementador recuperou o painel e comprovou saúde pública antes de concluir a promoção. Painel, backup e monitor agora usam entrypoints relativos ao WorkingDirectory físico. A execução real do backup pelo systemd confirmou a correção. O registro original de falha foi preservado; a conclusão foi registrada em prova posterior de sucesso.

O pnpm foi configurado para executar dependências já instaladas, sem tentar instalação no código protegido. A sonda HTTP foi corrigida e comprovada com o transporte aceito pela borda existente. O ensaio frio de recuperação também encontrou e corrigiu a corrida do servidor temporário do initdb, sem alterar o banco de produção.

## Limites e próxima etapa

O armazenamento atual é o bucket B2 existente. A credencial usada pela aplicação permite excluir objetos nesse bucket: a cifragem e a assinatura asseguram confidencialidade e autenticidade, mas não fornecem imutabilidade contra destruição do bucket/credencial. A recuperação de perda do host com uma cópia externa disponível foi comprovada. Um cofre independente e imutável continua uma evolução operacional; não foi criada infraestrutura paga.

Na recuperação, manter provedores e workers desativados até reconciliar pedidos de privacidade posteriores ao snapshot e envios SENDING/UNCERTAIN com o provedor. A mídia permanece no armazenamento externo; restaurar o banco sozinho não recria esses serviços.

A coexistência do WhatsApp Business permanece na [etapa separada](../engineering/WHATSAPP-COEXISTENCE-STAGE.md), em standby. Não foi iniciada nesta entrega. O PR permanece disponível para revisão; nenhum merge compartilhado foi realizado.
