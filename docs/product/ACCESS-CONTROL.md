# Controle de acesso e equipe

Status: **APROVADO PARA O PRIMEIRO PILOTO EM 26/08/2026, ATUALIZADO EM 18/11/2026**

## Princípio

> **Acesso à empresa e permissão para executar uma ação são coisas diferentes.**

O sistema deve usar permissões granulares por tenant. Nenhum integrante da equipe ganha automaticamente poder para decidir uma pendência, ver orçamento, aprovar preço ou confirmar pagamento apenas por estar cadastrado.


## Administração da plataforma Pulso

O primeiro MVP possui um único `PLATFORM_ADMIN`, separado das memberships dos clientes.

- `PLATFORM_ADMIN` não vira `OWNER` de nenhum tenant;
- a autoridade global é validada no backend pela tabela `platform_admins`;
- existe no máximo um `PLATFORM_ADMIN` ativo no MVP;
- a criação desse acesso é operacional, por bootstrap, e não existe endpoint público para promover usuários;
- o administrador pode listar empresas, criar empresa, suspender ou reativar empresa e iniciar suporte;
- o administrador administra a reserva de contas Kapso: cadastra cada conta e sua chave de API e acompanha os estados `Disponível` e `Em uso`;
- o administrador acompanha as conexões do WhatsApp que falharam (empresa, data e motivo), sem expor essas falhas para as empresas;
- suporte a um cliente exige seleção explícita do tenant e usa `PLATFORM_SUPPORT`;
- `PLATFORM_SUPPORT` reutiliza o painel do cliente com acesso completo, mas preserva a identidade do administrador Pulso;
- ações de suporte ficam auditadas como ação de plataforma;
- não existe impersonação silenciosa do proprietário.

Uma empresa suspensa mantém seus dados. OWNER e MEMBER continuam autenticáveis, mas as operações comerciais ficam bloqueadas até a reativação. O suporte Pulso pode abrir o tenant suspenso para diagnóstico e administrar equipe/convites, sem liberar envio comercial.

## Cadastro público

O cadastro público cria a conta e a empresa, e o usuário passa a ser o `OWNER` da empresa nova. A empresa nasce só com o nome.

O cadastro é a entrada de `OWNER` de uma empresa nova. O convite continua valendo para `MEMBER` e para o primeiro `OWNER` de uma empresa criada pelo `PLATFORM_ADMIN`. Repetir o cadastro da mesma identidade retorna a empresa existente e nunca cria outra.

Operador e suporte da Pulso não usam o cadastro self-service.

## Jornada de acesso

A milestone Login e cadastro entregou uma ordem fixa para entrar no painel:

```text
criar conta
→ confirmar o e-mail com código de 6 dígitos
→ criar a empresa
→ sair
→ entrar
→ redefinir a senha com código
→ abrir Minha conta
→ sair
```

O cenário `e2e/access-journey.spec.ts` percorre essa ordem e falha se uma etapa quebrar.

### Cadastro em três etapas

O cadastro tem três etapas: conta, código e empresa (`apps/web/src/signup.tsx:23`).

- A etapa da conta pede nome, e-mail e senha (`apps/web/src/signup.tsx:165-198`). A senha tem botão Mostrar senha, mínimo de 8 caracteres, máximo de 128 e indicação de força (`apps/web/src/access-form.tsx:6-39`, `:218-295`). Não existe campo de confirmar senha.
- A etapa do código tem o título "Confirme seu e-mail" e o texto "Enviamos um código para <e-mail>" (`apps/web/src/access-form.tsx:744-769`).
- A etapa da empresa pede só o nome (`apps/web/src/signup.tsx:209-227`).

O navegador envia o e-mail sem espaços e em minúsculas (`apps/web/src/access-form.tsx:12-16`).

