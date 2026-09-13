# Onboarding Meta / WhatsApp — Robinson & Robinson

Data: 28/08/2026
Status: **PRODUCT DEFINITION GATE APROVADO; ativos reais continuam bloqueados até ambiente controlado funcional e smoke test preparado**.

Antes deste checklist do piloto real, concluir o ambiente e o número de teste conforme `PROVIDER-ACCOUNT-ONBOARDING.md`.


## 0. Novo número controlado pela Pulso — 10/09/2026

A Pulso já possui um novo número móvel/eSIM dedicado ao ambiente controlado. Esse número ainda não deve ser cadastrado no WhatsApp Business App. O próximo passo é adicioná-lo diretamente à WhatsApp Business Platform / Cloud API.

Para evitar herdar o estado problemático da WABA de teste anterior, usar um **Business Portfolio dedicado à Pulso** e uma WABA vinculada a esse portfólio. Não reutilizar a WABA antiga que registrou bloqueio/limitação no smoke de agosto/setembro. Não preencher dados empresariais fictícios para contornar verificações da Meta.

A documentação oficial consultada em 10/09/2026 confirma que:

- em `App Dashboard > WhatsApp > API Setup`, o app pode ser conectado a uma WABA existente ou a uma nova;
- um número comercial precisa ser verificado para envio, usando código recebido por SMS ou ligação de voz;
- o token temporário gerado em API Setup é apenas para testes e expira rapidamente;
- para uso estável, criar um System User no Business Portfolio, atribuir os ativos do WhatsApp e gerar token apropriado;
- portfólios novos começam com limite reduzido de números e podem ter esse limite ampliado conforme verificação/uso.

Fontes oficiais:

- https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/
- https://developers.facebook.com/docs/whatsapp/cloud-api/phone-numbers/

### Sequência de vinculação do novo número

1. Acessar `developers.facebook.com/apps` e abrir o app dedicado à Pulso. Se ainda não existir um app no novo Business Portfolio, criar um app com o caso de uso WhatsApp.
2. Em `WhatsApp > API Setup`, conectar o app à WABA do Business Portfolio dedicado à Pulso.
3. Em `From`, escolher `Add phone number` / adicionar novo número.
4. Preencher o perfil comercial solicitado pela Meta com dados verdadeiros e o nome de exibição desejado para o número.
5. Selecionar Brasil e informar o novo número em formato internacional.
6. Solicitar o código por SMS. Se o SMS não chegar, usar ligação de voz.
7. Informar o código recebido e concluir a verificação do número. Nunca salvar o OTP no GitHub.
8. Guardar fora do GitHub o `Phone Number ID` e o `WhatsApp Business Account ID` exibidos em API Setup.
9. Gerar um token temporário somente para provar a primeira chamada. Não tratá-lo como credencial de produção.
10. Em Business Settings, criar um System User, atribuir o app/WABA e gerar um token permanente com as permissões necessárias para mensageria e administração do WhatsApp. Guardar o token somente no Railway/cofre.
11. No app Meta, configurar o webhook com o callback Pulso `https://pulsoapi-production-846f.up.railway.app/webhooks/meta/whatsapp` e o mesmo `META_WEBHOOK_VERIFY_TOKEN` já guardado no ambiente Railway. Assinar o campo `messages`.
12. Atualizar no Railway, sem versionar valores, `META_WHATSAPP_ACCESS_TOKEN`, `META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_BUSINESS_ACCOUNT_ID` e demais identificadores aplicáveis. Manter `SALES_WORKER_ENABLED=false`.
13. Associar o novo `Phone Number ID` apenas ao tenant controlado e rodar `pnpm onboarding:check conversation` com as credenciais carregadas de forma segura.
14. Fazer primeiro um smoke de entrada com o worker desligado. Confirmar WhatsApp -> Meta -> Railway -> Neon -> Painel. Só depois abrir uma janela controlada para resposta automática.

Em 10/09/2026, antes da vinculação do novo número, o backend canônico respondeu `200` em `/health` e `/readiness`.

## Objetivo

Evitar que a integração real da Robinson & Robinson vire uma nova rodada de arquitetura. Quando o runtime estiver aprovado, este checklist guia apenas a vinculação dos ativos Meta e a validação do canal.

Os nomes exatos de telas/campos do painel da Meta devem ser conferidos no momento do onboarding, pois a interface do provedor pode mudar. As invariantes abaixo são do produto.

