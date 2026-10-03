# Criação e vinculação das contas do ambiente controlado

> **Procedimento de onboarding:** as instruções para manter o worker desligado durante criação/vinculação continuam sendo uma regra de segurança do processo, não uma descrição do ambiente controlado atual. Runtime e modelo vigentes estão em `docs/CURRENT-STATE.md`.

> **Estado operacional em 02/10/2026:** este arquivo preserva o onboarding executado em 01/09 e 15/09, inclusive o caminho Railway/Pages daquela época. Essas referências são **históricas e não devem ser usadas como runbook atual**. Hoje API, Eve e painel rodam na OCI, Railway está fora do caminho operacional e o procedimento vigente é `ops/RUNBOOK.md`. A configuração atual usa `NEON_AUTH_COOKIE_SECRET`, nunca `AUTH_SECRET`.

Status em 01/09/2026: Railway, Neon e Cloudflare Pages controlados vinculados; backend e painel candidatos publicados e login cross-site validado em Chromium. O bucket privado Backblaze B2 `pulso-controlled-media` está configurado no Railway e passou por autenticação real e smoke S3 de upload, HEAD e exclusão. OpenAI e a regularização de uma WABA Meta apta ao Brasil continuam no smoke real. Este documento não autoriza conexão do número real da Robinson & Robinson nem go-live.

Atualização em 15/09/2026: o painel deixou de depender de cookie cross-site no navegador. `pulsoadm.pages.dev` usa um Pages Worker para encaminhar `/api/*` ao Railway, e o bundle do painel usa `VITE_API_BASE_URL=https://pulsoadm.pages.dev`. Não voltar a compilar o painel apontando o navegador diretamente para `up.railway.app`.

## Objetivo

Criar as contas e projetos dos provedores sem misturar o ambiente de teste com o piloto da Robinson & Robinson. O primeiro WhatsApp conectado deve ser um número de teste separado. Daniel entra apenas depois do smoke test controlado.

## Regra de propriedade

Use uma conta administrativa da Pulso para Railway, Neon, Cloudflare, Resend, OpenAI e a aplicação Meta de teste. Não crie esses ativos na conta pessoal de Daniel.

Registre fora do GitHub, em um cofre de senhas ou inventário operacional protegido:

- e-mail proprietário da conta;
- administradores de recuperação;
- nome do workspace/projeto;
- identificadores públicos do projeto;
- onde cada secret foi salvo;
- responsável pela renovação ou revogação de acesso.

Nunca salve token, API key, connection string, App Secret, cookie secret ou credencial do object storage neste repositório.

## Nomes recomendados

Use nomes simples e diferentes do piloto real:

| Provedor | Ambiente controlado |
| --- | --- |
| Railway | `pulso-controlled` |
| Neon | `pulso-controlled` |
| Banco Neon | `pulso_controlled` |
| Cloudflare Pages | `pulso-panel-controlled` |
| Backblaze B2 | `pulso-controlled-media` |
| Resend | domínio/remetente controlado pela Pulso |
| OpenAI project | `pulso-controlled` |
| Meta app | `Pulso Controlled Test` |
| WhatsApp | número de teste separado da Robinson |

Os nomes podem variar se o provedor exigir unicidade. O importante é manter `controlled` explícito e não reutilizar ativos do piloto.

## Ordem de criação

### 1. Railway

Criar a conta/workspace e um projeto vazio para o backend. Ainda não publicar.

Depois do Neon existir, Railway receberá as variáveis de backend e usará `.railway/railway.ts` do repositório. O serviço `@pulso/api` executa migrations no pre-deploy e usa `/readiness` como health gate.

Definir `AUTH_COOKIE_SAME_SITE` explicitamente no Railway. O modo cross-site antigo usava `none`, mas desde 15/09/2026 o navegador fala somente com `pulsoadm.pages.dev` e o Pages Worker encaminha `/api/*` ao Railway. O backend continua rejeitando mutações `/api/*` sem o `Origin` exato de `WEB_ORIGIN`. Depois do smoke de login same-origin em produção, `AUTH_COOKIE_SAME_SITE` pode ser endurecido para `strict` em uma mudança operacional separada.

### 2. Neon

Criar o projeto PostgreSQL controlado e habilitar a autenticação administrativa usada pelo painel.

Guardar fora do GitHub:

- `DATABASE_URL`;
- `NEON_AUTH_BASE_URL`.

Gerar `NEON_AUTH_COOKIE_SECRET` com pelo menos 32 caracteres. Esse valor é um segredo da aplicação, não deve ser copiado para Cloudflare ou GitHub.

