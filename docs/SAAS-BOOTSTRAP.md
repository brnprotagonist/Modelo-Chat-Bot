# Bootstrap do SaaS — contas e infraestrutura inicial

Data: 2026-08-24
Status: estrutura operacional aprovada para preparação do piloto; ativação de planos pagos somente quando necessária para deploy.

Escolha reafirmada em 26/08/2026: esta é a **arquitetura oficial do MVP**. A PR #40 permanece aberta até decisão explícita de merge.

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
Object storage S3 compatível — mídias e backups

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

Status histórico em 2026-08-24: **CONTA FREE CRIADA E DASHBOARD ACESSÍVEL**. Naquele momento, o R2 foi escolhido para mídia, mas a ativação exigia método de pagamento. Em 01/09/2026 essa decisão foi substituída por object storage privado compatível com S3, usando Backblaze B2 como padrão do ambiente controlado por permitir cadastro sem cartão e manter compatibilidade com o AWS SDK já usado pelo backend. A área **Workers & Pages** já foi acessada. O fluxo `Create application` chegou até uma tela de `Create a Worker` com deploy via `npx wrangler deploy`. Como o repositório ainda não possui o frontend do painel nem configuração de build/deploy aprovada, o deploy foi conscientemente adiado para evitar criar um Worker quebrado ou desnecessário. O projeto Cloudflare será criado somente depois do design técnico e da estrutura do frontend estarem definidos.

Uso:

- Pages para frontend do painel;
- object storage privado compatível com S3 para mídia e backups;
- DNS/TLS e publicação do sistema quando aplicável.

Site oficial: https://dash.cloudflare.com/sign-up

Política de custo:

- começar nos recursos gratuitos;
- não contratar plano pago sem requisito demonstrado;
- usar object storage privado compatível com S3 para arquivos, evitando armazenar mídia bruta no PostgreSQL.

### 4. Meta for Developers

Uso: WhatsApp Business Platform / Cloud API.

A conta/app da Meta será configurada em etapa própria porque depende do Business Portfolio, número e ativos de cada empresa piloto.

## Ordem operacional

1. [x] Criar Railway e conectar GitHub.
2. [x] Criar Neon.
3. [x] Criar Cloudflare.
4. [x] Configurar autenticação administrativa e isolamento multi-tenant no design. **Login funcional aprovado: e-mail + senha + recuperação. Provedor: Neon Managed Better Auth.**
5. [x] Fechar direção funcional/visual do painel ADM em `docs/product/ADMIN-PANEL.md`; o design técnico de implementação entra na spec.
6. [x] Preparar contrato de ambientes/secrets, runbook de deploy/rollback/backup/observabilidade e checklist de onboarding Meta em `docs/engineering/`.
7. [x] Adicionar preflight automático do repositório para JSON, links locais, higiene de `.env` e invariantes do gate.
8. Depois do Product Definition Gate, gerar spec e tickets verticais.
9. Gerar o plano de implementação a partir desses tickets e só então realizar o primeiro deploy/ativar o mínimo pago necessário.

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

As contas-base, autenticação, permissões e direção do painel estão definidas. O Playbook v0.4 foi aprovado por Daniel Prado em 28/08/2026 e o Product Definition Gate está aprovado; a próxima etapa é implementação e validação técnica.

Depois dessa confirmação:

1. concluir o Product Definition Gate;
2. gerar a spec oficial já usando Railway + Neon + Cloudflare e `docs/product/ADMIN-PANEL.md`;
3. gerar tickets verticais/tracer bullets;
4. só então retomar a implementação e conectar credenciais de produção.

O repositório possui uma fundação experimental pausada em worktree. Ela foi escrita para a arquitetura anterior de Supabase/VPS e não deve ser retomada literalmente. O plano de implementação precisa ser regenerado para Neon/Railway após o gate.