## 1. Pré-requisitos da empresa

Confirmar antes de iniciar:

- Business Portfolio que será usado pela empresa;
- acesso administrativo autorizado;
- número comercial que será conectado;
- disponibilidade para receber códigos/chamadas de verificação quando o onboarding exigir;
- nome público e informações empresariais exigidas pela Meta;
- política/aviso de privacidade e canal de contato aplicável;
- proprietário treinado sobre `AI_ACTIVE`, `HUMAN_ACTIVE`, orçamento e pagamento.

O WhatsApp comercial registrado no Playbook é a referência do piloto, mas nenhuma migração/vinculação deve ser iniciada sem confirmar que o número está pronto para o procedimento real.

## 2. Ativos Meta necessários

No onboarding real, registrar no cofre de configuração operacional — nunca no GitHub — os identificadores/segredos necessários para:

- aplicação Meta;
- WhatsApp Business Account;
- número/Phone Number ID;
- token de acesso usado pelo backend;
- App Secret para validações aplicáveis;
- verify token escolhido pela Pulso para o handshake do webhook.

O backend deve resolver o tenant pela integração/número configurado; não por `tenant_id` enviado pelo cliente.

## 3. Webhook

Antes de apontar o número real:

- backend Railway publicado e saudável;
- callback HTTPS público definido;
- verify token configurado no ambiente;
- endpoint de verificação testado;
- autenticação/validação do webhook implementada;
- idempotência por evento/mensagem externa testada;
- persistência ocorre antes de qualquer processamento que possa responder ao cliente;
- retries não geram resposta duplicada.

Só depois disso habilitar as assinaturas/eventos necessários no app Meta.

## 4. Envio

Validar primeiro em ambiente controlado:

- texto simples;
- status de envio/erro;
- imagem;
- áudio/voice note de entrada;
- documento quando fizer parte do cenário de teste;
- resposta humana pelo Painel ADM;
- bloqueio da IA durante `HUMAN_ACTIVE`;
- comportamento fora da janela de atendimento quando template for exigido.

Templates só devem ser criados para casos realmente necessários pelo MVP. Reativação outbound está fora do escopo.

## 5. Número real da Robinson & Robinson

Sequência operacional desejada:

```text
ambiente controlado aprovado
→ confirmar ativos e responsáveis Meta
→ vincular/configurar número real
→ salvar IDs/segredos apenas no ambiente
→ validar webhook sem resposta comercial automática
→ testar envio/recebimento com responsáveis
→ carregar Playbook aprovado
→ executar Client Evals aplicáveis
→ smoke test completo
→ autorização explícita de go-live
```

Durante a configuração, manter uma forma operacional de impedir resposta automática até o smoke test estar concluído.

## 6. Smoke test final do canal

O teste real precisa provar, no mínimo:

```text
cliente envia mensagem
→ webhook recebe uma vez de forma idempotente
→ mensagem persiste no tenant correto
→ IA responde usando Playbook vigente
→ resposta chega ao WhatsApp
→ conversa aparece no painel
→ cliente envia mídia
→ contexto é interpretado sem inventar fato
→ pedido de orçamento cria pendência
→ usuário autorizado aprova no painel
→ IA apresenta o valor aprovado
→ cliente envia comprovante
→ pagamento permanece PENDING_VERIFICATION
→ usuário autorizado confirma
→ oportunidade vira WON
→ conversa vira HUMAN_ACTIVE
→ nova mensagem do cliente NÃO recebe resposta da IA
```

Qualquer falha crítica interrompe a autorização do piloto.

## 7. Coexistence

Coexistence com o WhatsApp Business App está fora das dependências do MVP. Não atrasar o piloto para implementar esse caminho. Se for avaliado no futuro, precisa preservar autorização do backend e Conversation Lock.

## 8. O que não pode ficar para descobrir no dia do go-live

- URL do backend;
- segredo/verify token do webhook;
- como pausar a IA;
- como assumir conversa;
- como confirmar pagamento;
- como identificar falha de webhook;
- como reverter versão da aplicação;
- como restaurar dados;
- quem possui acesso aos provedores.

Esses itens pertencem à estrutura Pulso, não ao Playbook da tapeçaria.