Antes de qualquer smoke, rodar migrations, `pnpm release:migrate-and-check` e o drill de backup/restore em destino descartável.

### 3. Cloudflare

O projeto Pages canônico do painel é `pulsoadm`, publicado por deploy direto em `https://pulsoadm.pages.dev`. O arquivo `apps/web/public/_worker.js` encaminha `/api/*` para a API Railway controlada e serve os demais caminhos pelos assets do Pages. O projeto histórico `pulso-panel-controlled` permanece apenas como redirecionamento HTTP 301 para a URL canônica.

Os domínios `https://pulsoadm.pages.dev` e `https://pulso-panel-controlled.pages.dev` estão cadastrados como domínios confiáveis no Neon Auth durante a transição. `WEB_ORIGIN` usa somente `https://pulsoadm.pages.dev`. A API key temporária usada no onboarding inicial do Neon foi revogada.

O Pages recebe somente a configuração pública necessária ao frontend:

- `VITE_API_BASE_URL=https://pulsoadm.pages.dev`, para que autenticação e chamadas do painel sejam same-origin no navegador; o Pages Worker faz o salto server-side até o Railway.

### 3.1 Backblaze B2 / object storage

Criar um bucket privado `pulso-controlled-media` no B2. O backend continua usando `@aws-sdk/client-s3`; o B2 expõe API S3 compatível e a documentação oficial do SDK JavaScript v3 orienta copiar o endpoint dos detalhes do bucket e usar a região correspondente.

O object storage entrega ao backend:

- `OBJECT_STORAGE_ACCESS_KEY_ID`;
- `OBJECT_STORAGE_SECRET_ACCESS_KEY`;
- `OBJECT_STORAGE_BUCKET`;
- `OBJECT_STORAGE_REGION`;
- `OBJECT_STORAGE_ENDPOINT`.

As credenciais ficam no Railway, nunca no bundle do painel. A application key deve ser limitada ao bucket e às operações necessárias para gravar e remover mídia bruta. O bucket não deve ser público.

O cadastro oficial do Backblaze B2 informa que não exige cartão. A página oficial de preços informa que os primeiros 10 GB de storage são gratuitos. Em 01/09/2026, o bucket privado e a application key restrita foram configurados no Railway. A autenticação nativa B2 respondeu `200` e o mesmo par de credenciais passou por `PutObject`, `HeadObject` e `DeleteObject` via `@aws-sdk/client-s3`, com confirmação de `404` após a exclusão do objeto temporário. O smoke completo de imagem, áudio e documento continua separado e ainda depende dos demais provedores do fluxo.


### 4. Convite manual no início comercial

OWNER e MEMBER usam o mesmo token seguro já implementado. Enquanto Resend não estiver configurado, a API devolve o link bruto somente na resposta de criação ou renovação do convite para o admin autorizado. O painel mostra esse link para cópia manual.

Regras:

- o PostgreSQL guarda apenas o SHA-256 do token;
- o link bruto não entra em logs nem pode ser recuperado depois;
- recarregar a página remove o link da interface;
- renovar o convite gera outro token e invalida o anterior;
- o aceite continua exigindo sessão Neon Auth com o mesmo e-mail convidado;
- o convite expira em 7 dias.

O admin pode enviar o link manualmente pelo Gmail, WhatsApp ou outro canal adequado. Para o primeiro grupo de clientes, esse fluxo substitui o Resend sem reduzir a segurança do aceite.

### 4.1 Resend opcional depois

Resend permanece integrado no backend para automatizar convites quando o volume justificar. Nesse momento:

1. adicionar um domínio controlado pela Pulso no Resend e validar SPF/DKIM;
2. criar uma API key exclusiva com permissão somente de envio;
3. definir o remetente da Pulso;
4. salvar `RESEND_API_KEY` e `RESEND_FROM` somente no Railway;
5. executar smoke real de OWNER e MEMBER por e-mail.

Não usar `pages.dev` como domínio de envio. Resend não bloqueia o primeiro go-live comercial.

### 5. OpenAI via Vercel AI Gateway

Para o ambiente controlado, os modelos OpenAI passam pelo Vercel AI Gateway para consumir os créditos já existentes da Pulso. Não reutilizar chave de outro produto.

Salvar no Railway:

- `AI_GATEWAY_API_KEY`;
- `AI_GATEWAY_BASE_URL`, default `https://ai-gateway.vercel.sh/v1`;
- `AI_GATEWAY_MODEL`, conforme `docs/CURRENT-STATE.md`;
- `AI_GATEWAY_TRANSCRIPTION_MODEL`, default `google/gemini-3.5-transcribe`;
- `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` somente durante o smoke controlado, contendo apenas os contatos autorizados a consumir IA.

O Motor continua usando a OpenAI Responses API e structured outputs pelo SDK `openai`, apenas com a base URL do Gateway. Áudio usa o endpoint REST de transcrição do Vercel AI Gateway. A allowlist é checada antes de mídia ou decisão de IA, então contatos fora dela não geram consumo de modelo.

### 6. Meta

Criar a aplicação de teste e preparar o WhatsApp Cloud API com um número diferente do número real da Robinson.

Guardar no Railway:

- `META_APP_SECRET`;
- `META_WEBHOOK_VERIFY_TOKEN`, gerado pela Pulso;
- `META_WHATSAPP_ACCESS_TOKEN`;
- `META_GRAPH_API_VERSION`;
- `META_WHATSAPP_PHONE_NUMBER_ID`;
- `META_WHATSAPP_BUSINESS_ACCOUNT_ID`;
- `META_NOTIFICATION_TEMPLATE_NAME`;
- `META_NOTIFICATION_TEMPLATE_LANGUAGE`, default `pt_BR`;
- `META_NOTIFICATION_RECIPIENTS_JSON`, mapa secreto de `auth_subject` para número E.164 de notificação interna.

O template interno é de utilidade e só avisa que existe uma pendência no painel. Não colocar nome do cliente, valor, comprovante ou outro dado comercial no template. O mapa de destinatários nunca entra no Git; usuários autorizados sem destino externo configurado continuam vendo a pendência no painel e a tentativa externa falha de forma observável.

O primeiro Phone Number ID associado ao tenant controlado precisa ser o número de teste. Não preencher `PILOT_META_PHONE_NUMBER_ID` com o número da Robinson nesta etapa.

Em 31/08/2026, o app `Pulso Controlled Test` e o número de teste da Meta foram validados pela Graph API v26. O número respondeu com qualidade `GREEN`, o template `hello_world` estava `APPROVED`, e envios de template e texto foram aceitos pela API. O tenant separado `pulso-controlled-test` foi criado no Neon, recebeu apenas o Phone Number ID de teste e persistiu com sucesso um webhook assinado no tenant correto. O `onboarding:check base` passou com o worker pausado.

O backend controlado foi publicado e o webhook Meta foi verificado publicamente. O callback real de entrega retornou `failed` com código `130497`. A inspeção posterior de `health_status` mostrou a WABA `BLOCKED` por perfil empresarial incompleto (nome legal, país e website), verificação empresarial pendente e erro no método de pagamento. O número em si está `GREEN`, `CONNECTED` e com vertical `OTHER`.

A conta administrativa usada neste ambiente não representa hoje uma pessoa jurídica verificável da Pulso. Não preencher dados empresariais fictícios nem tentar contornar a verificação. Até existir uma entidade legítima para o ambiente controlado, manter o worker pausado e continuar somente validações que não dependam de entrega externa real. O desenho de produção deve preservar a propriedade da WABA e do número pela empresa cliente, com acesso da Pulso concedido de forma autorizada. A definição final do gate que substitui o smoke externo do número de teste permanece pendente de decisão explícita antes de conectar a Robinson.

## Matriz de configuração