A etapa seguinte vem do servidor. Depois do cadastro, o painel lê a sessão com `disableCookieCache=true` e mostra a etapa do código ou a etapa da empresa (`apps/web/src/signup.tsx:30-39`, `:99-107`). Ao recarregar, a mesma leitura retoma a etapa real.

Fora da primeira etapa, a tela mostra "Entrando como <e-mail> · Usar outro e-mail". O link encerra a sessão e volta ao formulário (`apps/web/src/signup.tsx:115-130`, `apps/web/src/access-form.tsx:620-640`).

Um cadastro com e-mail que já tem conta não revela a conta. A API responde igual ao cadastro novo e o dono do e-mail recebe o aviso "Você já tem conta" (`apps/api/src/auth/access-guard.ts:193-228`). A tela segue para a etapa do código (`apps/web/src/signup.tsx:99-107`).

### Código de verificação

O código de verificação tem 6 dígitos. O campo usa teclado numérico, aceita colar o código e mantém só dígitos (`apps/web/src/access-form.tsx:298-334`).

O Neon Auth cria e confere o código. A API repassa a rota e aplica o limite de tentativas (`apps/api/src/app.ts:562-578`, `apps/api/src/auth/access-guard.ts:247-279`). O código vale por 15 minutos, que é o padrão do Neon Auth.

O botão "Reenviar código" fica bloqueado por 60 segundos e mostra a contagem (`apps/web/src/access-form.tsx:713-729`, `:753-759`). O reenvio tem limite de 5 por hora por e-mail, sem eixo de IP (`apps/api/src/auth/access-guard.ts:268-271`).

A tela mostra sempre "Não chegou? Veja o spam ou corrija o e-mail." (`apps/web/src/access-form.tsx:761`).

Código errado ou expirado mostra "Código incorreto ou expirado" e mantém a tela aberta (`apps/web/src/access-form.tsx:50-51`, `:692-694`).

A conta sem e-mail confirmado não cria empresa. A API responde 403 `email_not_verified`, e a tela pede a confirmação (`apps/api/src/setup-assistant-routes.ts:41-46`, `apps/web/src/signup.tsx:144-153`). Quando o Neon Auth não informa o estado do e-mail, a API responde 503 `email_verification_unavailable` (`apps/api/src/setup-assistant-routes.ts:44-46`).

### E-mails de acesso

A Pulso envia quatro e-mails de acesso em português, com a marca Pulso e texto alternativo (`apps/api/src/access-emails/templates.ts`):

- código de verificação;
- código para redefinir a senha;
- aviso "Você já tem conta";
- convite da equipe (`apps/api/src/invitations.ts:4`, `:52-64`).

O Neon Auth entrega o evento `send.otp` no webhook `POST /webhooks/neon-auth`. A API confere a assinatura Ed25519 no corpo bruto e no timestamp, com a chave pública do JWKS do Neon Auth (`apps/api/src/access-emails/neon-webhook.ts:11-107`). Assinatura inválida responde 401. JWKS fora do ar responde 503. Uma entrega repetida do mesmo evento envia um e-mail só (`apps/api/src/access-emails/routes.ts:19-36`, `:55-121`).

O Resend entrega o e-mail. Os códigos e os links nunca vão para o log (`apps/api/src/access-emails/service.ts:1-36`).

A rota do webhook e o envio só existem com `RESEND_API_KEY` e `RESEND_FROM` configurados (`apps/api/src/server.ts:44`, `:57-68`, `:213-215`; `apps/api/src/config/env.ts:79-80`). Sem as duas variáveis, os convites voltam para o link manual e os e-mails de acesso ficam desligados.

### Login

O login usa e-mail e senha. O Neon Auth mantém a sessão no padrão dele, sem "lembrar de mim" (`apps/web/src/app.tsx:671-717`).

O login de conta não confirmada envia um código novo, abre a tela do código e guarda a senha só em memória. O código certo entra no painel sem pedir a senha de novo (`apps/web/src/app.tsx:687-694`, `:720-745`).

