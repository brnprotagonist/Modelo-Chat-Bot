# Ambiente controlado

Status em 01/09/2026: configuração e checks versionados, Neon controlado validado, backend Railway publicado e painel controlado publicado no Cloudflare Pages. O login real Pages -> Railway passou em Chromium com o tenant de teste. O object storage privado compatível com S3 usa Backblaze B2 no ambiente controlado; o bucket `pulso-controlled-media` e as credenciais restritas já estão configurados no Railway e passaram por smoke real de autenticação, upload, HEAD e exclusão. Nenhum ativo Meta real da Robinson & Robinson ou go-live foi executado por este ticket.

Para criar as contas e vincular os provedores na ordem correta, seguir `PROVIDER-ACCOUNT-ONBOARDING.md`.

## Configuração versionada

- `railway.json` define o backend, usa `/readiness` como gate do deploy e executa o `release:check` antes de iniciar a aplicação.
- `wrangler.toml` aponta o Cloudflare Pages para `apps/web/dist`.
- `.env.example` lista nomes de variáveis sem valores reais. O painel recebe apenas `VITE_API_BASE_URL`.
- O login cross-site do ambiente temporário usa `AUTH_COOKIE_SAME_SITE=none`, cookie `Secure` e validação de `Origin` para mutações. A variável está aplicada no Railway controlado. Quando painel e API compartilharem o mesmo site por domínio próprio, voltar para `strict`.
- `SALES_WORKER_ENABLED` usa `false` como padrão. Ativar o worker exige configuração explícita no ambiente.

Segredos ficam nos gerenciadores dos provedores. Não colocar connection strings, tokens Meta, chaves OpenAI, credenciais do object storage ou segredo de autenticação no GitHub.

## Checks antes de publicar

O job `engineering` executa, nesta ordem, os testes do repositório, Core Evals e Client Evals, `release:check`, drill de backup/restore, build do painel e Playwright.

`pnpm release:check` usa `DATABASE_URL` ou `TEST_DATABASE_URL`, aplica migrations idempotentes, testa a conexão e compara `schema_migrations` com os arquivos versionados em `packages/database/migrations`.

O backend expõe dois endpoints sem ação comercial:

- `GET /health` responde se o processo está vivo e não depende do banco.
- `GET /readiness` testa a conexão com PostgreSQL e responde `503` quando o banco não está pronto.

Ambos retornam `x-correlation-id`. O backend também usa esse ID nos logs e nas ações auditadas que já recebem correlação.

## Backup e restauração

`pnpm backup:restore:drill` recebe o banco fonte em `DATABASE_URL` ou `TEST_DATABASE_URL` e exige `BACKUP_RESTORE_TARGET_DATABASE_URL` apontando para um banco descartável, vazio e diferente do banco fonte.

O drill:

1. cria um dump custom com `pg_dump`;
2. restaura o dump no banco descartável com `pg_restore`;
3. compara a contagem de todas as tabelas públicas entre fonte e restauração;
4. grava `test-results/backup-restore-drill.json` sem URLs ou credenciais.

No GitHub Actions, o banco restaurado existe apenas no serviço PostgreSQL efêmero do job. O relatório é salvo como artifact `backup-restore-drill`. O script não apaga bancos e recusa um destino que já contenha tabelas. Para URLs com `sslmode=verify-full` ou `verify-ca`, os utilitários PostgreSQL usam o trust store do sistema por padrão; `PGSSLROOTCERT` continua podendo sobrescrever essa escolha.

### Validação Neon de 31/08/2026

O ambiente controlado usa um projeto Neon separado do projeto histórico, PostgreSQL 18 e banco `pulso_controlled`. Neon Auth está habilitado na branch principal.

A validação operacional executada em 31/08/2026 registrou:

- `pnpm release:check` verde com 12 migrations aplicadas;
- conexão TLS com `sslmode=verify-full`;
- `pnpm backup:restore:drill` verde contra o banco descartável `pulso_restore_drill`;
- 21 tabelas verificadas e 12 migrations conferidas após a restauração.

