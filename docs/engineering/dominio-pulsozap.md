# Domínio pulsozap.online — mapa, corte e consoles externos

Data: 15/12/2026.
Status: **CÓDIGO ENTREGUE; CORTE NO SERVIDOR E NOS CONSOLES PENDENTE**.

O domínio novo entra ao lado dos antigos. Nenhum hostname antigo muda.
Não há janela sem serviço: o corte só adiciona DNS, rotas de túnel e
variáveis novas. Os endereços já cadastrados na Meta, na AmploPay, no
Neon Auth e nos links enviados continuam funcionando.

## Mapa final de URL

| URL pública | Serve | Origem no servidor |
| --- | --- | --- |
| `https://pulsozap.online/` | Site institucional (pasta `landing/`) | Servidor estático (4173), diretório `landing/` da release |
| `https://pulsozap.online/painel/` | Painel administrativo (SPA) | Servidor estático (4173), `apps/web/dist` sem o prefixo |
| `https://pulsozap.online/painel/cadastro` | Cadastro (rota do SPA) | Idem, fallback SPA sob `/painel/` |
| `https://pulsozap.online/painel/ligar-ia` | Rotas absolutas antigas do SPA | Idem (`/conectar`, `/perfil`, `/conectar/retorno` também) |
| `https://pulsozap.online/admin` | Porta da administração da plataforma | Redirect 302 para `/painel/`; quem manda é a sessão `PLATFORM` |
| `https://pulsozap.online/privacidade/` | Política de privacidade | `apps/web/dist/privacidade/` (`/privacidade` sem barra redireciona) |
| `https://pulsozap.online/api/*` | API do painel | API (3000) pelo túnel |
| `https://pulsozap.online/webhooks/meta/whatsapp` | Webhook do WhatsApp (Meta/Kapso) | API (3000) pelo túnel |
| `https://pulsozap.online/webhooks/neon-auth` | Webhook do Neon Auth (e-mails) | API (3000) pelo túnel |
| `https://pulsozap.online/webhooks/amplopay` | Webhook da AmploPay | API (3000) pelo túnel |
| `https://pulsozap.online/health` | Liveness | API (3000) pelo túnel |
| `https://pulsozap.online/readiness` | Readiness (consulta o banco) | API (3000) pelo túnel |
| `https://www.pulsozap.online/*` | Redirect 301 para `https://pulsozap.online` com o mesmo caminho e a mesma query | Servidor estático (4173) pelo túnel; nada é servido em `www` |

`https://www.pulsozap.online` é bônus. Nada depende dele: só redireciona.

Hosts antigos, sem mudança:

| URL pública antiga | Serve |
| --- | --- |
| `https://pulsoadm.dashblock.fun/*` | Painel na raiz; `/api/*` para a API; `/privacidade/` continua |
| `https://pulso-api.dashblock.fun/*` | API na raiz, inclusive webhooks e `/health` |
| `https://pulso-ewb.pages.dev/` | Landing antiga no Cloudflare Pages; sem publicação nova |

## Como um build só serve os dois formatos

O painel é compilado uma vez, com `VITE_API_BASE_URL` vazia.

- A API é relativa à mesma origem (`/api/...`). Cada host encaminha
  `/api/*` à API pelo túnel. O navegador nunca sai do host aberto.
- Os assets têm caminhos `/assets/...`. No domínio novo, o servidor
  estático procura primeiro na landing e depois no painel.
- O prefixo `/painel` é lido em tempo de execução (`panel-base.ts`),
  nunca do build. Na raiz, nada muda. Sob `/painel/`, as rotas
  absolutas (`/ligar-ia`, `/cadastro`, `/#hoje`) ganham o prefixo.
- O manifesto do PWA é referenciado como `/manifest.webmanifest` (raiz)
  nos dois formatos. No domínio novo o servidor estático serve esse
  arquivo com `start_url`/`scope` `/painel/`, para o ícone instalado
  abrir o painel e não a landing; no host antigo fica `/`.
- O servidor estático decide pelo cabeçalho `Host`. Em
  `pulsozap.online`, serve landing, painel e privacidade por caminho.
  Nos demais hosts, o comportamento é o de antes, byte a byte no
  roteamento: painel na raiz e privacidade em `/privacidade/`.
  Decidir por `Host` só afeta apresentação. Autorização continua no
  backend, por sessão e papel, como antes.
- `/admin` redireciona para `/painel/` porque a administração da
  plataforma não é uma rota: é a tela que o painel mostra para a
  sessão `PLATFORM` em qualquer caminho (com login antes, se preciso).
- A API aceita a origem canônica nova mais as antigas
  (`ADDITIONAL_WEB_ORIGINS`). Links gerados pelo servidor (convite,
  redefinição, retorno do WhatsApp, Google, retorno da AmploPay,
  alertas, logo do e-mail) saem de `PANEL_PUBLIC_URL` preservando o
  caminho `/painel`.