O backend exige e-mail confirmado para criar empresa e para aceitar um convite, mesmo com a sessão aberta (`apps/api/src/setup-assistant-routes.ts:41-46`, `apps/api/src/app.ts:819-821`).

### Redefinição de senha

"Esqueci ou quero definir minha senha" pede o e-mail e mostra sempre a mensagem neutra "Se esse e-mail existir, você receberá um código de 6 dígitos." (`apps/web/src/app.tsx:625-668`, `:929-957`).

A tela seguinte pede o código e a nova senha juntos (`apps/web/src/app.tsx:242-363`). A nova senha segue a mesma regra de 8 a 128 caracteres.

Depois do reset, a tela mostra "Senha redefinida" e volta ao login. O Neon Auth pode abrir uma sessão no navegador durante o reset. A tela encerra essa sessão e pede a entrada explícita com a senha nova (`apps/web/src/app.tsx:297-299`, `:933-938`).

As outras sessões abertas deixam de valer quando o Neon Auth está configurado para revogar sessões no reset. O backend lê a sessão sem o cookie de cache, então a revogação vale na hora (`apps/api/src/auth/neon.ts:79-81`, `:189-205`).

O pedido de código tem limite de 5 por hora por e-mail e por IP (`apps/api/src/auth/access-guard.ts:10`, `:230-246`).

### Minha conta

"Minha conta" fica no menu do perfil e tem rota própria (`apps/web/src/profile-menu.tsx:6`, `:93-103`; `apps/web/src/app.tsx:195-196`).

A tela permite trocar o nome e a senha (`apps/web/src/my-account.tsx:163-243`).

- O nome tem no máximo 120 caracteres (`apps/web/src/my-account.tsx:16`, `:83-117`).
- O e-mail aparece só para leitura. Trocar e-mail fica fora (`apps/web/src/my-account.tsx:177-185`).
- A troca de senha pede a senha atual e encerra as outras sessões (`apps/web/src/my-account.tsx:119-161`).
- Numa conta só Google, a tela explica que não existe senha e aponta "Esqueci ou quero definir minha senha" (`apps/web/src/my-account.tsx:203-239`).

### Continuar com Google

"Continuar com Google" aparece no login, no cadastro e no convite (`apps/web/src/access-form.tsx:444-496`).

O botão só aparece quando a API responde `google: true` em `/api/auth/capabilities`. A chave é `GOOGLE_AUTH_ENABLED`, desligada por padrão (`apps/api/src/config/env.ts:17-21`, `apps/api/src/auth/neon.ts:38-52`, `apps/web/src/access-form.tsx:411-442`).

O Google nunca libera empresa sozinho. O backend continua exigindo e-mail confirmado e vínculo de membership (`apps/api/src/app.ts:767-786`).

Quando o Neon Auth recusa vincular uma conta que já usa e-mail e senha, a tela mostra "Esta conta usa e-mail e senha — entre por aqui." (`apps/web/src/access-form.tsx:360-370`).

### Limites de tentativas

Os limites ficam na tabela `access_rate_limits` do PostgreSQL (`packages/database/migrations/0052_access_rate_limits.sql`).

A chave guarda a ação e o IP, ou a ação e um HMAC do e-mail. O e-mail nunca entra na tabela em texto (`apps/api/src/auth/access-guard.ts:119-126`, `apps/api/src/auth/turnstile.ts:60-63`).

| Ação                     | Limite                  | Janela |
| ------------------------ | ----------------------- | ------ |
| Login com senha errada   | 5 erros por e-mail e IP | 15 min |
| Cadastro                 | 5 por e-mail e IP       | 1 hora |
| Pedido de código de senha | 5 por e-mail e IP      | 1 hora |
| Reenvio de código        | 5 por e-mail            | 1 hora |