O banco de drill foi mantido como artefato descartável do ambiente controlado. Nenhuma connection string, senha ou API key é registrada neste documento. Antes do piloto, também confirmar o recurso nativo de backup do plano Neon usado pelo ambiente.

## Validação Cloudflare e painel de 31/08/2026

O projeto Pages `pulso-panel-controlled` foi publicado por deploy direto, sem integração Git. O candidato usa `https://pulso-panel-controlled.pages.dev` e o bundle foi compilado com `VITE_API_BASE_URL=https://pulsoapi-production-846f.up.railway.app`. O domínio já estava cadastrado como domínio confiável no Neon Auth. A API key temporária usada no onboarding do Neon continua revogada.

O deploy do backend usado por esse candidato é `a55a58b8-0b1c-4c83-bcbb-ede4be3fd329`. Depois do deploy, `/health` respondeu `200 {"status":"ok"}` e `/readiness` respondeu `200 {"status":"ready","database":"ok"}`. `SALES_WORKER_ENABLED=false` permaneceu aplicado.

A fronteira real Pages -> Railway foi validada antes do smoke do painel: CORS aceita somente `https://pulso-panel-controlled.pages.dev` com credenciais, uma origem falsa recebe `403 invalid_origin`, e o Neon Auth emite `SameSite=None; Secure` no ambiente cross-site.

Um smoke em Chromium criou um owner temporário somente no tenant `pulso-controlled-test`, confirmou o login real e carregou as seis seções do painel: `Hoje`, `Conversas`, `Oportunidades`, `Clientes`, `Métricas` e `Configurações`. Sete chamadas administrativas únicas responderam sem erro e o navegador não registrou erro depois da autenticação. A membership temporária foi desativada ao fim do teste; o tenant ficou sem membership ativa de smoke.

### Validação Backblaze B2 de 01/09/2026

O bucket `pulso-controlled-media` foi criado como privado, com criptografia padrão ativa, e uma application key separada foi limitada a esse bucket com acesso de leitura e escrita. As cinco variáveis `OBJECT_STORAGE_*` estão no serviço `@pulso/api` do Railway; nenhuma credencial foi gravada no repositório.

A validação operacional confirmou:

- autenticação nativa B2 com resposta HTTP `200`;
- `PutObject` de um objeto temporário via `@aws-sdk/client-s3`;
- `HeadObject` com tamanho esperado;
- `DeleteObject` seguido de `HeadObject` retornando `404`;
- `/health` e `/readiness` do backend continuando em HTTP `200`;
- `SALES_WORKER_ENABLED=false` durante todo o teste.

Isso remove o bloqueio de object storage. O smoke completo de imagem, áudio e documento no fluxo comercial continua pendente de OpenAI e dos gates Meta; o teste de B2 não envia mensagens nem ativa o worker.

## Validação Meta controlada de 31/08/2026

O ambiente usa o tenant `pulso-controlled-test`, separado do tenant real da Robinson & Robinson. O Phone Number ID de teste da Meta está associado somente a esse tenant. A Graph API v26 respondeu com qualidade `GREEN`, e um webhook de entrada assinado com o App Secret foi aceito com `200 EVENT_RECEIVED` e persistido no tenant correto. O `SALES_WORKER_ENABLED` permaneceu `false`.

O backend controlado foi publicado em `https://pulsoapi-production-846f.up.railway.app`, com `/health` e `/readiness` respondendo `200`, e `SALES_WORKER_ENABLED=false`. O callback `https://pulsoapi-production-846f.up.railway.app/webhooks/meta/whatsapp` foi verificado e inscrito no campo `messages` do app `Pulso Controlled Test`.

O primeiro smoke de status recebeu callback `failed` com o código Meta `130497`. A documentação oficial da Meta define esse código como restrição da WABA para enviar mensagens a usuários em determinados países. A WABA de teste pertence atualmente a um Business Portfolio preexistente, não a um portfólio dedicado da Pulso. O token atual não possui `business_management`, então a categoria desse portfólio não foi inferida nem alterada. Antes de continuar o smoke brasileiro, criar ou selecionar um Business Portfolio dedicado à Pulso e gerar os ativos de teste dentro dele.