Em 10/09/2026, o onboarding do novo número chegou à tela Meta **Etapa 2 > Configurar webhooks**. Preencher `URL de callback` com `https://pulsoapi-production-846f.up.railway.app/webhooks/meta/whatsapp` e `Verificar token` com o mesmo `META_WEBHOOK_VERIFY_TOKEN` armazenado no Railway. O endpoint respondeu `403` a um token de teste incorreto, confirmando que a verificação de token está ativa.

### Incidente de verificação do novo eSIM em 10/09/2026

Durante a adição do novo número Correios Celular à Meta, nem o OTP por SMS nem a ligação de voz da Meta chegaram, embora o aparelho mostre o eSIM como ativo.

A documentação oficial do Correios Celular consultada em 10/09/2026 informa que a leitura do QR Code ativa o chip virtual no aparelho e que a linha pode levar até 24 horas para ficar ativa. Em caso de dificuldade, o suporte oficial atende em `*288` a partir da própria linha ou `10543` de qualquer operadora. A FAQ também confirma que, mesmo após expiração de recarga no primeiro estágio, a linha ainda recebe chamadas e SMS, portanto a ausência de OTP deve ser diagnosticada primeiro como provisionamento/recepção da linha ou entrega do remetente Meta, não como falta de pacote de dados.

Antes de repetir tentativas na Meta, validar fora da Meta:

1. a linha Correios está habilitada no aparelho e com sinal, sem `SOS`/`Sem Serviço`;
2. uma ligação comum feita de outro telefone para o novo número toca;
3. um SMS comum enviado de outro telefone para o novo número chega;
4. `*288` pode ser chamado usando a linha Correios.

Se ligação ou SMS comuns não chegarem, acionar Correios Celular e pedir checagem de provisionamento de SMS e voz de entrada do eSIM novo. Se ambos funcionarem, revisar o formato do número na Meta e tratar a falha como entrega do OTP Meta, sem trocar arquitetura do Pulso.

Fontes oficiais:

- https://www.correioscelular.com.br/e-sim/
- https://www.correioscelular.com.br/sobre-e-faq/
- https://developers.facebook.com/docs/whatsapp/cloud-api/phone-numbers/

### Rate limit de OTP da Meta em 10/09/2026

Depois de a linha Correios Celular passar a receber SMS e chamadas normalmente, a Meta passou a exibir `You have requested a verification code too many times. Please try again later.` durante a verificação do novo número. Isso confirma que o bloqueio atual está no rate limit de solicitação de código da Meta, não no provisionamento do eSIM.

A documentação oficial da Cloud API confirma os métodos `SMS` e `VOICE` para `/PHONE_NUMBER_ID/request_code`, mas não publica, nessa referência, um cooldown exato para esse bloqueio de excesso de solicitações. Para não prolongar o rate limit, não alternar repetidamente entre SMS e ligação e não continuar clicando em reenviar. Procedimento operacional adotado: aguardar pelo menos 24 horas desde a última tentativa antes de solicitar um único novo código. Se ainda houver bloqueio após essa janela, registrar o erro e abrir suporte na Meta em vez de tentar contornar o rate limit.

Não usar outro número, recriar WABA ou tentar chamadas repetidas à API como forma de burlar esse limite. O número já provou capacidade de receber SMS e voz; a prioridade é preservar a vinculação correta e esperar o throttle expirar.

### Novo número adicionado com sucesso em 13/09/2026

O novo número dedicado da Pulso foi adicionado e verificado com sucesso no app da Pulso pela Meta. A partir deste ponto, o onboarding sai da etapa de propriedade do número e entra na ativação técnica da Cloud API.

A documentação oficial atual da Meta, revisada em 13/09/2026, diferencia adicionar/verificar o número de **registrá-lo para uso da Cloud API**. Depois da verificação, ainda é necessário concluir o registro do `Phone Number ID`, usando o endpoint de registro quando aplicável, configurar o token permanente de System User e assinar o webhook `messages`.

Próxima sequência operacional:

1. em `WhatsApp > API Setup`, selecionar o novo número e registrar fora do GitHub o `Phone Number ID` e o `WhatsApp Business Account ID`;
2. confirmar se o painel já mostra o número como registrado/Cloud API; se não, concluir `POST /PHONE_NUMBER_ID/register` com um PIN de verificação em duas etapas mantido fora do Git;
3. criar ou reutilizar um System User do Business Portfolio e gerar token permanente com `business_management`, `whatsapp_business_messaging` e `whatsapp_business_management`;
4. configurar/confirmar o webhook em `https://pulsoapi-production-846f.up.railway.app/webhooks/meta/whatsapp` e assinar `messages`;
5. substituir no Railway apenas os valores Meta do número antigo pelos valores do novo número, mantendo `SALES_WORKER_ENABLED=false`;
6. associar o novo `Phone Number ID` ao tenant `pulso-controlled-test` e validar entrada real antes de ligar a IA.

Em 13/09/2026, antes dessa troca de credenciais, `/health` e `/readiness` do backend canônico responderam HTTP 200.

### Sessão de navegador para concluir a integração em 13/09/2026

A sessão de navegador controlada pelo Gatee foi aberta em `developers.facebook.com/apps`, mas a Meta redirecionou para a tela de login do Facebook. O próximo passo exige autenticação interativa do titular da conta. Credenciais, senha, códigos 2FA e tokens não devem ser enviados ao assistente nem versionados. Após o titular concluir o login na sessão, o Gatee pode continuar a navegação para selecionar o app Pulso, coletar apenas os identificadores não secretos necessários, configurar webhook/assinatura `messages` e orientar a geração segura do token de System User.

### Handoff remoto de autenticação Meta em 13/09/2026

Como o titular estava sem acesso à máquina do Gate, foi aberta uma sessão isolada do `agent-browser` na tela oficial de login da Meta e o dashboard interativo foi exposto temporariamente por um túnel ngrok protegido por Basic Auth. Nenhuma credencial de Facebook/Meta, código 2FA, cookie de sessão ou token foi salvo no repositório. O túnel deve ser encerrado assim que o titular concluir a autenticação, antes de continuar a configuração da Cloud API.

### Handoff remoto Meta em 13/09/2026

O painel remoto apresentou limitação de teclado para colagem e pontuação. A sessão foi movida para o fluxo oficial de recuperação da Meta por número de celular, sem registrar credenciais no repositório.

Login concluído pelo titular em 13/09/2026; o túnel remoto temporário foi encerrado após autenticação.

### Tela atual do app Pulso em 13/09/2026

O titular confirmou acesso ao app `pulso` no Meta for Developers. A tela mostra o painel principal com o caso de uso `Conectar-se com os clientes pelo WhatsApp` já personalizado. Próximo passo na interface atual: abrir `Casos de uso`, entrar em `Conectar-se com os clientes pelo WhatsApp` e seguir `Conectar no WhatsApp > Início rápido > Começar a usar a API`, que redireciona para `Configuração da API`.

### Etapa 2 de produção visível em 13/09/2026

Na interface atual do app `pulso`, o caso de uso `Conectar no WhatsApp` está com `Integrar com API` selecionado. O próximo item da navegação lateral é `Etapa 2. Configuração da produção`, onde serão concluídos número de produção, webhook e demais parâmetros antes do smoke real.

### Configuração técnica confirmada em 13/09/2026

A inspeção autenticada do app `pulso` confirmou que a configuração de produção já aponta para o callback canônico `https://pulsoapi-production-846f.up.railway.app/webhooks/meta/whatsapp`, com verify token preenchido, e que o campo `messages` está assinado na versão v26.0.

A WABA de produção da Pulso é `1640575967533187` e o novo `Phone Number ID` é `1290327164166427`. A interface da Meta mostra o novo número como inscrito nos webhooks. O System User `Employee` possui acesso total ao app `pulso` e às contas do WhatsApp de teste e de produção.

No Railway, `META_WHATSAPP_PHONE_NUMBER_ID` e `META_WHATSAPP_BUSINESS_ACCOUNT_ID` foram atualizados com `--skip-deploys`, portanto nenhuma publicação/restart foi disparado. `SALES_WORKER_ENABLED=false` foi confirmado. O novo Phone Number ID também foi associado ao tenant técnico `pulso-controlled-test` no Neon, mantendo a integração antiga para preservar o histórico de teste.

