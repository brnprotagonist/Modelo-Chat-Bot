# Validação do cadastro self-service de empresas

Data: 22/10/2026. Issue: #267. Branch: `feat/company-onboarding-coexistence`.

Status: implementação em rascunho; sem merge, deploy ou conexão de número real.

## Evidência local

Resultado local atualizado após integração com main `8160076`: **327 testes passaram, sem skips**, com PostgreSQL 18.4 descartável; **8 cenários de navegador** passaram em desktop/mobile. ESLint, typechecks de API/banco/web, build web e preflight passaram. Python foi resolvido pelo runtime local, sem instalar ferramentas no sistema.

Core Evals: **10/10**; Client Evals: **27/27**, em base descartável separada. `release:migrate-and-check` confirmou **29 migrations**. Preparação e bloqueios de produção: [roteiro de liberação](../engineering/COMPANY-ONBOARDING-RELEASE.md).

- Testes novos de API e integração Meta: autorização, origem, nonce, criptografia vinculada a tenant/número e rejeição de números sem coexistência.
- PostgreSQL embarcado PGlite, papel sem bypass de RLS: 17 casos, incluindo isolamento, convites pendentes, revogação de acesso, cadastro repetido, bloqueio de reassociação de número, ativação, pausa/reconexão, retomada pelo worker após 15 minutos e protocolo inicial de coexistência.
- Sincronização: solicitações de contatos/histórico de uso único, confirmação recebida antes da resposta HTTP, duplicatas, recusa de consentimento, prazo expirado e resultado incerto. Nenhum texto histórico ou conteúdo de contato é importado; somente comprovantes técnicos e progresso são persistidos.
- Desconexão `PARTNER_REMOVED` sem metadata de mensagens: identificação limitada à WABA/número, credencial invalidada e IA pausada. Novo ciclo exige autorização.
- Navegador isolado: jornada cadastro de conta → empresa → primeiros passos, em desktop e mobile, mantendo ativação bloqueada com pendências. As respostas da API são controladas nos testes; não representam uma conexão Meta real.
- A suíte geral depende de `TEST_DATABASE_URL` para parte dos testes antigos. Esses testes são explicitamente pulados quando a variável não está configurada; o teste novo de RLS executa sem essa dependência.
- Typecheck de API, banco e web; build web com URL pública explícita; ESLint e preflight.
- O `format:check` global passou após normalizar as terminações CRLF locais. A comparação confirmou conteúdo já formatado em main; não foi incluída reformatação de arquivos alheios ao escopo.

Antes: nenhuma jornada self-service e nenhum parser de echoes. Testes iniciais falharam pela ausência do conector/parser. Um caso de recadastro de identidade revogada também reproduziu falha real sob RLS; corrigido por leitura limitada ao histórico da própria identidade durante provisionamento.

Depois: cadastro idempotente, estado persistido com IA desligada, credenciais cifradas por conexão, rejeição de API exclusiva, retorno humano pelo aplicativo e recuperação explícita da conexão. Revisão do próprio autor; nenhum outro subagente foi acionado.

## Ensaio de concorrência real

Executado em PostgreSQL 18.4 local descartável, restrito a `127.0.0.1:55439`, com banco vazio e migrations completas. Cliente de runtime sem superuser nem bypass de RLS. Nenhuma conexão com o piloto ou chamada Meta. O processo foi encerrado após o ensaio.

- Dez provisionamentos simultâneos criaram exatamente uma empresa.
- Dez inícios/consumos de autorização e dez reivindicações de sincronização tiveram um vencedor por operação; dez eventos duplicados geraram um comprovante.
- Worker de vendas não conseguiu bloquear ou atualizar conversa de outra empresa.
- Conversa pronta passou pelo gate de envio sob RLS. Em disputa controlada por lock de linha, o echo do aplicativo entrou primeiro e impediu o envio de IA já preparado.

O ensaio reproduziu dois defeitos antes das correções: o início de conexão não marcava `CONNECTING` e permitia sobrescrever o nonce; a política de UPDATE da conversa não autorizava o worker de vendas, necessária também para `SELECT FOR UPDATE`. Correções: reserva atômica no início e migration `0027_sales_conversation_lock.sql`, limitada ao worker e tenant corrente. O teste de regressão do nonce falhou antes e passou depois. A proteção existente de 15 minutos permite recuperar tentativas de conexão abandonadas. O ensaio real confirmou ausência de retomada antes do prazo e retomada do takeover recuperável após 16 minutos de inatividade simulada no relógio do banco.

As migrations desta entrega foram numeradas 0025–0027 depois de integrar as migrations 0022–0024 já publicadas do Meu Assistente. Nenhuma destas migrations de onboarding havia sido aplicada em ambiente compartilhado. A integração reproduziu uma regressão no roteamento dos adapters: o sender manual estava sendo usado também no worker comercial. A correção preserva o adapter original de cada fluxo e troca somente a credencial da conexão. Os 8 testes de orçamento/notificações passaram após a correção; a suíte completa em banco novo passou em seguida. Uma repetição intermediária reutilizando banco de teste antigo falhou por fixture de Playbook imutável; não foi contornada a imutabilidade e a prova final usou base vazia.

Script reproduzível: `scripts/verify-company-onboarding-concurrency.ts`. Execute com `ONBOARDING_DRILL_DATABASE_URL=postgresql://...@127.0.0.1:PORT/pulso_onboarding_NOME pnpm exec tsx scripts/verify-company-onboarding-concurrency.ts`, apontando para um banco local novo e vazio. O script recusa host remoto, nome fora do prefixo e opções de conexão; aplica migrations e deixa o banco como evidência descartável. PostgreSQL deve ser iniciado/encerrado separadamente. Binários usados somente no ensaio: `@embedded-postgres/windows-x64@18.4.0-beta.17`, sem alteração das dependências do produto.

## Interface

![Primeiros passos no desktop](assets/2026-10-22-onboarding-desktop.png)

![Primeiros passos no celular](assets/2026-10-22-onboarding-mobile.png)

## Limites antes de liberar

Os checks antigos de `engineering` falharam no audit com 41 vulnerabilidades. A principal atualizada já inclui as correções de dependências: `pnpm audit --prod --audit-level high` passou, restando 2 vulnerabilidades moderadas. Não foi reduzido o nível de exigência do CI.

Concluir as pendências do [contrato de onboarding](../product/COMPANY-ONBOARDING.md): validar Embedded Signup/permissões e ensaio Meta real, publicação aprovada da configuração para tenant novo e revisão independente autorizada. A navegação integrada passou; `capabilities.publishing=false` do Meu Assistente permanece um limite funcional real. A concorrência local foi ensaiada; não equivale a envio efetivamente iniciado na Meta nem a eventos reais atrasados. A declaração de teste feita pelo proprietário na ativação não é um registro automático de sucesso do simulador.

Feature flag desativada por padrão. O rollback de aplicação pode desativar novos cadastros, mas não deve remover migrations, vínculos ou credenciais de empresas já provisionadas. Não apagar a chave de criptografia. As empresas antigas mantêm a credencial do piloto e o comportamento anterior.
