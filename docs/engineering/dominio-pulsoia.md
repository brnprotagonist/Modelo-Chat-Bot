# Domínio pulsoia.online — mapa, corte e consoles externos

Data: 15/12/2026.
Status: **CÓDIGO ENTREGUE; CORTE NO SERVIDOR E NOS CONSOLES PENDENTE**.

O domínio novo entra ao lado dos antigos. Nenhum hostname antigo muda.
Não há janela sem serviço: o corte só adiciona DNS, rotas de túnel e
variáveis novas. Os endereços já cadastrados na Meta, na AmploPay, no
Neon Auth e nos links enviados continuam funcionando.

## Mapa final de URL

| URL pública | Serve | Origem no servidor |
| --- | --- | --- |
| `https://pulsoia.online/` | Site institucional (pasta `landing/`) | Servidor estático (4173), diretório `landing/` da release |
| `https://pulsoia.online/painel/` | Painel administrativo (SPA) | Servidor estático (4173), `apps/web/dist` sem o prefixo |
| `https://pulsoia.online/painel/cadastro` | Cadastro (rota do SPA) | Idem, fallback SPA sob `/painel/` |
| `https://pulsoia.online/painel/ligar-ia` | Rotas absolutas antigas do SPA | Idem (`/conectar`, `/perfil`, `/conectar/retorno` também) |
| `https://pulsoia.online/admin` | Porta da administração da plataforma | Redirect 302 para `/painel/`; quem manda é a sessão `PLATFORM` |
| `https://pulsoia.online/privacidade/` | Política de privacidade | `apps/web/dist/privacidade/` (`/privacidade` sem barra redireciona) |
| `https://pulsoia.online/api/*` | API do painel | API (3000) pelo túnel |
| `https://pulsoia.online/webhooks/meta/whatsapp` | Webhook do WhatsApp (Meta/Kapso) | API (3000) pelo túnel |
| `https://pulsoia.online/webhooks/neon-auth` | Webhook do Neon Auth (e-mails) | API (3000) pelo túnel |
| `https://pulsoia.online/webhooks/amplopay` | Webhook da AmploPay | API (3000) pelo túnel |
| `https://pulsoia.online/health` | Liveness | API (3000) pelo túnel |
| `https://pulsoia.online/readiness` | Readiness (consulta o banco) | API (3000) pelo túnel |
| `https://www.pulsoia.online/*` | Mesmo mapa do domínio sem `www` | Servidor estático (4173) e API (3000) pelo túnel |

`https://www.pulsoia.online` é bônus. Nada depende dele.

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
- O servidor estático decide pelo cabeçalho `Host`. Em
  `pulsoia.online`, serve landing, painel e privacidade por caminho.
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

Pré-requisito: esta mudança em produção numa release (procedimento
normal de `scripts/publish-release.py`), com a unidade
`pulso-panel.service` atualizada no passo 4.

1. **Zona DNS.** No Cloudflare, adicione a zona `pulsoia.online`.
   No registrador, delegue para os nameservers da zona. Espere a
   propagação. A zona não pode ter redirect nem regra que desvie o
   tráfego antes do túnel.
2. **Rota do túnel.** Copie `ops/cloudflared/pulso-dashblock.yml`
   deste repositório para `/home/ubuntu/.cloudflared/pulso-dashblock.yml`
   na VM (com o `credentials-file` e o `tunnel:` da VM, que são os do
   arquivo versionado). O arquivo já traz `pulsoia.online` e
   `www.pulsoia.online` por caminho para a API (3000) e para o
   servidor estático (4173), mantendo os dois hostnames antigos.
   Confira no painel do túnel se os public hostnames do domínio novo
   apontam para ele. Reinicie o serviço do túnel do usuário
   (`pulso-dashblock-tunnel.service`). Nada dos hosts antigos muda
   neste passo.
3. **Ambiente da API** (`/etc/pulso/runtime.env`, nomes apenas):
   - `WEB_ORIGIN` = `https://pulsoia.online`
   - `ADDITIONAL_WEB_ORIGINS` = `https://pulsoadm.dashblock.fun`
   - `PANEL_PUBLIC_URL` = `https://pulsoia.online/painel`
   - `WEB_PUSH_SUBJECT` = `https://pulsoia.online/painel` (pode esperar)
   - `KAPSO_WEBHOOK_URL`: trocar o host para `pulsoia.online`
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
   `seal`, `rehearse`, `cutover`, `verify`). A preparação compila o
   painel com a API relativa. O `verify` confere os dois domínios.
