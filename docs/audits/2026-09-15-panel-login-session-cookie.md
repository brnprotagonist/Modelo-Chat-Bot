# Panel login session cookie incident — 15/09/2026

Status: corrigido e publicado em produção em 15/09/2026.

## Sintoma

Após redefinir a senha do `PLATFORM_ADMIN`, o login do painel ficava em `Entrando…` e depois voltava ao formulário sem abrir o painel e sem explicar o motivo.

## Evidência de produção

Os logs do Railway mostram o fluxo real do teste:

- `POST /api/auth/sign-in/email` retornou `200`, portanto o e-mail e a nova senha foram aceitos;
- imediatamente depois, `GET /api/me` retornou `401`;
- o mesmo padrão se repetiu nas tentativas seguintes.

O frontend estava publicado em `https://pulsoadm.pages.dev` e chamava a API diretamente em `https://pulsoapi-production-846f.up.railway.app`. A sessão do Neon Auth dependia então de um cookie cross-site entre `pages.dev` e `up.railway.app`.

O backend já usava `SameSite=None; Secure`, mas isso não obriga o navegador a aceitar cookies de terceiros. Navegadores que bloqueiam esse tipo de cookie conseguem concluir o `sign-in` e, ainda assim, perder a sessão antes de `/api/me`.

O painel também tratava `loadSession() === null` como se nada tivesse acontecido, por isso o usuário não recebia erro visível depois do login aceito.

## Feedback loop

Antes da correção, `https://pulsoadm.pages.dev/api/health` era servido pela SPA e retornava HTML. Isso provava que o painel não tinha uma fronteira same-origin para a API.

A correção adiciona um Pages Worker no próprio domínio do painel. Em desenvolvimento com Wrangler, `GET /api/me` pelo domínio do painel passou a chegar ao Railway e retornar o JSON real do backend. O teste automatizado também prova que o proxy preserva `Cookie`, `Origin` e `Set-Cookie`.

## Correção

- `apps/web/public/_worker.js` encaminha somente `/api/*` para o backend Railway e entrega os demais caminhos pelos assets do Cloudflare Pages;
- o build de produção deve usar `VITE_API_BASE_URL=https://pulsoadm.pages.dev`, fazendo o navegador chamar a API no mesmo domínio do painel;
- o cookie passa a ser first-party para o navegador e o Worker o encaminha ao Railway;
- o login agora mostra um erro explícito se o `sign-in` retornar sucesso mas a sessão ainda não puder ser carregada.

O webhook da Meta, healthchecks externos e outros endpoints do Railway continuam usando a URL Railway diretamente. O proxy existe apenas para o painel web.

## Publicação em produção

A PR `#120` passou por preflight, testes, evals, backup/restore e Playwright E2E antes do merge. O merge em `main` é `1d954a68689bbccc5ee738e4f3c24e67b1d3457c`.

O Cloudflare Pages `pulsoadm` recebeu o deployment `53d3376e-34e5-4688-b58e-405a781a75d8`, em `https://53d3376e.pulsoadm.pages.dev`. A URL canônica continua `https://pulsoadm.pages.dev`.

A validação pós-deploy confirmou:

- `https://pulsoadm.pages.dev/` responde `200`;
- `GET /api/me` pelo próprio domínio do painel responde o JSON real do backend, `401 {"error":"unauthenticated"}` quando não há sessão, em vez de retornar a SPA;
- o bundle publicado é `assets/index-CWrq0HBv.js`;
- `/health` do Railway responde `{"status":"ok"}`;
- `/readiness` responde `{"status":"ready","database":"ok"}`.

O smoke final autenticado depende apenas de uma nova tentativa de login do administrador com a senha definida por ele.
