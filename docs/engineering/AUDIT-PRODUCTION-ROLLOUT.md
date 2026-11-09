# Publicação auditada e recuperação — issue #311

Autorização: proprietário em09/11/2026, após a lista explícita de implantação, identidade restrita e rotina de backup. Base validada022fc07; coexistência em etapa separada, em standby. Nenhum merge compartilhado ou teste real de mensagens está incluído.

## Resultado

Publicar API, Eve e painel da candidata auditada com identidade PostgreSQL restrita, processos públicos sem acesso administrativo ao host e backup externo recuperável. Preservar os dados comerciais, perfil/catálogo publicados, modelos e flags do runtime.

## Contrato mínimo

- Release imutável e ferramenta Node/pnpm próprias, root-owned em/opt/pulso. API/Eve executam como pulso-api; painel como pulso-panel. O SDK Eve usa dados locais em .eve/.workflow-data: montar somente esse diretório de /var/lib/pulso-api/eve-workflow, sem liberar escrita nos artefatos. Sem sudo, grupo docker, escrita no código ou leitura de ambientes administrativos. Ambiente de runtime fornecido pelo systemd; migrator/backup em ambiente separado, protegido. Ubuntu continua como operador de implantação.
- Criar papel pulso_runtime por SQL, não pela Console/API Neon que adiciona neon_superuser. LOGIN sem SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE, ownership, CREATEschema ou memberships privilegiadas. DML somente nas tabelas de domínio; schema_migrations sóSELECT; privilégios padrão para novas tabelas. Validar comportamento legítimo e negativas A/B, DDL e administração.
- Restaurar fonte33 emPostgreSQL18 descartável, aplicar0034/0035 e ensaiar a candidata e o rollback auditado022fc07 com papel restrito. Não retornar ao código vulnerável5e5 nem à identidade privilegiada em rollback. Ferramentas de backup e painel permanecem fixadas na release operacional.
- Rotina diária03:15America/Sao_Paulo, retenção inicial7dias, prefixo exclusivo no B2 existente. Dump e contagens compartilham snapshot exportado, conexão unpooled. Bundle inclui banco, configurações necessárias e manifesto; GPG com chave pública de recuperação no servidor e material de recuperação protegido no computador do proprietário. Não publicar segredos nem alterar backups históricos.
- Assinar metadados e identidade do objeto com Ed25519; a chave privada de assinatura fica root-only, distinta da chave privada GPG de recuperação, que não vai para o servidor. O download exige o fingerprint público fixado fora do host. Confirmar upload por HEAD e GET com SHA256 antes de registrar sucesso ou apagar versões antigas. Remover somente versões com IDs exatos e metadados da rotina no prefixo. Falha preserva cópia válida e produz estado sanitizado; monitor e journal crítico, readiness degradado por falha ou idade>26h; liveness independente. Meta técnica inicialRPO24h, semSLAcomercial.
- Recuperação comprovada a partir do objeto baixado, descriptografado com chave fora do host e restaurado em banco descartável; comparar contagens, migrações e fingerprints comerciais. Medir o tempo da restauração do banco; não apresentar esse componente comoRTO de reconstrução integral do host/DNS. Configurações de cloud e mídia referenciam serviços externos; não afirmar que o dump do banco sozinho recupera esses provedores.
- Painel estático no Node existente, sem Vite preview em produção. Servir somente arquivos internos ao dist, GET/HEAD, fallbackSPA controlado, MIME/cache/cabeçalhos de segurança preservados. Provar travessia/symlink, assets ausentes e métodos recusados.

## Corte

Preparar artefatos e CI, revisão auxiliar, backup/restauração, isolamento e rollback primeiro. Com jobs/envios em trânsito conferidos, interromper os serviços antigos, migrar com identidade administrativa separada, trocar ambiente/links atomicamente e iniciar os serviços restritos. Conferir health/readiness, origem pública, autenticação e jornadas de leitura, fingerprints publicados e ausência de mudanças de modelos/flags. Problemas acionam rollback ensaiado com papel restrito.

A senha de neondb_owner não será rotacionada às cegas: o runtime separado não deve conseguir ler cópias antigas. Rotação exige inventário de consumidores e recuperação; a nova identidade não recebe esses privilégios.

## Validação e parada

