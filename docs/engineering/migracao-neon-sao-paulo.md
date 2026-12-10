# Migração do Neon para São Paulo (aws-sa-east-1)

Runbook do ensaio e do corte do banco de produção da Pulso do projeto Neon
`pulso-producao` (`odd-credit-28755252`, `aws-us-east-2`) para o projeto
`pulso-producao-sp` (`tiny-sky-40735761`, `aws-sa-east-1`), na mesma organização
e no plano Free. O objetivo era tirar a latência de rede entre a VM (OCI
`sa-saopaulo-1`) e o PostgreSQL, que fazia cada ida e volta custar ~160 ms.

**Migração concluída em 10/12/2026.** O corte foi feito das 18:58 às 19:00 UTC
(ver `memory/events/`), o projeto `tiny-sky-40735761` é a produção desde então e
o projeto antigo `odd-credit-28755252` fica guardado para rollback até
17/12/2026. O `scripts/migrate-neon-region.sh` continua no repositório como
ferramenta histórica, mas não aceita mais valores padrão de projeto.

> **Atenção:** o modo `rehearse` é **destrutivo para o projeto de destino**:
> ele executa `DROP SCHEMA ... CASCADE` em todos os schemas e apaga os usuários
> de `neon_auth` do destino. Ele **nunca** pode apontar para a produção. Por
> isso o script exige `OLD_PROJECT_ID`, `NEW_PROJECT_ID` e
> `CURRENT_PRODUCTION_PROJECT_ID` explícitos e recusa, antes de qualquer
> comando destrutivo, destino igual à origem ou igual à produção atual.

## Estado do projeto novo

| Item | Valor |
| - | - |
| Projeto | `tiny-sky-40735761` (`pulso-producao-sp`) |
| Região | `aws-sa-east-1` (São Paulo) |
| PostgreSQL | 18 |
| Plano | Free (`free_v3`) |
| Branch | `br-odd-voice-b6ruzjk4` (`production`, principal) |
| Banco | `neondb` |
| Host direto | `ep-crimson-mountain-b6u025vq.c-2.sa-east-1.aws.neon.tech` |
| Neon Auth | habilitado nessa branch; base URL em `ep-crimson-mountain-b6u025vq.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth` |
| Papel de runtime | `pulso_runtime` (criado pelo script, LOGIN sem privilégios) |

O projeto antigo continua intocado: o script só lê dele (`pg_dump` e leitura da
configuração de Auth pela API).

## Neon Auth: comparação feita no ensaio

Todos os campos abaixo foram lidos do projeto antigo pela API e conferidos no
novo pelo próprio script (`GET /auth/*`). O ensaio terminou com 0 divergências.

| Configuração | Antigo | Novo |
| - | - | - |
| Email + senha habilitado | sim | sim |
| Verificação de e-mail | obrigatória, por OTP | igual |
| Envia OTP no cadastro e no login não verificado | sim | sim |
| Auto-login após verificar | sim | sim |
| Revogar outras sessões ao redefinir senha | sim | sim |
| Cadastro aberto | sim | sim |
| Organização (plugin) | habilitado, limites 10/100, criador `owner`, sem convite por e-mail | igual |
| Magic link / telefone / OAuth provider | desligados | iguais |
| Google | removido (lista vazia) | removido |
| Domínio confiável | `https://pulsoadm.dashblock.fun` | igual |
| Webhook | `https://pulso-api.dashblock.fun/webhooks/neon-auth`, evento `send.otp`, timeout 5 s | igual |
| SMTP | `smtp.resend.com:465`, usuário `resend`, remetente `Pulso <nao-responda@dashblock.fun>` | igual |
| Senha do SMTP | a mesma `RESEND_API_KEY` do `runtime.env` (conferida pelo sufixo) | igual |
| `allow_localhost` | ligado | igual |
| Exportação de logs | desligada | desligada (região sem o recurso) |

Tabelas copiadas de `neon_auth`: `user`, `account`, `organization`, `member` e
`invitation`. `session`, `verification` e `jwks` não são copiadas: todos entram de
novo depois do corte (as 5 sessões abertas hoje caem). `project_config` é do
serviço de Auth e é recriada pela própria Neon.

## Resultado do ensaio (10/12/2026)

- 65 tabelas comparadas (56 em `public` + 9 em `neon_auth`), contagem por tabela
  igual em todas as tabelas migradas.
