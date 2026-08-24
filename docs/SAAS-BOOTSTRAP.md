# Bootstrap do SaaS — contas e infraestrutura inicial

Data: 2026-08-24
Status: estrutura operacional aprovada para preparação do piloto; ativação de planos pagos somente quando necessária para deploy.

## Objetivo

Preparar a infraestrutura compartilhada do Modelo Chat Bot para os primeiros clientes sem criar custo fixo antes do primeiro deploy e sem criar uma infraestrutura separada por empresa.

## Arquitetura inicial do piloto

```text
Cliente no WhatsApp
        ↓
Meta WhatsApp Cloud API
        ↓
Railway — backend/webhook
        ↓
Neon — PostgreSQL multi-tenant
        ↓
Cloudflare R2 — mídias e backups

ADM
 ↓
Cloudflare Pages — painel web
 ↓
mesmo backend Railway
```

## Contas necessárias

### 1. Railway

Status em 2026-08-24: **CONTA CRIADA E REPOSITÓRIO CONECTADO**. Projeto Railway criado com o serviço `Modelo-Chat-Bot`; o serviço permanece offline até o primeiro deploy, como planejado.

Uso: hospedar backend e webhook.

Site oficial: https://railway.com/new

Política de custo:

- criar a conta agora;
- conectar com o GitHub do projeto;
- não ativar serviço pago até o primeiro deploy;
- quando houver deploy real, usar Hobby como primeira opção e acompanhar consumo.

### 2. Neon

Status em 2026-08-24: **CONTA CRIADA, PROJETO FREE ATIVO E RENOMEADO PARA `Modelo-Chat-Bot`**. A conexão com o Railway será feita somente depois de concluirmos as contas-base e o design técnico.

Uso: PostgreSQL gerenciado do piloto.

Site oficial: https://console.neon.tech/signup

Política de custo:

- começar no Free;
- criar um único projeto PostgreSQL para o Modelo Chat Bot;
- separar empresas por tenant no schema e nas políticas, não por banco separado;
- monitorar compute e storage;
- migrar para Launch somente quando os limites ou requisitos de recuperação justificarem.

### 3. Cloudflare

Status em 2026-08-24: **CONTA FREE CRIADA E DASHBOARD ACESSÍVEL**. O R2 foi identificado como recurso com franquia gratuita, mas exige ativação de assinatura vinculada a cobrança. Por segurança financeira, a assinatura R2 ficará desativada até existir necessidade real de armazenar mídia/backups em produção. A área **Workers & Pages** já foi acessada. O fluxo `Create application` chegou até uma tela de `Create a Worker` com deploy via `npx wrangler deploy`. Como o repositório ainda não possui o frontend do painel nem configuração de build/deploy aprovada, o deploy foi conscientemente adiado para evitar criar um Worker quebrado ou desnecessário. O projeto Cloudflare será criado somente depois do design técnico e da estrutura do frontend estarem definidos.

Uso:

- Pages para frontend do painel;
- R2 para mídia e backups;
- DNS/TLS e publicação do sistema quando aplicável.

Site oficial: https://dash.cloudflare.com/sign-up

Política de custo:

- começar nos recursos gratuitos;
- não contratar plano pago sem requisito demonstrado;
- usar R2 para arquivos, evitando armazenar mídia bruta no PostgreSQL.

### 4. Meta for Developers

Uso: WhatsApp Business Platform / Cloud API.

A conta/app da Meta será configurada em etapa própria porque depende do Business Portfolio, número e ativos de cada empresa piloto.

## Ordem operacional

1. [x] Criar Railway e conectar GitHub.
2. [x] Criar Neon.
3. [x] Criar Cloudflare.
4. Configurar autenticação administrativa e isolamento multi-tenant no design. **Login funcional aprovado: e-mail + senha + recuperação. Provedor em decisão: Neon Managed Better Auth recomendado após pesquisa.**
5. Fechar design técnico do painel e backend.
6. Gerar plano de implementação.
7. Só então realizar primeiro deploy e ativar o mínimo pago necessário.

## Regra financeira

A plataforma deve permanecer compartilhada entre clientes. Não criar Railway, banco ou painel independente por empresa.

Medir desde o piloto:

- custo de IA por tenant;
- custo Meta por tenant;
- armazenamento por tenant;
- compute do backend;
- compute/storage do PostgreSQL;
- custo total por oportunidade e por WON.

## Segurança para criação das contas

- usar o usuário GitHub `brnprotagonist` quando houver login por GitHub;
- habilitar MFA nos provedores;
- nunca versionar tokens, senhas, connection strings ou chaves de API;
- não compartilhar credenciais em documentação do repositório;
- criar usuários individuais para ADMs futuramente;
- segredos ficam somente em variáveis de ambiente do ambiente de execução.

## Próximo gate

As três contas-base já estão criadas. O próximo passo é fechar o design de **autenticação administrativa e isolamento multi-tenant** antes de conectar credenciais ou retomar código de produção.

O repositório possui uma fundação experimental pausada em worktree com papéis `owner`, `admin` e `agent`, mas ela não está integrada à `main` e não deve ser retomada antes do gate de design.

Ordem imediata:

1. definir como o ADM entra no painel;
2. definir os papéis e permissões mínimas;
3. garantir que cada usuário só acesse o tenant autorizado;
4. definir criação/revogação de usuários;
5. então fechar o design técnico do painel e backend;
6. só depois gerar plano e retomar implementação.
