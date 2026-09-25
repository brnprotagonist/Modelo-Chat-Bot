# Meta/WhatsApp — causa raiz do callback indisponível

Data: 25/09/2026

## Motivo da investigação

Após a migração de custo da issue #193, surgiu a hipótese de que o app Meta da Pulso teria sido excluído e de que isso poderia ter relação com o fluxo `Assumir conversa` (`HUMAN_ACTIVE`). A investigação foi refeita usando sessão autenticada no Meta for Developers, Graph API e estado atual dos endpoints públicos.

## Conclusão

O app **não foi excluído** e o takeover humano **não causou** o incidente.

A interrupção do WhatsApp decorre de um cutover incompleto de infraestrutura:

1. o webhook Meta continua configurado para o callback Railway antigo;
2. esse endpoint Railway agora responde `404 Application not found`;
3. o backend local gratuito que substituiu temporariamente o Railway não está ativo neste momento;
4. o túnel `localhost.run` usado no cutover expirou e responde `503 no tunnel here :(`;
5. o Pages Worker do painel ainda aponta para esse túnel expirado e `/api/me` também responde `503`;
6. a tentativa anterior de atualizar automaticamente o callback usou `META_ADMIN_ACCESS_TOKEN`, que hoje é inválido e retorna OAuth `190` com `Error validating application. Application has been deleted.` Esse erro é da credencial administrativa antiga, não do app Pulso atual.

## Evidências atuais

### App Meta

Na sessão autenticada do Meta for Developers:

- app: `pulso`;
- App ID: `1619050602921458`;
- modo: `Ativo`;
- empresa: `Pulso app`;
- caso de uso WhatsApp presente;
- página `Ações necessárias`: nenhuma ação pendente.

### Token e número usados pelo backend

As variáveis de produção existentes foram consultadas sem imprimir valores secretos. A Graph API v26 respondeu `HTTP 200` para o Phone Number ID configurado:

- número: `+55 13 92007-4656`;
- verified name: `Pulso`;
- quality rating: `GREEN`;
- platform: `CLOUD_API`;
- name status: `AVAILABLE_WITHOUT_REVIEW`.

Portanto, `META_WHATSAPP_ACCESS_TOKEN` e o Phone Number ID atuais continuam válidos.

### WABA e assinatura do app

A WABA configurada respondeu `HTTP 200`:

- nome: `Pulso`;
- account review: `APPROVED`;
- app inscrito: `pulso`, ID `1619050602921458`.

A assinatura do app para `whatsapp_business_account` também respondeu `HTTP 200`. O campo `messages` está inscrito.

### Callback ainda configurado na Meta

A Graph API informou o callback atual:

```text
https://pulsoapi-production-846f.up.railway.app/webhooks/meta/whatsapp
```

O endpoint público antigo responde atualmente:

```text
GET /health    -> HTTP 404 Application not found
GET /readiness -> HTTP 404 Application not found
```

Logo, callbacks do WhatsApp são enviados para um destino que não está mais servindo a aplicação.

### Backend gratuito temporário

A issue #193 havia migrado temporariamente API + Eve para a máquina do Gate e publicado a API via `localhost.run`.

Na checagem atual:

- não existe listener local nas portas `3000` ou `3002`;
- não existe processo/túnel `localhost.run` ativo;
- o último túnel conhecido responde `HTTP 503` com `no tunnel here :(`;
- `https://pulsoadm.pages.dev/api/me` também retorna esse `503`, mostrando que o painel continua dependente do túnel expirado.

### Por que apareceu “Application has been deleted”

`META_ADMIN_ACCESS_TOKEN` foi validado separadamente:

```text
GET /me -> HTTP 401
OAuthException code 190
Error validating application. Application has been deleted.
```

O mesmo token retorna `is_valid=false` no `debug_token` consultado com o App ID/secret atual da Pulso.

Ao mesmo tempo, o app `1619050602921458` aparece ativo no Meta for Developers, o App Secret atual autentica a consulta de subscriptions e o token WhatsApp atual consulta Phone Number/WABA normalmente. Portanto, o erro de “application deleted” pertence à credencial administrativa antiga usada na automação do cutover; não prova exclusão do app Pulso atual.

## Relação com `Assumir conversa`

Nenhuma.

O endpoint de takeover da Pulso altera somente a autoridade da conversa para o estado humano. O envio humano usa o mesmo sender oficial do WhatsApp; o fluxo não remove app, WABA, número, webhook ou subscription Meta.

O incidente é de infraestrutura/callback, não de estado `AI_ACTIVE`/`HUMAN_ACTIVE`.

## Próxima correção necessária

Para restabelecer o canal sem Railway pago, a solução precisa garantir um backend público estável e depois atualizar, no mesmo cutover:

1. API + worker/Eve realmente ativos;
2. URL pública persistente e saudável;
3. Pages Worker apontando para essa URL;
4. callback Meta apontando para `/webhooks/meta/whatsapp` nessa mesma origem;
5. credencial administrativa Meta válida para futuras alterações automatizadas;
6. handshake do webhook e smoke real WhatsApp -> webhook -> Neon -> IA -> WhatsApp -> painel.

Não executar a troca do callback ou vinculação de ativos Meta sem autorização operacional explícita.