- `public`: 1.080 linhas no antigo e 1.080 no novo.
- `neon_auth`: 2 usuários, 2 contas, 0 organizações, 0 membros, 0 convites, 1
  `project_config`. As 3 tabelas de runtime (`session`, `verification`, `jwks`)
  ficaram vazias de propósito.
- Latência medida da VM com o módulo `pg` de `/opt/pulso/current/packages/database`,
  mediana de 10 `select 1` em sequência:

| Destino | Conexão inicial | Mediana | Mín | Máx |
| - | - | - | - | - |
| Antigo (`us-east-2`, papel admin) | 1.007 ms | **160 ms** | 159 | 161 |
| Novo (`sa-east-1`, `pulso_runtime`) | 207 ms | **1 ms** | 1 | 2 |

- O script rodou duas vezes seguidas com o mesmo resultado (idempotência).

## Pré-requisitos do corte

- `pg_dump`, `pg_restore` e `psql` 18 (neste computador: `C:/Users/Bryan/.local/pg18/bin`).
- `node` 20+, `curl`, Git Bash.
- Chave da API do Neon em `C:/Users/Bryan/.config/pulso/neon-api-key` (modo 600).
- A URL **administrativa** do banco antigo (`migrationDatabaseUrl` de
  `/etc/pulso/administration.json`), não a do runtime: o dump precisa enxergar
  todas as linhas, e `pulso_runtime` está sujeito a RLS.
- A `RESEND_API_KEY` do `runtime.env` (a mesma que o Auth usa no SMTP).

Leve os dois segredos para arquivos modo 600 e apague depois (os comandos não
imprimem valores):

```bash
umask 077
ssh ubuntu@147.15.75.34 'sudo python3 -c "import json;print(json.load(open(\"/etc/pulso/administration.json\"))[\"migrationDatabaseUrl\"])"' > ~/old-admin.url
ssh ubuntu@147.15.75.34 'sudo grep ^RESEND_API_KEY= /etc/pulso/runtime.env' | sed -E 's/^RESEND_API_KEY=//; s/^"//; s/"$//' > ~/resend.key
```

## Corte (Brian)

Corte executado em **10/12/2026**. O roteiro fica registrado para auditoria e
para uma migração futura; os IDs abaixo são os daquela janela.

Janela estimada: **5 a 10 minutos** de API parada. O dump tem ~0,5 MB e a
restauração leva segundos; o grosso do tempo é trocar configuração e reiniciar.

1. Avise no painel e pare a API (API, worker comercial e Eve rodam no mesmo
   processo; o painel estático pode continuar no ar):

   ```bash
   sudo systemctl stop pulso-api.service
   ```

2. Rode o passo final no computador com as ferramentas 18 (Git Bash). Na janela
   do corte a produção ainda era o projeto antigo; hoje o comando recusa destino
   igual à produção:

   ```bash
   cd <checkout>
   export OLD_PROJECT_ID=odd-credit-28755252
   export NEW_PROJECT_ID=tiny-sky-40735761
   export CURRENT_PRODUCTION_PROJECT_ID=odd-credit-28755252
   export OLD_DATABASE_URL_FILE=~/old-admin.url
   export NEON_API_KEY_FILE=C:/Users/Bryan/.config/pulso/neon-api-key
   export RESEND_API_KEY_FILE=~/resend.key
   bash scripts/migrate-neon-region.sh final
   ```

   Ele derruba e recria os dados do banco de destino a partir de um dump fresco,
   copia as tabelas de Auth, recria o `pulso_runtime` e as permissões, compara as
   contagens e grava os valores novos em
   `~/.config/pulso/neon-sp-runtime.env` (modo 600). O script **não** edita
   `/etc/pulso` nem reinicia nada.

3. Antes de editar, copie a configuração atual para rollback:

   ```bash
   sudo cp -p /etc/pulso/runtime.env /etc/pulso/runtime.env.pre-sp
   sudo cp -p /etc/pulso/administration.json /etc/pulso/administration.json.pre-sp
   ```