- O remetente de e-mail não muda. `RESEND_FROM` continua no domínio
  atual, verificado no Resend.

## Corte na VM e no Cloudflare, nesta ordem

Pré-requisito: os passos 1-2 (DNS e túnel no ar) e a unidade
`pulso-panel.service` atualizada (passo 4) vêm **antes** da release.
Ordem do corte: 1-2, o marcador `/etc/pulso/new-domain-live` (passo 2),
ambiente (passo 3), unidade do painel (passo 4) e só então a release
(passos 5, procedimento normal de `scripts/publish-release.py`).

O `verify_live` do `cutover`/`verify` só confere `pulsozap.online`
(`/health`, `/readiness`, `/api/me`, `/painel/`) quando o marcador
`/etc/pulso/new-domain-live` existe. Sem o marcador, o domínio novo é
pulado com aviso no log e no resultado (`newDomainChecked: false`) e
só os hosts antigos são exigidos. O rollback nunca confere o domínio
novo: um túnel fora do ar não pode virar recuperação manual com a
release anterior já no ar.

1. **Zona DNS.** No Cloudflare, adicione a zona `pulsozap.online`.
   No registrador, delegue para os nameservers da zona. Espere a
   propagação. A zona não pode ter redirect nem regra que desvie o
   tráfego antes do túnel.
2. **Túnel próprio.** A zona `pulsozap.online` fica na conta Cloudflare
   do Brian, e o túnel antigo (`pulso-dashblock`) fica em outra conta. Por
   isso o domínio novo usa o túnel `pulso-zap`, criado nessa conta. Os
   registros `@` e `www` são CNAME com proxy para
   `<id do túnel>.cfargotunnel.com`. Na VM, copie
   `ops/cloudflared/pulso-zap.yml` para `/home/ubuntu/.cloudflared/`, ponha
   a credencial do túnel em `/home/ubuntu/.cloudflared/pulso-zap.json`
   (fora do Git) e ative `ops/systemd/pulso-zap-tunnel.service` como
   serviço do usuário. O túnel `pulso-dashblock` não muda. Com DNS
   propagado e o túnel respondendo em `pulsozap.online`, crie o
   marcador vazio `sudo touch /etc/pulso/new-domain-live`: é ele que
   faz o `cutover`/`verify` da release conferirem o domínio novo.
   Sem o túnel no ar, não crie o marcador.
3. **Ambiente da API** (`/etc/pulso/runtime.env`, nomes apenas):
   - `WEB_ORIGIN` = `https://pulsozap.online`
   - `ADDITIONAL_WEB_ORIGINS` = `https://pulsoadm.dashblock.fun`
   - `PANEL_PUBLIC_URL` = `https://pulsozap.online/painel` (antes: cadastrar
     o redirect URI novo do Google Calendar, ver a tabela de consoles)
   - `WEB_PUSH_SUBJECT` = `https://pulsozap.online/painel` (pode esperar)
   - `KAPSO_WEBHOOK_URL`: trocar o host para `pulsozap.online`
     mantendo o caminho (pode esperar; vale para conexões novas)
   - `AMPLOPAY_CALLBACK_URL`, se definida: conferir o host novo
     (pode esperar)
   Reinicie a API (`pulso-api.service`) só depois do passo 2.
4. **Unidade do painel.** Atualize `/etc/systemd/system/pulso-panel.service`
   com o arquivo de `ops/systemd/pulso-panel.service` desta release:
   `LANDING_DIST=/opt/pulso/current/landing` e
   `VITE_API_BASE_URL` vazia. Rode `daemon-reload` e reinicie
   `pulso-panel.service`. A landing passa a ser servida deste
   diretório; o Cloudflare Pages `pulso` não recebe mais publicação.
5. **Release.** Publique pela sequência normal (`seed`, `prepare`,
   `seal`, `rehearse`, `cutover`, `verify`), só depois dos passos 1-4.
   A preparação compila o painel com a API relativa. O `verify`
   confere os hosts antigos sempre; `pulsozap.online` só com o
   marcador do passo 2 (antes dele, os passos 1-2 ainda não estão no
   ar e exigir o domínio novo travaria o corte — e o rollback, que
   nunca o exige).
6. **Conferência** (todos devem responder antes de divulgar o novo):

   ```bash
   curl -fsS https://pulsozap.online/health
   curl -fsS https://pulsozap.online/readiness
   curl -s -o /dev/null -w '%{http_code}\n' https://pulsozap.online/api/me
   curl -fsS https://pulsozap.online/painel/ -o /dev/null
   curl -fsS https://pulsozap.online/privacidade/ -o /dev/null
   curl -s -o /dev/null -w '%{http_code}\n' https://pulsoadm.dashblock.fun/
   curl -s -o /dev/null -w '%{http_code}\n' https://pulso-api.dashblock.fun/health
   curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://www.pulsozap.online/painel/
   ```

   Esperado: `health` e `readiness` 200 com JSON; `/api/me` sem
   sessão 401 nos dois domínios; `/painel/` e `/privacidade/` 200 no
   novo; `/` no antigo continua o painel; `www` responde 301 para o
   domínio sem `www`. Abra o novo domínio no
   navegador e entre com uma conta real: login, Hoje e uma conversa
   precisam carregar pelo caminho novo.