6. **Conferência** (todos devem responder antes de divulgar o novo):

   ```bash
   curl -fsS https://pulsoia.online/health
   curl -fsS https://pulsoia.online/readiness
   curl -s -o /dev/null -w '%{http_code}\n' https://pulsoia.online/api/me
   curl -fsS https://pulsoia.online/painel/ -o /dev/null
   curl -fsS https://pulsoia.online/privacidade/ -o /dev/null
   curl -s -o /dev/null -w '%{http_code}\n' https://pulsoadm.dashblock.fun/
   curl -s -o /dev/null -w '%{http_code}\n' https://pulso-api.dashblock.fun/health
   ```

   Esperado: `health` e `readiness` 200 com JSON; `/api/me` sem
   sessão 401 nos dois domínios; `/painel/` e `/privacidade/` 200 no
   novo; `/` no antigo continua o painel. Abra o novo domínio no
   navegador e entre com uma conta real: login, Hoje e uma conversa
   precisam carregar pelo caminho novo.

7. **Rollback.** Volte as variáveis do passo 3 e recopie o arquivo
   de túnel anterior (os hosts antigos nunca dependeram do passo 2).
   O build novo também funciona na raiz do host antigo, então nem a
   release precisa voltar.

## Mudanças nos consoles externos

O host antigo continua funcionando em todas as linhas. "Pode esperar"
quer dizer que a troca só é obrigatória quando o novo domínio for o
canônico divulgado. Adicionar o novo ao lado do antigo nunca quebra
o antigo.

| Console | Campo | URL nova exata | Quando |
| --- | --- | --- | --- |
| Meta (app Pulso) | Callback do webhook do WhatsApp | `https://pulsoia.online/webhooks/meta/whatsapp` | Pode esperar. Troque só depois do passo 6 conferido; a verificação usa o token já configurado |
| Meta (app Pulso) | App Domains | `pulsoia.online` | Pode esperar, junto do callback |
| Meta (app Pulso) | Privacy Policy URL | `https://pulsoia.online/privacidade/` | Pode esperar; a página já responde 200 no domínio novo |
| Meta (app Pulso) | Website URL | `https://pulsoia.online/` | Pode esperar |
| Neon Auth | Domínios confiáveis (trusted domains) | Adicionar `https://pulsoia.online` mantendo `https://pulsoadm.dashblock.fun` | Junto do corte; é adição, sem janela |
| Neon Auth | Webhook `send.otp` | `https://pulsoia.online/webhooks/neon-auth` | Pode esperar. Só troque com `RESEND_API_KEY` e `RESEND_FROM` no ar (ver `acesso-runbook.md` §3) |
| AmploPay | URL do webhook | `https://pulsoia.online/webhooks/amplopay` | Pode esperar; hoje a cobrança está desligada por padrão |
| Google Cloud (cliente "Pulso Agenda") | Redirect URI autorizado | `https://pulsoia.online/api/integrations/google-calendar/callback` | Pode esperar. Só afeta conectar o Google Agenda pelo domínio novo |
| Google Cloud (tela de consentimento) | Página inicial e Política de privacidade | `https://pulsoia.online/` e `https://pulsoia.online/privacidade/` | Pode esperar; entra no pedido de verificação |
| Google Cloud | Domínios autorizados / origens JS | Adicionar `pulsoia.online` mantendo o antigo | Pode esperar, junto do redirect |
| Cloudflare Turnstile (widget "Pulso painel") | Hostnames permitidos | Adicionar `pulsoia.online` (e `www.pulsoia.online`) | Antes de divulgar o novo: sem o host, o captcha do cadastro falha no domínio novo |
| Kapso | URL do webhook do projeto (`KAPSO_WEBHOOK_URL` na VM) | Mesmo caminho em `https://pulsoia.online/webhooks/meta/whatsapp` | Pode esperar; vale para conexões novas do WhatsApp |
| Playbook publicado (painel, Etapa 3) | Link da landing no fluxo de entrada (`ENTRY-FLOW`) | `https://pulsoia.online/` | Pode esperar. O código já traz o texto novo; a versão publicada no banco muda quando o Playbook for republicado |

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