Testes de backup cobrem corrupção, falha de upload, status/frescura e retenção fora do prefixo. HTTP estático é testado por comportamento real. Tipos/lint/formato, suíte/evals/E2E e CI da candidata; provas operacionais sanitizadas e revisão independente. Fechar quando produção e primeira recuperação externa estiverem verificadas, timer habilitado e manifesto registrado. Sem coexistência, novas funções comerciais, alteração de modelo ou envio real de teste.

## Fontes técnicas primárias

- [Neon: roles SQL e privilégios administrativos](https://github.com/neondatabase/website/blob/main/content/docs/manage/roles.md).
- [Neon: dump e conexão não-pooler](https://github.com/neondatabase/website/blob/main/content/docs/import/migrate-from-postgres.md).
- [PostgreSQL18: snapshots sincronizados](https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-SNAPSHOT-SYNCHRONIZATION).
- [Backblaze: compatibilidadeS3](https://www.backblaze.com/docs/cloud-storage-s3-compatible-api).
- [GnuPG: operações de criptografia](https://gnupg.org/documentation/manuals/gnupg/Operational-GPG-Commands.html).

## Limites operacionais explícitos

A credencial S3 atual é restrita ao bucket de mídia e permite excluir objetos. O backup usa prefixo exclusivo e assinatura para autenticidade, mas não oferece imutabilidade contra exclusão por quem controla essa credencial/bucket. Não foi contratada infraestrutura nem criada chave administrativa adicional. O alvo técnico é recuperação de perda do host com uma cópia externa disponível; proteção contra destruição do bucket exige credencial/cofre independente, como etapa operacional futura.

Na recuperação, manter workers e provedores desativados, reconciliar pedidos de privacidade posteriores ao snapshot e envios SENDING/UNCERTAIN com o provedor antes de retomar automações. Mídia continua no bucket externo; credenciais de cloud e chaves offhost não são recuperadas exclusivamente pelo dump PostgreSQL. Estados antigos do workflow Eve permanecem na release legada privada, sem ser reexecutados; a troca exige filas e leases drenados.

## Integridade e recuperação de falhas no corte

O corte confere hashes de todos os arquivos rastreados extraídos do gitarchive e dos artefatos compilados, além dos inputs de build. Mudanças na API, scripts, unidades ou painel invalidam a candidata. O rollback só registra sucesso após restart e saúde reais. Se a migração falhar antes de comprovar schema e papel seguros, os serviços ficam parados com estado migration-blocked e alerta crítico; a recuperação usa o snapshot validado e credencial restrita. Não existe fallback automático para o código legado ou neondb_owner.

O drill recria exclusivamente o banco pulso_restore no contêiner identificado pela tarefa e pela porta loopback65439. Assim, cada repetição parte do snapshot original, incluindo após migração parcial ou completa. A exclusão recusa conexões ativas e nunca aceita uma URL de produção.

O pnpm11 tenta instalar dependências automaticamente antes de executar scripts quando detecta metadata diferente. O wrapper root-owned de runtime usa verify-deps-before-run=false: dependências são instaladas e auditadas na preparação com lockfile frozen, e o serviço público nunca tenta instalar ou escrever no código. A sonda HTTP usa curl para o transporte aceito pela borda existente, separa status e corpo sem alterar bytes e repete somente falhas de transporte de forma limitada.

Fonte: [pnpm11: mudança de verifyDepsBeforeRun](https://pnpm.io/blog/releases/11.0).

O ambiente público é limitado às46variáveis declaradas no schema da API, além de HOME/PATH/estado definidos nas unidades. As variáveis de administração NEON_API_KEY e META_ADMIN_ACCESS_TOKEN e resíduos de ferramentas/frontend ficam fora do processo público. Os originais permanecem somente na configuração administrativa protegida e na recuperação cifrada. A prova pós-corte lê apenas a identidade e os nomes relevantes do ambiente do MainPID, sem publicar valores.

Os entrypoints Node das unidades de painel, backup e monitor são relativos ao WorkingDirectory /opt/pulso/ops-tools. O cwd físico resolve o link de release antes de Node compor argv[1], preservando o guard ESM import.meta.url do CLI. Invocar esses scripts por caminho absoluto contendo o symlink faria o módulo sair0 sem iniciar. A inicialização real via systemd, o painel público e a atualização do objeto/estado do backup são os testes desse contrato.