7. **Rollback.** Volte as variáveis do passo 3, remova o marcador
   `/etc/pulso/new-domain-live` se ele foi criado, e recopie o arquivo
   de túnel anterior (os hosts antigos nunca dependeram do passo 2).
   O build novo também funciona na raiz do host antigo, então nem a
   release precisa voltar. O `verify_live` chamado pelo rollback
   automático nunca confere `pulsozap.online`, com ou sem marcador.

## Mudanças nos consoles externos

O host antigo continua funcionando em todas as linhas. "Pode esperar"
quer dizer que a troca só é obrigatória quando o novo domínio for o
canônico divulgado. Adicionar o novo ao lado do antigo nunca quebra
o antigo.

| Console | Campo | URL nova exata | Quando |
| --- | --- | --- | --- |
| Meta (app Pulso) | Callback do webhook do WhatsApp | `https://pulsozap.online/webhooks/meta/whatsapp` | Pode esperar. Troque só depois do passo 6 conferido; a verificação usa o token já configurado |
| Meta (app Pulso) | App Domains | `pulsozap.online` | Pode esperar, junto do callback |
| Meta (app Pulso) | Privacy Policy URL | `https://pulsozap.online/privacidade/` | Pode esperar; a página já responde 200 no domínio novo |
| Meta (app Pulso) | Website URL | `https://pulsozap.online/` | Pode esperar |
| Neon Auth | Domínios confiáveis (trusted domains) | Adicionar `https://pulsozap.online` mantendo `https://pulsoadm.dashblock.fun` | Junto do corte; é adição, sem janela. `www` não precisa: `www.pulsozap.online` só redireciona 301 para o domínio sem `www` |
| Neon Auth | Webhook `send.otp` | `https://pulsozap.online/webhooks/neon-auth` | Pode esperar. Só troque com `RESEND_API_KEY` e `RESEND_FROM` no ar (ver `acesso-runbook.md` §3) |
| AmploPay | URL do webhook | `https://pulsozap.online/webhooks/amplopay` | Pode esperar; hoje a cobrança está desligada por padrão |
| Google Cloud (cliente "Pulso Agenda") | Redirect URI autorizado | `https://pulsozap.online/api/integrations/google-calendar/callback` | Fazer junto do passo 3, antes de trocar `PANEL_PUBLIC_URL`: o callback é derivado da origem de `PANEL_PUBLIC_URL` (`apps/api/src/integrations-routes.ts`), então, sem o redirect novo já cadastrado, conectar o Google Agenda pelo domínio novo falha. O host antigo continua valendo ao lado |
| Google Cloud (tela de consentimento) | Página inicial e Política de privacidade | `https://pulsozap.online/` e `https://pulsozap.online/privacidade/` | Pode esperar; entra no pedido de verificação |
| Google Cloud | Domínios autorizados / origens JS | Adicionar `pulsozap.online` mantendo o antigo | Pode esperar, junto do redirect |
| Cloudflare Turnstile (widget "Pulso painel") | Hostnames permitidos | Adicionar `pulsozap.online` | Antes de divulgar o novo: sem o host, o captcha do cadastro falha no domínio novo. `www` não precisa: só redireciona 301 antes de qualquer página |
| Kapso | URL do webhook do projeto (`KAPSO_WEBHOOK_URL` na VM) | Mesmo caminho em `https://pulsozap.online/webhooks/meta/whatsapp` | Pode esperar; vale para conexões novas do WhatsApp |
| Playbook publicado (painel, Etapa 3) | Link da landing no fluxo de entrada (`ENTRY-FLOW`) | `https://pulsozap.online/` | Pode esperar. O código já traz o texto novo; a versão publicada no banco muda quando o Playbook for republicado |

O login social pelo Google não existe no painel (ver
`acesso-runbook.md` §6). Se o provedor Google estiver ligado no Neon
Auth, confira lá o redirect dele e adicione o domínio novo do mesmo
jeito: ao lado do antigo.

## O que não muda

- Remetente e domínio do Resend (`dashblock.fun` continua).
- Webhooks já registrados continuam nos hosts antigos até a troca
  manual de cada console.
- Links já enviados a clientes (convites, retorno de conexão,
  alertas) seguem os hosts antigos e continuam válidos.
- O projeto Cloudflare Pages `pulso` continua no ar, só sem
  publicação nova.
