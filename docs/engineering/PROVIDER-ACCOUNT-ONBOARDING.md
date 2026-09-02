# Criação e vinculação das contas do ambiente controlado

Status em 01/09/2026: Railway, Neon e Cloudflare Pages controlados vinculados; backend e painel candidatos publicados e login cross-site validado em Chromium. O bucket privado Backblaze B2 `pulso-controlled-media` está configurado no Railway e passou por autenticação real e smoke S3 de upload, HEAD e exclusão. OpenAI e a regularização de uma WABA Meta apta ao Brasil continuam no smoke real. Este documento não autoriza conexão do número real da Robinson & Robinson nem go-live.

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

Depois do Neon existir, Railway receberá as variáveis de backend e usará `railway.json` do repositório. O health gate é `/readiness`.

Definir `AUTH_COOKIE_SAME_SITE` explicitamente no Railway. Enquanto o painel usar `pages.dev` e a API usar `up.railway.app`, usar `none`. O proxy do Neon Auth força `Secure` nesse modo e o backend rejeita mutações `/api/*` sem o `Origin` exato de `WEB_ORIGIN`. Quando painel e API compartilharem o mesmo site por domínio próprio, voltar para `strict`.

### 2. Neon

Criar o projeto PostgreSQL controlado e habilitar a autenticação administrativa usada pelo painel.

Guardar fora do GitHub:

- `DATABASE_URL`;
- `NEON_AUTH_BASE_URL`.

Gerar `NEON_AUTH_COOKIE_SECRET` com pelo menos 32 caracteres. Esse valor é um segredo da aplicação, não deve ser copiado para Cloudflare ou GitHub.

Antes de qualquer smoke, rodar migrations, `pnpm release:check` e o drill de backup/restore em destino descartável.

### 3. Cloudflare

O projeto Pages canônico do painel é `pulsoadm`, publicado por deploy direto em `https://pulsoadm.pages.dev` e apontando para a API Railway controlada. O projeto histórico `pulso-panel-controlled` permanece apenas como redirecionamento HTTP 301 para a URL canônica. O login real Pages -> Railway foi validado em Chromium.

Os domínios `https://pulsoadm.pages.dev` e `https://pulso-panel-controlled.pages.dev` estão cadastrados como domínios confiáveis no Neon Auth durante a transição. `WEB_ORIGIN` usa somente `https://pulsoadm.pages.dev`. A API key temporária usada no onboarding inicial do Neon foi revogada.

O Pages recebe somente a configuração pública necessária ao frontend:

- `VITE_API_BASE_URL`, apontando para o backend Railway controlado.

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


### 4. Resend

Resend envia somente convites administrativos de OWNER e MEMBER. Ele não armazena senha e não decide autorização.

Configuração no painel do Resend:

1. usar a conta administrativa canônica da Pulso;
2. em `Domains`, adicionar um domínio que a Pulso controle no DNS; para e-mail transacional, preferir um subdomínio dedicado;
3. copiar para o provedor DNS exatamente os registros apresentados pelo Resend e aguardar o status de envio ficar verificado; SPF e DKIM fazem parte da autenticação de envio;
4. em `API Keys`, criar uma chave exclusiva para convites com permissão somente de envio e, quando disponível, restringi-la ao domínio verificado;
5. definir um remetente da Pulso dentro do domínio verificado, por exemplo `Pulso <convites@dominio-verificado>`;
6. salvar somente no Railway:
   - `RESEND_API_KEY`;
   - `RESEND_FROM`.

Não usar `pages.dev` como domínio de envio. O domínio remetente precisa ter DNS controlado pela Pulso para que os registros do Resend possam ser verificados.

O link do convite leva o token no fragmento `#invite=...`. O token bruto não entra no banco nem em logs. O PostgreSQL guarda apenas o SHA-256. O aceite exige uma sessão Neon Auth com o mesmo e-mail do convite.

O adapter envia versão HTML com identidade Pulso e fallback texto. A suíte automatizada valida o payload, mas não prova entrega real. Depois das duas variáveis entrarem no Railway, executar um smoke de convite OWNER e outro MEMBER para destinatários reais e confirmar entrega, abertura do link, criação do acesso e aceite único.

Referências oficiais de operação: `https://resend.com/pricing`, `https://resend.com/docs` e `https://resend.com/changelog/new-api-key-permissions`.

### 5. OpenAI

Criar um projeto/chave exclusivos do ambiente controlado. Não reutilizar chave pessoal nem chave de outro produto.

Salvar no Railway:

- `OPENAI_API_KEY`;
- `OPENAI_MODEL`, com `gpt-5.6-luna` como default aprovado do MVP;
- `OPENAI_TRANSCRIPTION_MODEL`.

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
| `OPENAI_API_KEY` | OpenAI | Railway | sim |
| `OPENAI_MODEL` | Pulso | Railway | não |
| `OPENAI_TRANSCRIPTION_MODEL` | Pulso | Railway | não |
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

Quando OpenAI, número Meta de teste e o object storage estiverem preparados:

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
Resend -> Railway
OpenAI -> Railway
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
- [x] migrations e `release:check` verdes no Neon controlado;
- [x] backup/restore em banco Neon descartável registrado;
- [x] painel Cloudflare publicado e apontando apenas para o backend controlado;
- [x] bucket B2 controlado configurado, privado e validado com smoke S3 real;
- [ ] Resend com domínio/remetente verificado e credencial exclusiva do ambiente controlado;
- [ ] smoke real de entrega de convite OWNER/MEMBER pelo Resend;
- [ ] OpenAI key exclusiva do ambiente controlado;
- [x] Meta webhook validado com worker pausado;
- [x] número Meta de teste associado ao tenant controlado;
- [ ] `pnpm onboarding:check smoke` verde;
- [x] `SALES_WORKER_ENABLED=false` durante a preparação atual;

## Depois do smoke

Se texto, mídia, orçamento, pagamento e handoff passarem sem falha crítica, preparar o onboarding da Robinson conforme `META-WHATSAPP-ONBOARDING.md`.

Nessa segunda etapa, confirmar com Daniel os ativos empresariais e o número real. Vincular esses ativos continua separado do deploy técnico e exige autorização explícita antes da ação compartilhada.
