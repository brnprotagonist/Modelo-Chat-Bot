# Pesquisa — autenticação do painel ADM

Data: 2026-08-24
Status: **DECISÃO APROVADA PARA O PILOTO**; nenhuma implementação iniciada.

## Decisão funcional já aprovada

O painel ADM usará login tradicional por:

- e-mail;
- senha;
- recuperação de senha.

O objetivo é manter a experiência familiar para pequenos negócios e evitar novos custos fixos enquanto o produto ainda está no piloto.

## Opção A — Neon Managed Better Auth

A documentação oficial atual do Neon informa que o produto oferece **Managed Better Auth** integrado ao projeto Neon.

Capacidades relevantes encontradas nas fontes oficiais:

- autenticação integrada ao projeto Neon;
- fluxo de password reset documentado;
- gerenciamento de usuários;
- verificação de e-mail;
- plugins administrativos;
- integração com aplicações React/Next.js via SDK/UI próprios;
- no plano Free, Managed Better Auth incluído para até 60.000 MAU;
- sem custo adicional até 1 milhão de MAU nos planos que suportam esse volume;
- o Managed Better Auth ainda está marcado como Beta.

Fontes oficiais:

- https://neon.com/pricing
- https://neon.com/docs/auth/guides/password-reset
- https://neon.com/docs/auth/migrate/from-legacy-auth

### Vantagens

- custo adicional de R$ 0 no piloto;
- usa o mesmo fornecedor do PostgreSQL;
- password reset e gestão de usuários já fazem parte do produto;
- reduz quantidade de contas e integrações externas;
- atende com enorme folga o número esperado de ADMs dos primeiros clientes.

### Riscos

- produto ainda em Beta;
- APIs e detalhes de integração podem mudar;
- não devemos acoplar regras de domínio diretamente ao SDK de auth.

## Opção B — Better Auth autogerenciado no backend Railway

Better Auth é a base open source usada pelo Managed Better Auth do Neon. Poderíamos hospedar a autenticação dentro do backend do Modelo Chat Bot e persistir as tabelas no Neon PostgreSQL.

### Vantagens

- controle maior sobre a implementação;
- menor dependência de um recurso Beta gerenciado;
- continua sem mensalidade específica de auth.

### Desvantagens

- mais código e operação sob nossa responsabilidade;
- precisamos configurar envio de e-mail para recuperação/verificação;
- aumenta superfície de segurança e manutenção;
- adiciona trabalho que o produto gerenciado já resolve.

## Opção C — provedor externo dedicado

Exemplos: Clerk, Auth0 ou serviço equivalente.

### Vantagens

- produto de autenticação dedicado;
- experiência administrativa madura.

### Desvantagens

- nova conta, nova integração e potencial nova cobrança;
- mais um fornecedor para monitorar;
- não existe necessidade comprovada no piloto que justifique essa complexidade.

## Recomendação Ponytail

Para os dois primeiros clientes, usar **Neon Managed Better Auth**.

Motivos:

1. o Neon já faz parte da infraestrutura;
2. cobre e-mail, senha e recuperação;
3. o custo adicional no piloto é zero;
4. 60.000 MAU no Free é muito acima da necessidade real do painel;
5. criar autenticação própria ou contratar outro fornecedor agora seria trabalho preventivo sem benefício comprovado.

A mitigação para o status Beta é manter as regras de autorização do domínio separadas do fornecedor de autenticação. O serviço de auth prova quem é o usuário; o nosso banco define a quais tenants ele pertence e quais ações pode executar.

## Modelo de autorização proposto

Autenticação e autorização ficam separadas:

```text
Neon Managed Better Auth
→ autentica e-mail/senha
→ retorna identidade do usuário

Modelo Chat Bot
→ encontra membership no banco
→ identifica tenant
→ verifica role
→ autoriza ou bloqueia a ação
```

Papéis mínimos já existentes no desenho do projeto:

- `owner`: proprietário da plataforma;
- `admin`: proprietário/gestor da empresa contratante;
- `agent`: funcionário autorizado da empresa.

Nenhuma role pode escolher livremente um `tenant_id` vindo do navegador. O backend resolve os tenants permitidos a partir da identidade autenticada e valida o tenant em toda operação.

## Decisão aprovada

O piloto usará **Neon Managed Better Auth** para login por e-mail e senha, recuperação de senha e identidade de sessão. As regras de tenant e role permanecerão no domínio do Modelo Chat Bot, separadas do provedor de autenticação.