## Publicação do painel de plataforma em 01/09/2026

O commit candidato `4301f75` foi publicado no ambiente controlado com autorização explícita para revisão visual.

- backend Railway: deployment `36541a2a-b1ac-4c7b-82cc-dbc5e09f4884`;
- painel Cloudflare Pages: `https://pulso-panel-controlled.pages.dev`;
- deployment Pages gerado: `https://44997db7.pulso-panel-controlled.pages.dev`;
- `/health`: `200 {"status":"ok"}`;
- `/readiness`: `200 {"status":"ready","database":"ok"}`;
- `SALES_WORKER_ENABLED=false` permaneceu aplicado;
- rota `/api/platform/tenants` sem sessão retorna `401`, como esperado;
- migration `0013_platform_admin_invites.sql` aplicada no Neon controlado, elevando o ledger para 13 migrations;
- tabela `platform_admins` existe; o único `PLATFORM_ADMIN` do MVP foi ativado em 01/09/2026 a partir de uma identidade Neon Auth real, sem registrar dados pessoais neste documento.

O serviço Railway ainda usa configurações antigas salvas no próprio serviço. O deployment manifest mostrou `preDeployCommand=null`, `healthcheckPath=null` e `startCommand="pnpm --filter @pulso/api dev"`, mesmo com `railway.json` versionado. Por isso, nesta publicação o `pnpm release:check` precisou ser executado manualmente depois do deploy. Não assumir que o `railway.json` será aplicado nesse serviço até alinhar a configuração do Railway.

O frontend pode ser aberto pela URL pública do Pages. O bootstrap do único `PLATFORM_ADMIN` foi concluído em 01/09/2026 usando a identidade Neon Auth escolhida pelo administrador da Pulso. Como essa identidade foi criada manualmente no Neon sem senha, o login passou a oferecer o fluxo nativo de definição/recuperação de senha do Managed Better Auth. Resend continua sem credencial/domínio real e não foi usado nesta publicação.

## Administração da plataforma e convites

O candidato implementa um único `PLATFORM_ADMIN` global, fora das memberships de clientes. O acesso é criado por `pnpm --filter @pulso/api bootstrap:platform-admin`, usando uma identidade Neon Auth já existente. Não existe endpoint web para promover super-admin.

O modo suporte exige seleção explícita da empresa, mantém a identidade Pulso e registra entrada/saída e ações auditáveis. Não há impersonação do proprietário. Suspender uma empresa preserva seus dados, bloqueia operação comercial e mantém o suporte disponível para diagnóstico e administração de acesso.

OWNER e MEMBER usam convite com token seguro. No início comercial, o painel devolve o link bruto somente uma vez ao admin quando Resend não está configurado; o admin envia esse link manualmente. O PostgreSQL guarda apenas o SHA-256, renovar invalida o token anterior e nenhum endpoint permite recuperar o token bruto depois. Resend continua suportado como transporte automático opcional para quando o volume justificar.

O candidato `4d875b3` adicionou definição/recuperação de senha ao login e foi publicado no Cloudflare Pages em 01/09/2026 (`https://59e77640.pulso-panel-controlled.pages.dev`). O endpoint nativo `request-password-reset` respondeu `200` para a identidade administrativa real. Antes do smoke completo de onboarding de clientes, ainda é necessário validar OWNER/MEMBER com o fluxo de link manual. Resend não é requisito para o primeiro go-live.

Em 01/09/2026, o painel recebeu o wordmark oficial da Pulso e a identificação do operador global passou de `Suporte Pulso` para `Admin Pulso` no candidato `54769ea`. A URL canônica foi então migrada para `https://pulsoadm.pages.dev`. O projeto `pulsoadm` recebeu o deployment `https://dadeab00.pulsoadm.pages.dev`, o Neon Auth passou a confiar no novo domínio e a Railway atualizou `WEB_ORIGIN` para `https://pulsoadm.pages.dev` no deployment `8387ceab-df75-4e65-a952-be4b7ed900e8`. Depois da troca, `/health` e `/readiness` responderam `200`, o fluxo `request-password-reset` aceitou origem e redirect do novo domínio com `200`, e o projeto histórico `pulso-panel-controlled` passou a responder `301` para a URL canônica por meio do deployment `https://fff5901a.pulso-panel-controlled.pages.dev`.