O limite responde 429 com a espera em minutos, e a tela traduz a mensagem (`apps/api/src/auth/access-guard.ts:82-99`, `apps/web/src/access-form.tsx:41-77`). Só credencial errada conta no login. Conta não confirmada tem o fluxo próprio (`apps/api/src/auth/access-guard.ts:170-173`). Banco fora do ar não bloqueia o login (`apps/api/src/auth/access-guard.ts:128-136`).

### Turnstile

O cadastro e o pedido de código de "esqueci a senha" podem pedir a verificação do Cloudflare Turnstile (`apps/web/src/access-form.tsx:498-595`, `:773-837`).

O widget só aparece com `VITE_TURNSTILE_SITE_KEY`, e o envio fica bloqueado até o token chegar (`apps/web/src/access-form.tsx:522`; `apps/web/src/signup.tsx:63`, `:183-195`; `apps/web/src/app.tsx:339-344`, `:946-956`). O servidor só exige o token com `TURNSTILE_SECRET_KEY` (`apps/api/src/app.ts:279-285`, `apps/api/src/auth/access-guard.ts:176-191`).

Sem o token válido, a API responde 400 `TURNSTILE_FAILED` antes de chamar o Neon Auth, então nenhum código nasce (`apps/api/src/auth/access-guard.ts:199-200`, `:237-238`).

Sem as duas chaves, o cadastro e o "esqueci a senha" funcionam como antes.

## Convites de acesso

`OWNER` e `MEMBER` entram por convite de e-mail. O fluxo não cria nem transmite senha pelo backend da Pulso.

```text
convite criado
→ token aleatório de uso único
→ somente SHA-256 do token fica no PostgreSQL
→ Resend entrega o link por e-mail
→ convidado cria a conta com o e-mail convidado
→ convidado confirma o código de 6 dígitos
→ backend confere e-mail autenticado + convite vigente
→ membership é criada/reativada uma única vez
```

O convite vale 7 dias e pode ser revogado. Reenviar invalida o token anterior (`apps/api/src/invitations.ts:43-71`, `:125-149`).

O convite vai por e-mail automaticamente. Copiar o link continua como alternativa quando o Resend não está configurado (`apps/api/src/invitations.ts:19`, `:43-50`).

O convite é amarrado ao e-mail convidado. A API recusa outro e-mail com 403 `invitation_email_mismatch` e recusa e-mail não confirmado com 403 `email_not_verified` (`apps/api/src/app.ts:814-841`).

O primeiro OWNER recebe o convite quando o `PLATFORM_ADMIN` cria a empresa. No cadastro público, o `OWNER` já nasce com a empresa. OWNER ou MEMBER com `GERENCIAR_EQUIPE` pode convidar somente MEMBER e define as permissões antes do envio.

Resend é apenas o transporte do e-mail. Neon Managed Better Auth continua responsável por identidade e senha, e o banco da Pulso continua responsável por tenant, papel e permissões.

A configuração de produção pendente está no runbook `docs/engineering/acesso-runbook.md`.

## Proprietário

O proprietário é o usuário administrativo inicial da empresa. No cadastro público, o criador da conta é o primeiro proprietário.

Para o primeiro piloto:

- somente o proprietário começa com acesso;
- somente ele recebe e decide solicitações de orçamento enquanto nenhum outro integrante estiver autorizado;
- ele pode convidar membros por e-mail e definir as permissões antes da ativação;
- ele pode conceder ou retirar permissões dos membros;
- ele pode delegar a outro integrante a permissão de gerenciar a equipe;
- ele conecta ou reconecta o WhatsApp, assina o plano e cancela a assinatura.

A identidade de proprietário não deve ser substituída por uma permissão comum. `GERENCIAR_EQUIPE` permite administrar integrantes, mas não transforma um integrante em proprietário.

## Assinatura e conexão do WhatsApp

Somente o `OWNER` conecta ou reconecta o WhatsApp, assina o plano e cancela a assinatura. `MEMBER` não executa essas ações, mesmo com permissões administrativas.

