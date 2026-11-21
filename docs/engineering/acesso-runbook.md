# Runbook de acesso — login e cadastro

Data: 18/11/2026
Status: **CÓDIGO ENTREGUE; CONFIGURAÇÃO DE PRODUÇÃO PENDENTE**.

O código da milestone Login e cadastro está na `main`. A configuração das contas externas, do Neon Auth e do servidor continua pendente. O checklist deste runbook é a lista do que falta, não um registro do que já foi feito.

## Escopo

Este runbook cobre:

- Resend: domínio, chave e troca de chave;
- webhook do Neon Auth para os e-mails de acesso;
- verificação obrigatória de e-mail e revogação de sessão no Neon Auth;
- Cloudflare Turnstile no cadastro e no pedido de código de "esqueci a senha";
- Google OAuth do "Continuar com Google";
- atendimento de cliente que não recebe o código;
- migrations e limpeza de ambiente.

O comportamento do produto está em `docs/product/ACCESS-CONTROL.md`.

## 1. Checklist de produção

Execute na ordem. A ordem evita a janela em que ninguém recebe o código.

- [ ] **Migrations:** aplicar `0051_tour_views` e `0052_access_rate_limits` no banco real com `pnpm release:migrate-and-check`. A `0052` cria `access_rate_limits`.
- [ ] **Deploy do código:** API e painel no mesmo commit. Sem a API nova, `/webhooks/neon-auth` responde 404.
- [ ] **Resend:** domínio `dashblock.fun` verificado, chave criada e `RESEND_API_KEY` e `RESEND_FROM` no servidor. Ver seção 2.
- [ ] **Webhook do Neon Auth:** endpoint apontando para `https://<api>/webhooks/neon-auth` com o evento `send.otp`. Ver seção 3.
- [ ] **Verificação obrigatória:** Neon Auth com e-mail obrigatório e confirmação por código. Ver seção 4.
- [ ] **Revogação no reset:** Neon Auth com "Revoke sessions on password reset" ligado. Ver seção 4.
- [ ] **Turnstile:** widget criado e as duas chaves nos lugares certos, no cadastro e no "esqueci a senha". Ver seção 5.
- [ ] **Google:** OAuth Client e trusted domain configurados, `GOOGLE_AUTH_ENABLED=true`. Ver seção 6.
- [ ] **Limpeza:** remover `ASSISTANT_CATALOG_TENANT_SLUG` de `/etc/pulso/runtime.env`. O código não lê mais essa variável.
- [ ] **Smoke real:** um cadastro de teste recebe o código em português de `nao-responda@dashblock.fun`, confirma o e-mail e cria a empresa. Um reset de senha encerra outra sessão aberta.

A conta de administração do Brian precisa estar com e-mail confirmado antes de ligar a exigência (seção 4).

## 2. Resend

### 2.1 Verificar o domínio

1. No painel do Resend, adicione o domínio `dashblock.fun`.
2. Copie os registros SPF e DKIM para o DNS do Cloudflare.
3. Espere o Resend mostrar o domínio como verificado.
4. Remetente em produção: `Pulso <nao-responda@dashblock.fun>`.

Sem o domínio verificado, o Resend recusa o envio e a API registra `access email delivery failed`.

### 2.2 Criar a chave

1. Crie uma API key com permissão só de envio.
2. Grave no servidor, com root 600:

```bash
sudo sh -c 'test -f /etc/pulso/runtime.env && cp /etc/pulso/runtime.env /etc/pulso/runtime.env.bak'
sudoedit /etc/pulso/runtime.env
```

Adicione as duas linhas, com o valor real só no servidor:

```text
RESEND_API_KEY=<chave>
RESEND_FROM=Pulso <nao-responda@dashblock.fun>
```

3. Reinicie a API: `sudo systemctl restart pulso-api`.
4. Confira que a rota subiu. O log da API não mostra o valor da chave.

O Resend entrega quatro e-mails: código de verificação, código de redefinir senha, aviso "Você já tem conta" e convite da equipe.

### 2.3 Trocar a chave (rotação)

Troque a chave sem derrubar o acesso:

1. Crie a chave nova no Resend, com a mesma permissão de envio.
2. Substitua `RESEND_API_KEY` em `/etc/pulso/runtime.env`.
3. Reinicie a API.
4. Faça um cadastro de teste e confirme que o código chega.
5. Revogue a chave antiga no Resend.

Se o envio falhar depois da troca, o log mostra `access email delivery failed`. Volte a chave anterior, reinicie a API e investigue com calma.

### 2.4 Sem a chave