## Verificação integrada e landing de 02/09/2026

O candidato integrado `integration/pulso-release-candidate` passou nos checks da PR #87 com preflight e engineering verdes. A verificação operacional confirmou `/health` e `/readiness` em HTTP 200, `WEB_ORIGIN` apontando para `https://pulsoadm.pages.dev`, `AUTH_COOKIE_SAME_SITE=none`, Neon/PostgreSQL, Neon Managed Better Auth e Backblaze B2 configurados no Railway. `SALES_WORKER_ENABLED=false` permaneceu aplicado.

O `onboarding:check base` passou ao receber `VITE_API_BASE_URL=https://pulsoapi-production-846f.up.railway.app`, que pertence ao frontend e não ao serviço Railway. A configuração Meta de teste continua presente no ambiente controlado, mas deve ser substituída pelos ativos do novo Business Portfolio legítimo antes do smoke externo real. A credencial direta `OPENAI_API_KEY` foi substituída no ambiente controlado por `AI_GATEWAY_API_KEY`, sem chamada real de IA nesta etapa. Resend permanece opcional porque o onboarding inicial usa convite manual seguro.

A landing comercial foi publicada por deploy direto no projeto Cloudflare Pages `pulso`, em `https://pulso-ewb.pages.dev/`. A página respondeu HTTP 200, os 19 testes estáticos passaram e o smoke em Chromium confirmou renderização das seções e CTAs em desktop e viewport mobile. O endereço antigo de GitHub Pages respondeu 404 e deixou de ser referência canônica.

## Rechecagem do número de teste Meta em 03/09/2026

A Graph API foi consultada novamente usando as credenciais já armazenadas no Railway. O bloqueio imediato atual é o access token temporário: a Meta respondeu OAuth `190`, subcode `463`, informando que a sessão expirou em 31/08/2026. Por isso, enquanto esse token não for renovado, não é possível consultar o estado atual do Phone Number ID/WABA nem executar um novo envio real.

A documentação oficial atual da Cloud API confirma que o Test WhatsApp Business Account e o test business phone number criados no onboarding são recursos próprios para desenvolvimento, têm limites relaxados e não exigem método de pagamento para envio de template de teste. O fluxo oficial em `App Dashboard > WhatsApp > API Setup` permite gerar novo token temporário, selecionar o número de origem, adicionar/verificar um destinatário e enviar a primeira mensagem. O token temporário expira rapidamente; depois do smoke deve ser substituído por token de system user com `business_management`, `whatsapp_business_messaging` e `whatsapp_business_management`.

O erro de entrega `130497` observado em 31/08 continua como incidente histórico e deve ser retestado depois da renovação do token. Não concluir que o número de teste permanece bloqueado apenas com base nesse callback antigo. Primeiro renovar o token, verificar o destinatário de teste, enviar `hello_world`, responder pelo WhatsApp do destinatário e observar o webhook atual.

## Reteste do número Meta após renovação do token em 03/09/2026

Depois da renovação de `META_WHATSAPP_ACCESS_TOKEN` no serviço Railway `@pulso/api`, a Graph API voltou a responder HTTP 200. O número de teste `Test Number` aparece como `CLOUD_API`, qualidade `GREEN`, throughput `STANDARD` e `name_status=AVAILABLE_WITHOUT_REVIEW`. O template `hello_world` permanece `APPROVED` e o app `Pulso Controlled Test` continua inscrito na WABA. `SALES_WORKER_ENABLED=false` permaneceu aplicado.

O `health_status` da Test WhatsApp Business Account ainda reporta WABA `BLOCKED` por erro de método de pagamento e Business `LIMITED` por verificação empresarial não concluída. Mesmo assim, um novo envio `hello_world` pelo test phone number foi aceito pela Graph API com HTTP 200 e `message_status=accepted`. Em seguida, dois POSTs de callback chegaram a `/webhooks/meta/whatsapp` e ambos responderam HTTP 200. O log HTTP do Railway não expõe o payload de status, portanto a confirmação final de `delivered` depende da chegada no WhatsApp do destinatário ou de um callback observável com status no runtime.