A Pulso escolhe uma conta `Disponível` da reserva Kapso e a vincula à empresa. O tenant nunca escolhe a conta e nunca vê a palavra "Kapso" na interface.

O `PLATFORM_ADMIN` administra a reserva, mas não assina nem cancela pela empresa.

## Permissões aprovadas

### `APROVAR_PAGAMENTOS`

Permite executar decisões de verificação de pagamento que alterem o estado financeiro/comercial do contato, incluindo confirmação ou rejeição conforme o fluxo aprovado.

### `VISUALIZAR_ORCAMENTOS`

Permite consultar solicitações e histórico de orçamento daquela empresa. Visualização não implica autorização para decidir.

### `APROVAR_REJEITAR_ORCAMENTOS`

Permite aprovar ou rejeitar uma Solicitação de Orçamento e informar as condições autorizadas para aquela proposta.

### `GERENCIAR_EQUIPE`

Permite gerenciar os demais integrantes da equipe conforme as capacidades administrativas expostas pelo produto.

Essa permissão pode ser concedida pelo proprietário a outro integrante. Ela não concede propriedade da conta e não deve permitir remover, rebaixar ou substituir o proprietário.

## Autorização por ação

Exemplos obrigatórios:

```text
ver orçamento
→ exige VISUALIZAR_ORCAMENTOS

aprovar/rejeitar orçamento
→ exige APROVAR_REJEITAR_ORCAMENTOS

confirmar/rejeitar pagamento
→ exige APROVAR_PAGAMENTOS

enviar orçamento
→ exige APROVAR_REJEITAR_ORCAMENTOS

gerenciar integrante
→ exige GERENCIAR_EQUIPE ou autoridade de proprietário

conectar ou reconectar o WhatsApp
→ exige autoridade de proprietário

assinar ou cancelar a assinatura
→ exige autoridade de proprietário

cadastrar conta na reserva Kapso
→ exige PLATFORM_ADMIN
```

O backend deve validar a autorização no momento da ação; esconder um botão na interface não é controle de segurança suficiente.

## Efeito imediato

Alterações de permissão entram em vigor imediatamente.

Depois de uma revogação:

- novas ações devem ser bloqueadas imediatamente;
- decisões críticas não podem confiar apenas em uma sessão/interface que ainda mostre estado antigo;
- a checagem efetiva deve usar as permissões vigentes no backend.

## Auditoria

Ações administrativas e comerciais críticas devem registrar, no mínimo, tenant, usuário responsável, ação e horário, respeitando minimização de dados.

Devem permanecer auditáveis as ações já previstas em `docs/product/PRIVACY-RETENTION.md`, especialmente:

- orçamento;
- pagamento;
- handoff e ação humana no card;
- alterações administrativas;
- pedidos de privacidade.

## Publicação do Playbook no piloto

Publicar Playbook **não é uma permissão de integrante do tenant** no primeiro MVP.

- o proprietário pode solicitar mudança;
- integrantes podem relatar informação incorreta pela operação normal, mas isso não lhes dá autoridade de publicação;
- a equipe interna da Pulso valida e publica a nova versão;
- nenhuma das permissões `APROVAR_PAGAMENTOS`, `VISUALIZAR_ORCAMENTOS`, `APROVAR_REJEITAR_ORCAMENTOS` ou `GERENCIAR_EQUIPE` concede poder para editar/publicar Playbook.

Essa separação evita que uma permissão operacional do cliente altere conhecimento ou regras críticas do agente sem revisão.

## Limites desta decisão

Ainda não foram definidos neste documento:

- nomenclatura visual final das permissões no painel;
- agrupamentos de permissões em perfis prontos;
- regras adicionais de aprovação em duas etapas, se algum dia forem necessárias.

Esses pontos não devem ser inventados durante a implementação sem nova decisão de produto.