| Variável | Origem | Destino | Secret |
| --- | --- | --- | --- |
| `DATABASE_URL` | Neon | Railway | sim |
| `NEON_AUTH_BASE_URL` | Neon | Railway | não |
| `NEON_AUTH_COOKIE_SECRET` | Pulso | Railway | sim |
| `AUTH_COOKIE_SAME_SITE` | Pulso | Railway | não |
| `WEB_ORIGIN` | Cloudflare Pages | Railway | não |
| `VITE_API_BASE_URL` | Railway | Cloudflare Pages | não |
| `RESEND_API_KEY` | Resend | Railway | sim |
| `RESEND_FROM` | Resend/Pulso | Railway | não |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway | Railway | sim |
| `AI_GATEWAY_BASE_URL` | Pulso | Railway | não |
| `AI_GATEWAY_MODEL` | Pulso | Railway | não |
| `AI_GATEWAY_TRANSCRIPTION_MODEL` | Pulso | Railway | não |
| `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` | Pulso | Railway, somente smoke controlado | sim |
| `META_APP_SECRET` | Meta | Railway | sim |
| `META_WEBHOOK_VERIFY_TOKEN` | Pulso | Railway + configuração Meta | sim |
| `META_WHATSAPP_ACCESS_TOKEN` | Meta | Railway | sim |
| `META_GRAPH_API_VERSION` | Pulso | Railway | não |
| `META_WHATSAPP_PHONE_NUMBER_ID` | Meta | Railway + tenant controlado | não |
| `META_WHATSAPP_BUSINESS_ACCOUNT_ID` | Meta | Railway | não |
| `META_NOTIFICATION_TEMPLATE_NAME` | Meta/Pulso | Railway | não |
| `META_NOTIFICATION_TEMPLATE_LANGUAGE` | Pulso | Railway | não |
| `META_NOTIFICATION_RECIPIENTS_JSON` | Pulso | Railway | sim |
| `OBJECT_STORAGE_ACCESS_KEY_ID` | Backblaze B2 | Railway | sim |
| `OBJECT_STORAGE_SECRET_ACCESS_KEY` | Backblaze B2 | Railway | sim |
| `OBJECT_STORAGE_BUCKET` | Backblaze B2 | Railway | não |
| `OBJECT_STORAGE_REGION` | Backblaze B2 | Railway | não |
| `OBJECT_STORAGE_ENDPOINT` | Backblaze B2 | Railway | não |

`SALES_WORKER_ENABLED=false` durante toda a criação e vinculação. Só mudar para `true` no smoke controlado, depois de webhook, banco, painel, OpenAI, Meta e object storage estarem validados.

## Check antes de vincular

Com as variáveis carregadas apenas na sessão/local seguro, sem criar arquivo `.env` versionado:

```bash
pnpm onboarding:check base
```

Esse check valida a configuração mínima para backend, painel, banco e handshake Meta. Ele só imprime nomes de variáveis ausentes, nunca seus valores.

Quando AI Gateway, número Meta de teste e object storage estiverem preparados para a primeira conversa restrita:

```bash
pnpm onboarding:check conversation
```

Esse check exige `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` e mantém `SALES_WORKER_ENABLED=false`. Ele não chama nenhum modelo. Para o smoke completo com notificações externas, usar:

```bash
pnpm onboarding:check smoke
```

Além de verificar presença, o check de smoke usa o mesmo schema do runtime para validar versão da Graph API, endpoint HTTPS do object storage, JSON e formato dos destinatários internos. Em erro, imprime apenas o nome do campo inválido.

Os dois comandos recusam `SALES_WORKER_ENABLED=true` durante a preparação.

## Ordem de vinculação

Depois das contas criadas:

```text
Neon -> Railway
Railway URL -> Cloudflare Pages
Backblaze B2 -> Railway
Vercel AI Gateway -> Railway
Meta app -> Railway
Railway webhook HTTPS -> Meta
Phone Number ID de teste -> tenant controlado
smoke test completo
Daniel/Robinson -> somente depois
```

Não vincular o número real da Robinson para "adiantar" o processo. O número de teste precisa provar o caminho completo primeiro.

## Gate para começar o smoke

Todos os itens abaixo precisam estar concluídos:

- [x] CI dos PRs de painel, evals e ambiente controlado verde;
- [ ] Railway, Neon, Cloudflare, OpenAI e Meta com proprietário e recuperação registrados fora do GitHub;
- [x] backend Railway publicado no ambiente controlado;
- [x] `/health` e `/readiness` verdes;
- [x] migrations e `release:migrate-and-check` verdes no Neon controlado;
- [x] backup/restore em banco Neon descartável registrado;
- [x] painel Cloudflare publicado e apontando apenas para o backend controlado;
- [x] bucket B2 controlado configurado, privado e validado com smoke S3 real;
- [ ] smoke real de convite manual e aceite de OWNER/MEMBER;
- [ ] OpenAI key exclusiva do ambiente controlado;
- [x] Meta webhook validado com worker pausado;
- [x] número Meta de teste associado ao tenant controlado;
- [ ] `pnpm onboarding:check smoke` verde;
- [x] `SALES_WORKER_ENABLED=false` durante a preparação atual;

## Depois do smoke

Se texto, mídia, orçamento, pagamento e handoff passarem sem falha crítica, preparar o onboarding da Robinson conforme `META-WHATSAPP-ONBOARDING.md`.

Nessa segunda etapa, confirmar com Daniel os ativos empresariais e o número real. Vincular esses ativos continua separado do deploy técnico e exige autorização explícita antes da ação compartilhada.