Próximo passo do smoke: o destinatário responde `oi` ao número de teste. Confirmar que o webhook persiste a mensagem no tenant `pulso-controlled-test`. O worker continua desligado até a OpenAI ser configurada e o smoke de entrada estar concluído.

## Smoke de entrada WhatsApp concluído em 03/09/2026

Após o destinatário responder `oi` ao número de teste da Meta, um novo POST chegou a `/webhooks/meta/whatsapp` e respondeu HTTP 200. A mensagem foi persistida no Neon como `INBOUND`, tipo `text`, no tenant `pulso-controlled-test`, com `external_message_id` e conversa associados. A checagem de idempotência não encontrou nenhum `external_message_id` duplicado no período do teste.

`SALES_WORKER_ENABLED=false` permaneceu aplicado durante todo o smoke, portanto nenhuma resposta automática foi tentada. Isso valida o caminho real WhatsApp do destinatário -> Meta Cloud API -> webhook Railway -> resolução pelo Phone Number ID -> Neon PostgreSQL. O próximo passo para validar resposta real do bot é configurar a allowlist do contato autorizado, publicar o adapter do AI Gateway com autorização explícita e só então habilitar o worker temporariamente no ambiente controlado.

## Primeiro envio real de áudio em 04/09/2026

O primeiro áudio enviado no WhatsApp foi recebido e persistido como mensagem `audio`, mas não criou `message_media` nem avançou o job comercial. A investigação confirmou que o webhook chegou às 15:25:43Z, antes do deployment CLI atual entrar em serviço às 15:27:24Z.

Nesse intervalo, o Railway estava atendendo com um deployment automático da branch `main`, commit `2bd29b0`, criado após alteração manual de variável no serviço. Essa versão é anterior ao pipeline multimodal atual e, com o worker pausado, persistiu a mensagem sem os metadados de mídia necessários para download e transcrição. O áudio original não pode ser reprocessado pelo pipeline atual porque o `external_media_id` não foi armazenado por aquela versão.

O deployment atual `ccede4e2-7bc2-44cc-90cc-91d1953b1395` foi enviado pela CLI a partir de `integration/pulso-release-candidate` e contém o pipeline multimodal, o adapter do Vercel AI Gateway e a allowlist controlada. Alterações futuras de variáveis no Railway não devem disparar um deployment automático de `main` durante o smoke; usar `--skip-deploys` e publicar o candidato atual explicitamente quando uma mudança de runtime exigir restart.

## Primeiro smoke real do agente em 04/09/2026

O primeiro inbound real após ativar temporariamente o worker chegou ao webhook e foi persistido no tenant `pulso-controlled-test`, com `Pulso Demo` e Playbook `0.1-demo` ativos. A allowlist reconheceu o contato autorizado e o Motor gerou e persistiu uma `SalesTurnDecision` para a geração 1. O envio outbound não ocorreu porque a Meta recusou a chamada com HTTP 401.

O diagnóstico direto na Graph API confirmou `OAuthException` código `190`, subcódigo `467`: a sessão do access token está inválida porque o usuário fez logout. O problema está no token Meta, não no Vercel AI Gateway nem no Playbook. A decisão gerada permaneceu salva no job, `send_state=NONE`, e o job foi marcado como processado com `last_error=Meta rejected message with HTTP 401`.

Depois da renovação manual do token, a Graph API voltou a responder HTTP 200 para `/me` e para o Phone Number ID, com qualidade `GREEN`. A decisão já persistida da geração 1 foi reaberta para um reenvio controlado usando o próprio worker, mas com o adapter `decide` substituído por um bloqueio explícito que falharia se qualquer nova geração de IA fosse tentada. O runtime reutilizou a decisão existente e a Meta aceitou o envio. O job terminou com `send_state=SENT`, `last_error=NULL`, e a mensagem outbound foi persistida com `external_message_id`. Nenhuma nova chamada ao AI Gateway ocorreu nesse reenvio.