O token atualmente armazenado no Railway não autentica mais na Graph API: uma consulta segura ao novo Phone Number ID retornou HTTP 401. Um novo token permanente de System User foi gerado na Meta com expiração `Nunca` e as permissões `business_management`, `whatsapp_business_management` e `whatsapp_business_messaging`, mas a camada de segurança da sessão impede transferir automaticamente esse segredo do navegador para o Railway. O titular deve copiar um token permanente diretamente da Meta e colá-lo em `META_WHATSAPP_ACCESS_TOKEN` no Railway sem enviá-lo pelo chat. Depois disso, revalidar Graph API e somente então autorizar o deploy/restart necessário para aplicar as novas variáveis ao runtime.

### Token e assinatura da WABA validados em 13/09/2026

Após o titular atualizar `META_WHATSAPP_ACCESS_TOKEN` no Railway, a Graph API v26 passou a responder HTTP 200 para o novo Phone Number ID. A Meta reportou o número `+55 13 92007-4656`, nome verificado `Pulso`, `code_verification_status=VERIFIED`, `quality_rating=GREEN` e `platform_type=CLOUD_API`.

O deploy automático disparado pela alteração da variável concluiu com o serviço `@pulso/api` online. `/health` e `/readiness` responderam HTTP 200 e `SALES_WORKER_ENABLED=false` permaneceu confirmado.

Uma verificação explícita de `/{WABA_ID}/subscribed_apps` retornou inicialmente zero inscrições. A WABA de produção foi então inscrita no app via `POST /{WABA_ID}/subscribed_apps`, que respondeu HTTP 200 `success=true`; nova consulta retornou uma entrada de `whatsapp_business_api_data`. O novo Phone Number ID permanece associado ao tenant `pulso-controlled-test`, com baseline de zero mensagens inbound antes do primeiro smoke real.

### Primeiro smoke real e correção de assinatura em 13/09/2026

O primeiro envio real do titular não apareceu no Neon. A investigação confirmou que o app estava publicado, o callback permanecia configurado e o campo `messages` estava marcado como assinado na UI, mas `GET /{WABA_ID}/subscribed_apps` não retornava nenhum app naquele momento. Portanto a mensagem parou antes do backend.

A WABA de produção foi reinscrita no app `pulso` via Graph API com `POST /{WABA_ID}/subscribed_apps?subscribed_fields=messages` usando o token permanente armazenado no Railway. A operação respondeu HTTP 200 `success=true`. Três consultas subsequentes, separadas por alguns segundos, retornaram de forma estável uma inscrição para o app ID `1619050602921458`. Como o primeiro envio ocorreu antes dessa correção, ele não serve para validar o caminho final e deve ser reenviado após a inscrição persistente.

### Segundo smoke real e causa raiz confirmada em 13/09/2026

O segundo envio real também não apareceu no Neon. A WABA, porém, estava inscrita corretamente no app `pulso`, o número estava `CONNECTED`, `VERIFIED`, `GREEN` e `CLOUD_API`, e o endpoint de verificação do webhook respondeu HTTP 200 com o verify token do Railway.

A causa raiz foi confirmada por `appsecret_proof`: o `META_APP_SECRET` armazenado no Railway não corresponde ao app `pulso` atual. A Graph API retornou `Invalid appsecret_proof provided in the API argument`. Como o backend valida a assinatura `X-Hub-Signature-256` dos webhooks usando esse segredo, eventos legítimos da Meta são rejeitados antes da persistência. O titular precisa copiar manualmente a `Chave Secreta do Aplicativo` em `Configurações do app > Básico` e substituir `META_APP_SECRET` no Railway. O segredo não deve ser enviado por chat nem versionado.

### App Secret corrigido e webhook assinado validado em 13/09/2026

Após o titular substituir `META_APP_SECRET` no Railway pela chave do app `pulso`, a prova `appsecret_proof` passou e confirmou que o segredo corresponde ao app atual. O deploy automático do Railway concluiu com `@pulso/api` online e `/health` e `/readiness` em HTTP 200; `SALES_WORKER_ENABLED=false` permanece mantido.

Um POST sintético vazio, assinado com HMAC-SHA256 usando o segredo de produção e sem mensagens no payload, foi enviado ao webhook real. O endpoint respondeu HTTP 200 `EVENT_RECEIVED`, confirmando que a validação `X-Hub-Signature-256` funciona com o segredo novo e sem criar conversa ou mensagem falsa. A WABA continua inscrita no app `1619050602921458`. Falta apenas repetir o envio real do WhatsApp para validar entrega Meta -> webhook -> Neon.

### Smoke inbound real concluído em 13/09/2026