4. Troque **somente** estes três nomes, com os valores do arquivo privado gerado:

   | Arquivo | Nome |
   | - | - |
   | `/etc/pulso/runtime.env` | `DATABASE_URL` |
   | `/etc/pulso/runtime.env` | `NEON_AUTH_BASE_URL` |
   | `/etc/pulso/administration.json` | `migrationDatabaseUrl` |

   O `DATABASE_URL` novo usa o papel `pulso_runtime` no host direto de São Paulo.
   Não há outra variável derivada do Neon: `NEON_AUTH_COOKIE_SECRET` continua o
   mesmo, e o JWKS é montado a partir de `NEON_AUTH_BASE_URL` em
   `apps/api/src/server.ts`. `AUTH_COOKIE_SAME_SITE`, `WEB_ORIGIN` e as chaves da
   Meta/Resend/Kapso não mudam.

   Atenção: o corte real de 10/12/2026 mostrou mais três arquivos com a URL do banco, que também precisam apontar para o projeto novo: `/etc/pulso/production-database.json` (`databaseUrl`, papel administrativo), `/etc/pulso/backup.json` (`databaseUrl`, papel administrativo) e `/etc/pulso/runtime-role.json` (`databaseUrl` e `password` do `pulso_runtime`). O campo `originalRuntime` de `administration.json` é histórico e fica como está.

   Atenção também ao campo `identity` de `/etc/pulso/runtime-role.json`. Ele é o SHA-256 de `hostname + pathname` da `databaseUrl` de `production-database.json`, com `-pooler.` removido do host. `scripts/verify-audit-database.ts` recusa a credencial quando o valor não confere. Na release r10, o valor antigo bloqueou o cutover com `RUNTIME_CREDENTIAL_IDENTITY`; o script religou a r9 sem migrar. Recalcule o campo no mesmo passo em que trocar a `databaseUrl`.

5. Aplique as migrations com a URL administrativa nova:

   ```bash
   sudo bash -c 'cd /opt/pulso/current && DATABASE_URL=$(python3 -c "import json;print(json.load(open(\"/etc/pulso/administration.json\"))[\"migrationDatabaseUrl\"])") /opt/pulso/toolchain/bin/pnpm exec tsx scripts/release-migrate-and-check.ts'
   ```

6. Suba a API e confira:

   ```bash
   sudo systemctl start pulso-api.service
   curl -fsS https://pulso-api.dashblock.fun/readiness
   ```

7. Verificação funcional:
   - entrar em `https://pulsoadm.dashblock.fun` com a conta do Brian (o login
     prova o Neon Auth novo, o OTP e o SMTP);
   - abrir o simulador do assistente e mandar uma mensagem, cronometrando o
     turno pelo log da API (deve ficar na casa de centenas de ms, sem os ~160 ms
     de ida e volta por consulta);
   - conferir que o painel lista os contatos e conversas de antes do corte.

8. Apague o arquivo privado e os segredos temporários:

   ```bash
   rm -f ~/.config/pulso/neon-sp-runtime.env ~/old-admin.url ~/resend.key
   ```

## Rollback

Enquanto o tráfego novo não tiver gravado nada relevante (os primeiros
segundos/minutos), o rollback é só reverter a configuração:

```bash
sudo systemctl stop pulso-api.service
sudo cp -p /etc/pulso/runtime.env.pre-sp /etc/pulso/runtime.env
sudo cp -p /etc/pulso/administration.json.pre-sp /etc/pulso/administration.json
sudo systemctl start pulso-api.service
curl -fsS https://pulso-api.dashblock.fun/readiness
```

O projeto antigo continua existindo e recebendo nada durante o corte, então
voltar para ele é imediato. Se já houver mensagens novas no banco de São Paulo,
copie o delta antes de reverter; senão essas linhas ficam só no projeto novo.

Mantenha o projeto antigo (`odd-credit-28755252`) por **7 dias** após o corte,
sem alterar nada nele, e só então apague. Até lá ele é o rollback e a fonte das
tabelas de Auth.

## Observações

- O ensaio é **destrutivo para o projeto de destino** e não pode ser repetido
  apontando para a produção. Para um novo ensaio, passe os três IDs explícitos
  (`OLD_PROJECT_ID`, `NEW_PROJECT_ID` e `CURRENT_PRODUCTION_PROJECT_ID`); o
  script recusa destino igual à origem ou à produção atual. `final` só com a API
  parada.
- O dump é feito com `--no-owner --no-privileges`; o script recria o
  `pulso_runtime` e os `GRANT`s como em `scripts/verify-audit-database.ts`.
- A primeira conexão com o banco novo acorda o compute (≈200 ms); depois disso a
  latência é de ~1 ms.
- Sessões do painel caem no corte (por desenho). Os usuários entram de novo.