Sem `RESEND_API_KEY` e `RESEND_FROM`, a API não monta `/webhooks/neon-auth` e não envia e-mail de acesso. Os convites voltam para o modo manual com link copiável.

Por isso a ordem do checklist importa: **não configure o webhook do Neon Auth antes da chave do Resend**. Com o webhook ligado e sem a rota, o Neon Auth deixa de enviar o e-mail dele e o cliente não recebe nada.

## 3. Webhook do Neon Auth

### 3.1 Configurar

1. Confirme que `RESEND_API_KEY` e `RESEND_FROM` estão no ambiente e que a API reiniciou.
2. No Neon Console, abra Auth → Webhooks.
3. Cadastre a URL `https://<api>/webhooks/neon-auth`.
4. Marque o evento `send.otp`.

O Neon Auth assina cada entrega com Ed25519. A API confere os cabeçalhos `x-neon-signature`, `x-neon-signature-kid` e `x-neon-timestamp` no corpo bruto (`apps/api/src/access-emails/neon-webhook.ts`). A chave pública vem de `{NEON_AUTH_BASE_URL}/.well-known/jwks.json`.

O Neon Auth aceita uma diferença de até 5 minutos no timestamp. Relógio do servidor errado derruba a assinatura.

### 3.2 Conferir

1. Peça um código pelo painel.
2. O log mostra `access email sent`.
3. O e-mail chega com a marca Pulso e o código de 6 dígitos.

Respostas da rota:

| Resposta | Significado |
| -------- | ----------- |
| 200 `sent` | A API enviou pelo Resend. |
| 200 `duplicate` | O mesmo `event_id` já foi tratado. |
| 200 `ignored` | Evento sem e-mail de acesso, como SMS. |
| 401 | Assinatura inválida. |
| 503 | JWKS fora do ar ou o Resend recusou o envio. |

O Neon Auth retenta uma entrega por até 15 segundos. A API mantém uma marca em memória por 24 horas para o mesmo `event_id` e envia esse id ao Resend como `Idempotency-Key`: um reinício da API entre as tentativas não repete o e-mail. O código é o mesmo e expira em 15 minutos.

### 3.3 Falhas comuns

- **404 no webhook:** a API não tem as duas variáveis do Resend. Cadastre a variável, reinicie e cadastre o webhook de novo.
- **401 em toda entrega:** `NEON_AUTH_BASE_URL` está errado ou o JWKS mudou. Confira o valor e a saída de `curl -fsS {NEON_AUTH_BASE_URL}/.well-known/jwks.json`.
- **503 `webhook_verification_unavailable`:** a API não alcança o JWKS. Verifique rede e DNS do servidor.
- **E-mail não chega, mas o log diz `sent`:** o problema está na entrega do Resend. Abra o painel do Resend e veja o destinatário.

## 4. Verificação e sessões no Neon Auth

No Neon Console, configure:

1. **E-mail obrigatório:** verificação de e-mail como obrigatória.
2. **Confirmação por código:** o fluxo usa código de 6 dígitos, não link.
3. **Revogação no reset:** a opção que encerra as outras sessões quando a senha é redefinida.

Antes de ligar a exigência:

- conte as contas não verificadas em `neon_auth`, só leitura, e registre a contagem no PR;
- confirme que a conta de administração do Brian está verificada;
- confirme que o cliente de teste tem acesso ao e-mail.

Contas existentes não verificadas recebem o código no próximo login. O painel abre a tela do código sozinho.

Depois do reset, o backend lê a sessão sem o cookie de cache (`apps/api/src/auth/neon.ts`). Uma sessão revogada recebe 401 na hora, mesmo que a aba ainda mostre o painel.

Para conferir a revogação: abra duas janelas com a mesma conta, redefina a senha numa delas e recarregue a outra. A segunda volta para o login.

## 5. Turnstile

1. No painel da Cloudflare, abra Turnstile → Add widget.
2. Nome: `Pulso painel`. Domínio: `pulsoadm.dashblock.fun`. Modo: Managed.
3. Guarde a site key e a secret key fora do Git.
4. `TURNSTILE_SECRET_KEY` vai para `/etc/pulso/runtime.env` e pede reinício da API.
5. `VITE_TURNSTILE_SITE_KEY` é lida na build do painel. A site key é pública e fica em `UBUNTU_ENV` de `scripts/publish-release.py`; troque lá e publique uma release nova.

As duas chaves andam juntas:

- só a secret liga a exigência no servidor, no cadastro e no pedido de código de senha;
- só a site key mostra o widget nas telas de acesso;
- sem nenhuma das duas, o cadastro e o "esqueci a senha" funcionam como antes.

Se o widget não carregar, a tela do cadastro ou da redefinição mostra "Não foi possível carregar a verificação. Recarregue a página." (`apps/web/src/access-form.tsx`).

Para desligar o captcha sem mudar código, remova as duas variáveis e publique de novo.

## 6. Google OAuth

1. No Google Cloud Console, crie um projeto e uma tela de consentimento externa com nome "Pulso", logo e e-mail de suporte.
2. Crie um OAuth Client do tipo Web.
3. Use o redirect URI `{NEON_AUTH_BASE_URL}/callback/google`.
4. No Neon Console, cadastre o provider Google com o Client ID e o secret.
5. Inclua a origem do painel (`WEB_ORIGIN`) nos trusted domains do Neon Auth.
6. Ligue `GOOGLE_AUTH_ENABLED=true` em `/etc/pulso/runtime.env` e reinicie a API.

O botão "Continuar com Google" só aparece quando `/api/auth/capabilities` responde `google: true`. Desligado é o padrão, e o login por e-mail e senha continua igual.

O Google não libera empresa sozinho. O backend continua exigindo e-mail confirmado e membership.

Se o Neon Auth recusar vincular uma conta que já usa e-mail e senha, a tela mostra "Esta conta usa e-mail e senha — entre por aqui.".

## 7. Cliente que não recebe o código

Siga na ordem. Não peça a senha nem o código ao cliente.

1. **Confira o endereço.** A tela mostra "Enviamos um código para <e-mail>". Se estiver errado, use "Usar outro e-mail" e refaça.
2. **Peça para olhar o spam.** O remetente é `Pulso <nao-responda@dashblock.fun>`.
3. **Confira o painel do Resend.** Procure o destinatário em Emails.
   - `delivered`: o e-mail saiu. O problema está na caixa do cliente.
   - `bounced`: o endereço não existe ou recusou a mensagem. Peça outro e-mail.
   - `complained`: o cliente marcou como spam. Peça outro e-mail.
4. **Confira o log da API** com `sudo journalctl -u pulso-api -n 200 --no-pager` e procure:
   - `access email sent`: a API entregou ao Resend;
   - `access email delivery failed`: o Resend recusou. Confira chave e domínio;
   - nenhuma linha do webhook: o Neon Auth não chamou a API. Confira a seção 3;
   - `webhook_verification_unavailable`: a API não alcança o JWKS.
5. **Espere o limite.** São 5 pedidos por hora por e-mail. Depois disso a resposta é 429, e a tela mostra "Muitas tentativas. Tente de novo em N minutos.". Espere a janela ou use outro endereço.
6. **Código expirado.** O código vale 15 minutos. Use "Reenviar código" e aguarde a contagem de 60 segundos.
7. **Conta existe e está confirmada?** No Neon Console, confira a conta e o estado do e-mail. Se o e-mail está correto e a caixa recusa tudo, a verificação manual no Neon Console é o último recurso. Registre o atendimento.
8. **Sem saída.** Se o cliente não recebe nenhum e-mail e não sabe a senha, escale para o Brian. O painel não cria senha e o backend não tem rota para isso.

Se o Resend estiver fora do ar por muito tempo, a saída de emergência é desligar a verificação obrigatória no Neon Auth com autorização do Brian. Contas já confirmadas não são afetadas. Religue assim que o envio voltar.

## 8. Reverter

- **E-mails de acesso:** remova `RESEND_API_KEY` e `RESEND_FROM`, reinicie a API e desligue o webhook no Neon Auth. Os convites voltam ao link manual.
- **Turnstile:** remova as duas chaves e publique o painel.
- **Google:** `GOOGLE_AUTH_ENABLED=false` e reinicie a API. O botão some.
- **Verificação obrigatória:** volte para opcional no Neon Console, com autorização do Brian.

Nenhuma reversão pede migration destrutiva. A tabela `access_rate_limits` pode ficar no banco.

## 9. Prova

- `CI=1 pnpm exec playwright test e2e/access-journey.spec.ts e2e/login.spec.ts` com `TEST_DATABASE_URL` apontando para um banco novo preparado por `apps/api/tests/prepare-e2e-db.ts`.
- `e2e/access-journey.spec.ts` percorre cadastro, código, empresa, saída, login, esqueci a senha, código, senha nova, Minha conta e saída.
- O mesmo cenário falha se uma etapa quebrar. A prova local do `AGENTS.md` continua valendo.