Após corrigir `META_APP_SECRET`, o titular reenviou `oi teste pulso 1309` para o número de produção `+55 13 92007-4656`. O evento chegou ao webhook e foi persistido no Neon como `INBOUND`, tipo `text`, no tenant técnico `pulso-controlled-test`, associado ao novo Phone Number ID. O `external_message_id` apareceu exatamente uma vez, confirmando idempotência no smoke.

A conversa permaneceu em `AI_ACTIVE`, mas nenhuma mensagem outbound foi criada após o inbound porque `SALES_WORKER_ENABLED=false` continua configurado. O job da conversa avançou para uma nova geração e permaneceu sem processamento dessa geração, como esperado com o worker pausado. Com isso, o caminho Meta -> webhook assinado -> resolução por Phone Number ID -> Neon está validado com tráfego real. O próximo passo opcional é um smoke controlado de resposta por IA, que exige autorização explícita antes de ligar temporariamente o worker e gerar custo de IA/outbound.

### Smoke de IA bloqueado por deploy antigo em 13/09/2026

Com autorização explícita, `SALES_WORKER_ENABLED` foi habilitado temporariamente apenas para o contato presente em `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON`. O deploy gerado pela alteração de variável recompilou a fonte configurada no Railway e o runtime falhou antes de chamar a IA com validação de ambiente exigindo `OPENAI_API_KEY`. Nenhuma resposta outbound foi enviada e o worker foi imediatamente devolvido para `false`; o serviço voltou `Online`.

A causa raiz não é falta de credencial: o código do release candidate usa `AI_GATEWAY_API_KEY` e o Railway já possui essa variável. A inspeção de metadata do Railway mostrou que o serviço `@pulso/api` continua ligado à branch `main`, commit `2bd29b08320ca62b2a7f95d8cfd9194e338ca7a8`, anterior ao commit `76cfd12` que migrou o Motor para o Vercel AI Gateway. Assim, qualquer mudança de variável recompila o backend antigo. O release candidate `integration/pulso-release-candidate` está 189 commits à frente de `main`, sem commits atrás, e a PR #87 está aberta, `MERGEABLE`, `CLEAN`, com checks `preflight` e `engineering` verdes. Corrigir produção exige autorização explícita para integrar/publicar esse candidato; não criar `OPENAI_API_KEY` apontando para a Vercel, pois isso contradiz o contrato de configuração do repositório.

### Smoke controlado de IA concluído em 13/09/2026

A PR #92 foi mergeada em `main` no commit `99caf97`, corrigindo a causa que permitia mídia pendente histórica bloquear turnos de texto futuros. A regressão foi comprovada primeiro em RED no CI (`downloadAttempts = 2`) e depois em GREEN com `preflight` e `engineering` aprovados. O fix limita mídia pendente ao mesmo burst de 1,2 s da mensagem-alvo, reutilizando a janela já definida pelo Message Burst Collector.

Após o deploy do commit `99caf97`, o smoke de conversa passou com `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` restrita ao contato autorizado. O worker processou a geração pendente, executou uma decisão real pelo Vercel AI Gateway usando o modelo OpenAI configurado e enviou uma resposta real pela Meta Cloud API. O job terminou com `processed_generation = generation`, `send_state = SENT` e sem `last_error`. Em seguida `SALES_WORKER_ENABLED` voltou para `false`; o último deployment permaneceu `SUCCESS`, `/health` e `/readiness` responderam HTTP 200.

O ambiente usa `AI_GATEWAY_API_KEY` e não possui `OPENAI_API_KEY`. Portanto o custo do smoke foi debitado dos créditos do Vercel AI Gateway, ainda que o modelo chamado seja da OpenAI; não houve consumo de saldo direto de uma conta OpenAI.

### Janela de teste contínuo autorizada em 13/09/2026

Por autorização explícita do usuário, `SALES_WORKER_ENABLED` foi deixado em `true` para permitir uma conversa de teste contínua no WhatsApp até nova instrução de parada. A allowlist permanece restrita a um único contato autorizado, evitando consumo por terceiros durante a janela. O runtime usa `openai/gpt-5.6-luna` como modelo principal e `google/gemini-3.5-transcribe` como transcritor padrão para voice notes `audio/ogg` do WhatsApp. Após o deploy, `/health` e `/readiness` responderam HTTP 200.