Para evitar consumo adicional enquanto o token é renovado, `SALES_WORKER_ENABLED` voltou para `false` e o candidato atual foi republicado no Railway. `/health` e `/readiness` voltaram a responder 200. Não enviar nova mensagem de teste até substituir `META_WHATSAPP_ACCESS_TOKEN` por um token válido e revalidar a Graph API.

## Playbook Pulso Demo ativado em 04/09/2026

O tenant técnico `pulso-controlled-test` passou a usar o nome interno `Pulso Demo` e recebeu o Playbook `0.1-demo`, versionado em `docs/clients/pulso-demo/PLAYBOOK.md`. Antes da ativação, esse tenant não possuía Playbook ativo. O Playbook da Robinson & Robinson não foi copiado, alterado nem ativado nesse tenant.

A versão demo vende a própria Pulso pela experiência da conversa. Ela entende o negócio do interessado, identifica gargalos do atendimento no WhatsApp, explica apenas capacidades confirmadas, oferece uma mini simulação quando a pessoa quiser testar e encaminha proposta/preço para humano sem inventar condições comerciais. A primeira apresentação usa a identidade Pulso de forma natural e só chama a conversa de demonstração quando isso for perguntado ou necessário.

Após a ativação, o banco confirmou `0.1-demo` como Playbook ativo, `SALES_WORKER_ENABLED=false` e zero jobs de conversa pendentes. Nenhuma chamada ao Vercel AI Gateway foi feita nessa operação. O próximo passo é uma janela de smoke real, separadamente autorizada, em que o worker será ligado apenas para o contato presente na allowlist.

## Deploy do adapter do AI Gateway em 03/09/2026

Com autorização explícita, o commit `76cfd12` foi publicado no serviço Railway `@pulso/api` sem alterar variáveis de ambiente. O deployment ativo é `cf7182b6-3e63-4270-bc3b-363caada6588`. Após o deploy, `/health` respondeu 200 com `status=ok` e `/readiness` respondeu 200 com `status=ready` e `database=ok`.

`pnpm onboarding:check conversation` passou usando as variáveis reais do Railway. `AI_GATEWAY_API_KEY` e `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` estão presentes, `SALES_WORKER_ENABLED=false` e o tenant `pulso-controlled-test` permanece com zero jobs de conversa pendentes. Nenhuma geração, transcrição, consulta de créditos ou outra chamada autenticada ao Vercel AI Gateway foi executada durante o deploy ou a validação.

Esse deploy deixa o runtime pronto para uma janela de smoke controlada. Ativar o worker e enviar a primeira mensagem real continuam ações separadas e devem acontecer somente com autorização explícita do teste.

## Preparação do AI Gateway sem consumo em 03/09/2026

A `AI_GATEWAY_API_KEY` está presente no serviço Railway `@pulso/api`, mas nenhuma chamada de geração, transcrição, `/v1/credits` ou outro endpoint autenticado de IA foi feita durante a preparação. O runtime candidato foi adaptado para usar `https://ai-gateway.vercel.sh/v1` com `openai/gpt-5.6-luna`; a transcrição usa `/v4/ai/transcription-model`; após o smoke real de áudio, o default passou para `google/gemini-3.5-transcribe` porque o WhatsApp entrega voice notes como `audio/ogg` e o modelo OpenAI rejeitou esse formato com HTTP 400.

Para obedecer ao limite de custo do teste, o worker ganhou `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON`. A checagem acontece antes de mídia e antes de `SalesTurnDecision`; contatos fora da lista não chamam IA. O tenant `pulso-controlled-test` tem duas identidades de contato históricas e zero jobs pendentes no momento desta preparação, então a allowlist precisa apontar manualmente apenas para o contato autorizado antes de ligar o worker. A tentativa de derivar e gravar esse dado pessoal automaticamente foi bloqueada pelo Gatee e não foi contornada.

`pnpm onboarding:check conversation` valida a configuração do primeiro teste restrito sem fazer request ao modelo. `pnpm onboarding:check smoke` continua sendo o gate completo e ainda exige as notificações externas Meta. `SALES_WORKER_ENABLED=false` permanece obrigatório até autorização explícita do teste real.

