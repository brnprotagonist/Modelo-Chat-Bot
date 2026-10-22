# Validação do cadastro self-service de empresas

Data: 22/10/2026. Issue: #267. Branch: `feat/company-onboarding-coexistence`.

Status: implementação em rascunho; sem merge, deploy ou conexão de número real.

## Evidência local

Resultado local atualizado: 151 testes passaram e 122 testes antigos foram pulados por ausência de banco externo configurado; 6 cenários de navegador passaram (desktop/mobile). ESLint, typechecks de todos os pacotes e build web passaram. O preflight passou na validação anterior e no GitHub; a repetição local nesta continuação encontrou apenas o atalho Windows sem Python instalado no PATH.

- Testes novos de API e integração Meta: autorização, origem, nonce, criptografia vinculada a tenant/número e rejeição de números sem coexistência.
- PostgreSQL embarcado PGlite, papel sem bypass de RLS: 17 casos, incluindo isolamento, convites pendentes, revogação de acesso, cadastro repetido, bloqueio de reassociação de número, ativação, pausa/reconexão, retomada pelo worker após 15 minutos e protocolo inicial de coexistência.
- Sincronização: solicitações de contatos/histórico de uso único, confirmação recebida antes da resposta HTTP, duplicatas, recusa de consentimento, prazo expirado e resultado incerto. Nenhum texto histórico ou conteúdo de contato é importado; somente comprovantes técnicos e progresso são persistidos.
- Desconexão `PARTNER_REMOVED` sem metadata de mensagens: identificação limitada à WABA/número, credencial invalidada e IA pausada. Novo ciclo exige autorização.
- Navegador isolado: jornada cadastro de conta → empresa → primeiros passos, em desktop e mobile, mantendo ativação bloqueada com pendências. As respostas da API são controladas nos testes; não representam uma conexão Meta real.
- A suíte geral depende de `TEST_DATABASE_URL` para parte dos testes antigos. Esses testes são explicitamente pulados quando a variável não está configurada; o teste novo de RLS executa sem essa dependência.
- Typecheck de API, banco e web; build web com URL pública explícita; ESLint e preflight.
- O `format:check` global sinaliza problemas de formatação preexistentes fora do escopo; os arquivos alterados são verificados separadamente, sem reformatar o restante do repositório.

Antes: nenhuma jornada self-service e nenhum parser de echoes. Testes iniciais falharam pela ausência do conector/parser. Um caso de recadastro de identidade revogada também reproduziu falha real sob RLS; corrigido por leitura limitada ao histórico da própria identidade durante provisionamento.

Depois: cadastro idempotente, estado persistido com IA desligada, credenciais cifradas por conexão, rejeição de API exclusiva, retorno humano pelo aplicativo e recuperação explícita da conexão. Revisão do próprio autor; nenhum outro subagente foi acionado.

## Interface

![Primeiros passos no desktop](assets/2026-10-22-onboarding-desktop.png)

![Primeiros passos no celular](assets/2026-10-22-onboarding-mobile.png)

## Limites antes de liberar

O check `engineering` dos runs 39814604269/39814591548 falhou em `pnpm audit --prod --audit-level high`: 41 vulnerabilidades (14 altas, 19 moderadas, 8 baixas). O diff de dependências desta entrega adiciona somente PGlite como dependência de desenvolvimento; não altera a resolução de produção. A falha herdada continua bloqueante e não foi contornada nem corrigida por atualização fora do escopo.

Concluir as pendências do [contrato de onboarding](../product/COMPANY-ONBOARDING.md): validar Embedded Signup e permissões na Meta, ensaio real coexistente e multi-conexão, integrar os PRs #262/#264 e obter revisão independente autorizada. A declaração de teste feita pelo proprietário na ativação não é um registro automático de sucesso do simulador.

Feature flag desativada por padrão. O rollback de aplicação pode desativar novos cadastros, mas não deve remover migrations, vínculos ou credenciais de empresas já provisionadas. Não apagar a chave de criptografia. As empresas antigas mantêm a credencial do piloto e o comportamento anterior.
