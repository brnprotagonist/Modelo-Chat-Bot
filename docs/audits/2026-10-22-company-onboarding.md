# Validação do cadastro self-service de empresas

Data: 22/10/2026. Issue: #267. Branch: `feat/company-onboarding-coexistence`.

Status: implementação em rascunho; sem merge, deploy ou conexão de número real.

## Evidência local

Resultado final: 142 testes passaram e 122 testes antigos foram pulados por ausência de banco externo configurado; 4 cenários de navegador passaram (desktop/mobile). Formatação dos arquivos alterados, ESLint, preflight, typechecks e build web passaram.

- Testes novos de API e integração Meta: autorização, origem, nonce, criptografia vinculada a tenant/número e rejeição de números sem coexistência.
- PostgreSQL embarcado PGlite, papel sem bypass de RLS: 13 casos, incluindo isolamento, convites pendentes, revogação de acesso, cadastro repetido, bloqueio de reassociação de número, ativação, pausa/reconexão e retomada pelo worker após 15 minutos.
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

Concluir as pendências do [contrato de onboarding](../product/COMPANY-ONBOARDING.md): validar Embedded Signup e permissões na Meta, ensaio real coexistente e multi-conexão, integrar os PRs #262/#264 e obter revisão independente autorizada. A declaração de teste feita pelo proprietário na ativação não é um registro automático de sucesso do simulador.

Feature flag desativada por padrão. O rollback de aplicação pode desativar novos cadastros, mas não deve remover migrations, vínculos ou credenciais de empresas já provisionadas. Não apagar a chave de criptografia. As empresas antigas mantêm a credencial do piloto e o comportamento anterior.