## Checklist para número de teste Meta

Antes de conectar qualquer ativo controlado:

- [x] backend publicado e `/health` e `/readiness` verdes;
- [x] `SALES_WORKER_ENABLED=false` durante a configuração inicial;
- [x] URL HTTPS do webhook definida;
- [x] verify token e App Secret configurados somente no ambiente;
- [x] Phone Number ID de teste associado ao tenant de teste;
- [x] verificação GET do webhook concluída;
- [x] assinatura e idempotência do POST validadas;
- [x] mensagem de teste persiste no tenant correto;
- [ ] texto, imagem, áudio e documento passam pelo fluxo controlado;
- [x] takeover humano silencia a IA;
- [x] Core Evals e Client Evals continuam verdes depois da configuração.

## Ações que continuam bloqueadas

Criar ou alterar serviços compartilhados na Railway/Cloudflare, configurar secrets em provedores, vincular ativos Meta, conectar o número real da Robinson & Robinson, ativar o worker comercial e liberar tráfego do piloto continuam exigindo autorização explícita. Deploy técnico e go-live são etapas separadas.

## Deployment do transcritor OGG em 04/09/2026

A troca do default de transcrição para `google/gemini-3.5-transcribe` foi publicada no Railway a partir de `integration/pulso-release-candidate`, HEAD `87c7bbd`, no deployment `60c11ccb-737f-4800-baa8-7170f0428b4a`. O serviço voltou a `Online`; `/health` respondeu 200 com `status=ok` e `/readiness` respondeu 200 com banco `ok`.

`SALES_WORKER_ENABLED` permaneceu `false` durante e depois do deploy. `AI_GATEWAY_TRANSCRIPTION_MODEL` não está sobrescrito no Railway, portanto o runtime usa o novo default do código. O job do áudio que falhou com o modelo OpenAI permaneceu congelado para 05/09/2026, sem retry durante esta publicação. Nenhuma chamada autenticada de geração ou transcrição foi executada para validar o deploy.

## Retry de audio apos alinhamento com Gateway v4 em 04/09/2026

O adapter de transcricao passou a enviar `ai-transcription-model-specification-version: 4`, conforme a implementacao oficial atual do `@ai-sdk/gateway`, e a registrar somente codigo/tipo e mensagem curta de erro do provedor. A mudanca foi commitada em `c9b19a8` e publicada no Railway no deployment `722a46ab-ff28-44bb-a6b1-4621f9f70755` com `SALES_WORKER_ENABLED=false`.

No unico retry real autorizado do voice note ja existente, o processamento parou antes do AI Gateway com `Meta media URL lookup failed with HTTP 401`. Uma validacao separada da Graph API retornou `OAuthException` codigo `190`, subcodigo `463`, informando que o access token da Meta havia expirado. Portanto esse retry nao executou transcricao nem geracao de resposta e nao consumiu credito de IA.

O job foi congelado por um dia e o worker voltou para `false` no deployment `846632b3-4996-455f-adc3-8126262b206a`. A proxima tentativa deve ocorrer somente depois de renovar `META_WHATSAPP_ACCESS_TOKEN` e validar o token contra a Graph API. O teste deve reutilizar o mesmo audio e continuar limitado ao contato allowlisted.

## Entrada guiada do Pulso Demo em produção em 13/09/2026

Com autorização explícita para produção, a PR #104 (`feat: add guided WhatsApp entry flow`) foi mergeada em `main` no commit `b7c1e54d8e5e70208c6b5c34a8fa7ed3985cdc0a`.

Antes do merge, o `release-check` oficial foi executado contra o PostgreSQL de produção e aplicou `0015_playbook_entry_flow.sql`, deixando o ledger com 15 migrations. A migration adiciona a configuração versionada do fluxo de entrada, o marcador de entrega da abertura por conversa e os metadados de resposta interativa. Ela foi aplicada antes do código novo porque o serviço Railway ainda está com `preDeployCommand=null`.

O merge disparou automaticamente o deployment Railway `fbc36005-fcf5-43d8-86f1-029b04ed2565` do serviço `@pulso/api`. O deployment terminou com `SUCCESS` usando o commit `b7c1e54`. Depois do deploy, `/health` respondeu `200 {"status":"ok"}` e `/readiness` respondeu `200 {"status":"ready","database":"ok"}`.

O tenant `Pulso Demo` passou então a usar o Playbook `0.4-demo`, publicado com `docs/clients/pulso-demo/PLAYBOOK.md` e `docs/clients/pulso-demo/ENTRY-FLOW.json` como fontes. O Playbook publicado recebeu o ID `2f02ae4a-4b5e-44ab-8332-3a11d8710324`. A auditoria do banco confirmou `entry_flow` ativo com três mensagens.

A abertura guiada envia duas mensagens de texto e uma mensagem interativa. A terceira mensagem oferece os caminhos `Quero contratar`, `Ver como funciona` e `Tirar dúvidas`, informa que o contato também pode mandar áudio e mantém o link canônico `https://pulso-ewb.pages.dev/`. O clique é persistido como rota explícita e validado contra os IDs publicados no Playbook antes da IA responder. A abertura não chama o modelo e é marcada como concluída somente depois da confirmação da última mensagem pela Meta, evitando repetição em retries.

Contatos que já possuíam histórico antes desta ativação podem receber a abertura uma vez na próxima mensagem recebida. Depois que `entry_flow_sent_at` é preenchido, a conversa segue normalmente e o menu não é reenviado. Playbooks de outros tenants sem `entry_flow` mantêm o comportamento anterior.

A validação final confirmou `SALES_WORKER_ENABLED=true`, allowlist controlada com exatamente um contato, zero jobs pendentes e zero jobs com envio `UNCERTAIN`. O modelo efetivo de conversa continua `openai/gpt-5.6-luna` e a transcrição continua `google/gemini-3.5-transcribe`. Nenhum contato fora da allowlist foi liberado neste rollout.

## Liberação da allowlist do Pulso Demo em 14/09/2026

Com autorização explícita para ampliar o teste do Pulso Demo para familiares e outros contatos, a variável `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` foi removida do serviço Railway `@pulso/api` no ambiente `production`. No runtime atual, ausência dessa variável significa que o worker não filtra contatos por WhatsApp User ID antes de processar a conversa.

A alteração de variável não criou deployment automaticamente, então foi executado redeploy explícito do último commit de produção `b7c1e54d8e5e70208c6b5c34a8fa7ed3985cdc0a`. O deployment `e0ae52b4-ee77-4cc1-bb67-a1954f26fcfd` terminou com `SUCCESS`.

A verificação após a mudança confirmou `SALES_WORKER_ENABLED=true`, allowlist ausente, zero jobs pendentes e zero jobs `UNCERTAIN`. `/health` respondeu `200 {"status":"ok"}` e `/readiness` respondeu `200 {"status":"ready","database":"ok"}`. A partir desta liberação, qualquer contato que escrever para o número conectado ao Pulso Demo pode chegar ao worker e, quando aplicável, gerar consumo de IA conforme o fluxo normal da conversa.

## Restrição da allowlist restaurada em 14/09/2026

Após o teste ampliado com familiares, foi autorizado restaurar a restrição do Pulso Demo para somente o contato principal de teste. O contato foi identificado pelo histórico único da própria conversa de teste, sem registrar o número neste documento, e `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` voltou a conter exatamente um WhatsApp User ID.

A variável foi aplicada com `--skip-deploys` e o serviço `@pulso/api` recebeu um redeploy explícito do mesmo commit de produção `b7c1e54d8e5e70208c6b5c34a8fa7ed3985cdc0a`. O deployment `b1cea829-88de-49ca-acd0-f2578e9d8c18` terminou com `SUCCESS`.

A verificação final confirmou `SALES_WORKER_ENABLED=true`, allowlist presente com exatamente um contato, zero jobs pendentes e zero jobs `UNCERTAIN`. `/health` e `/readiness` permaneceram saudáveis. Contatos fora da allowlist voltam a ser descartados antes de mídia e antes de qualquer chamada ao modelo.
