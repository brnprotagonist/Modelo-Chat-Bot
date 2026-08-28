# Foundation and Multi-Tenancy Implementation Plan

> **Plano histórico:** este plano foi escrito para Supabase/VPS. A infraestrutura oficial mudou em 26/08/2026 para Railway + Neon + Cloudflare. Não executar as etapas específicas de Supabase deste plano sem regenerar o plano após o Product Definition Gate.


> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Criar a fundação executável do Modelo Chat Bot com monorepo TypeScript, contratos compartilhados, API backend, banco PostgreSQL/Supabase e isolamento multiempresa validado por testes.

**Architecture:** O primeiro incremento cria um monorepo com `apps/api`, `apps/web` e pacotes compartilhados, mas somente a API e a camada de dados terão comportamento funcional neste ciclo. O backend será a autoridade de regras e acesso; o banco armazenará entidades de tenant e aplicará isolamento por `business_id`, com testes automatizados provando que dados de uma empresa não podem ser acessados por outra.

**Tech Stack:** Node.js 24.19.0 LTS, TypeScript 6.0.3, pnpm 11.22.0 workspaces, Fastify 5.12.1, Zod 4.4.3, PostgreSQL 17, Supabase CLI 2.115.0 para ambiente local, Vitest 4.1.11, ESLint 10.9.0, typescript-eslint 8.67.0, Prettier 3.9.6 e postgres 3.4.9; Docker/engine compatível para o Supabase local.

**Spec:** `docs/superpowers/specs/2026-08-22-modelo-chat-bot-architecture-design.md`

## Global Constraints

- A IA conversa; o backend controla.
- O primeiro piloto terá uma empresa, mas nenhum código pode assumir `business_id` fixo.
- Todo recurso de negócio deve pertencer explicitamente a um `business_id` ou ser alcançável por relação inequívoca ao tenant.
- Nenhuma query de domínio pode depender apenas de IDs globais recebidos do cliente.
- Segredos permanecem apenas no servidor.
- Todos os contratos externos e internos relevantes devem ser validados em runtime.
- Toda alteração funcional deve nascer com teste automatizado antes da implementação mínima correspondente.
- Nenhum módulo de domínio pode chamar diretamente integrações externas sem passar por interfaces definidas.
- Commits devem seguir Conventional Commits e representar uma mudança lógica por vez.

---

## File Structure

```text
Modelo-Chat-Bot/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── app.ts
│   │   │   ├── server.ts
│   │   │   ├── config/
│   │   │   │   └── env.ts
│   │   │   ├── modules/
│   │   │   │   ├── businesses/
│   │   │   │   │   ├── business.repository.ts
│   │   │   │   │   ├── business.service.ts
│   │   │   │   │   └── business.routes.ts
│   │   │   │   └── health/
│   │   │   │       └── health.routes.ts
│   │   │   └── plugins/
│   │   │       └── db.ts
│   │   └── tests/
│   │       ├── health.test.ts
│   │       └── businesses.test.ts
│   └── web/
│       └── README.md
├── packages/
│   ├── contracts/
│   │   └── src/
│   │       ├── business.ts
│   │       └── index.ts
│   └── database/
│       ├── src/
│       │   ├── client.ts
│       │   ├── tenant-context.ts
│       │   └── index.ts
│       └── tests/
│           └── tenant-isolation.test.ts
├── supabase/
│   ├── config.toml
│   └── migrations/
│       ├── 202608220001_foundation.sql
│       └── 202608220002_rls.sql
├── .env.example
├── .gitignore
├── eslint.config.mjs
├── package.json
├── pnpm-workspace.yaml
├── prettier.config.mjs
├── tsconfig.base.json
└── vitest.workspace.ts
```

Responsibilities:

- `apps/api`: HTTP API e composição da aplicação.
- `packages/contracts`: schemas e tipos compartilhados que podem atravessar fronteiras de pacote.
- `packages/database`: cliente PostgreSQL e helpers explícitos de tenant.
- `supabase/migrations`: schema autoritativo e políticas de isolamento.
- `apps/web`: placeholder documental somente neste ciclo; nenhum frontend funcional será implementado aqui.

---

### Task 1: Bootstrap do monorepo e qualidade básica

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `eslint.config.mjs`
- Create: `prettier.config.mjs`
- Create: `vitest.workspace.ts`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `apps/web/README.md`
- Create: `apps/api/package.json`
- Create: `packages/contracts/package.json`
- Create: `packages/database/package.json`

**Interfaces:**
- Consumes: apenas a estrutura do repositório e a especificação aprovada.
- Produces: workspace pnpm com scripts raiz `lint`, `typecheck`, `test` e `format:check`; configuração TypeScript comum usada pelos próximos tasks.

- [ ] **Step 1: Write the failing verification**

Criar temporariamente `scripts/verify-workspace.mjs` com:

```js
import { existsSync, readFileSync } from 'node:fs';

const required = [
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
  'apps/api/package.json',
  'packages/contracts/package.json',
  'packages/database/package.json',
];

for (const path of required) {
  if (!existsSync(path)) throw new Error(`missing ${path}`);
}

const root = JSON.parse(readFileSync('package.json', 'utf8'));
for (const script of ['lint', 'typecheck', 'test', 'format:check']) {
  if (!root.scripts?.[script]) throw new Error(`missing script ${script}`);
}
```

- [ ] **Step 2: Run verification to confirm failure**

Run:

```bash
node scripts/verify-workspace.mjs
```

Expected: FAIL informando o primeiro arquivo ausente.

- [ ] **Step 3: Create minimal workspace configuration**

Root `package.json`:

```json
{
  "name": "modelo-chat-bot",
  "private": true,
  "packageManager": "pnpm@11.22.0",
  "engines": { "node": ">=24 <25" },
  "scripts": {
    "lint": "eslint .",
    "typecheck": "tsc -b",
    "test": "vitest run --workspace vitest.workspace.ts",
    "format:check": "prettier --check ."
  },
  "devDependencies": {
    "@eslint/js": "^9.0.0",
    "@types/node": "^24.0.0",
    "eslint": "10.9.0",
    "prettier": "3.9.6",
    "typescript": "6.0.3",
    "typescript-eslint": "8.67.0",
    "vitest": "4.1.11"
  }
}
```

`pnpm-workspace.yaml`:

```yaml
packages:
  - apps/*
  - packages/*
```

`tsconfig.base.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "declaration": true,
    "sourceMap": true
  }
}
```

Criar os demais arquivos de configuração com conteúdo mínimo compatível e package manifests com `type: module`.

- [ ] **Step 4: Install dependencies and verify workspace**

Run:

```bash
pnpm install
node scripts/verify-workspace.mjs
pnpm format:check
```

Expected: PASS em todos os comandos.

- [ ] **Step 5: Remove temporary verification script and commit**

```bash
rm scripts/verify-workspace.mjs
rmdir scripts 2>/dev/null || true
git add package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs prettier.config.mjs vitest.workspace.ts .gitignore .env.example apps packages
git commit -m "chore: bootstrap typescript monorepo"
```

---

### Task 2: API Fastify com configuração validada e healthcheck

**Files:**
- Create: `apps/api/tsconfig.json`
- Create: `apps/api/src/config/env.ts`
- Create: `apps/api/src/app.ts`
- Create: `apps/api/src/server.ts`
- Create: `apps/api/src/modules/health/health.routes.ts`
- Create: `apps/api/tests/health.test.ts`
- Modify: `apps/api/package.json`
- Modify: `vitest.workspace.ts`

**Interfaces:**
- Consumes: configuração TypeScript e Vitest da Task 1.
- Produces: `buildApp(): Promise<FastifyInstance>` e schema `envSchema`; endpoint `GET /health` -> `{ status: "ok" }`.

- [ ] **Step 1: Write failing health test**

`apps/api/tests/health.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('GET /health', () => {
  it('returns ok', async () => {
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });

    await app.close();
  });
});
```

- [ ] **Step 2: Run test to verify failure**

```bash
pnpm --filter @modelo-chat-bot/api test -- health.test.ts
```

Expected: FAIL porque `../src/app.js` ainda não existe.

- [ ] **Step 3: Implement minimal Fastify app**

`health.routes.ts`:

```ts
import type { FastifyPluginAsync } from 'fastify';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () => ({ status: 'ok' as const }));
};
```

`app.ts`:

```ts
import Fastify from 'fastify';
import { healthRoutes } from './modules/health/health.routes.js';

export async function buildApp() {
  const app = Fastify({ logger: false });
  await app.register(healthRoutes);
  return app;
}
```

`env.ts` deve validar `PORT`, `DATABASE_URL`, `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` com Zod, sem carregar segredos no import usado pelos testes.

- [ ] **Step 4: Run unit checks**

```bash
pnpm --filter @modelo-chat-bot/api test
pnpm --filter @modelo-chat-bot/api typecheck
pnpm lint
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api vitest.workspace.ts
git commit -m "feat(api): add health endpoint and env validation"
```

---

### Task 3: Contratos compartilhados para business e tenant context

**Files:**
- Create: `packages/contracts/tsconfig.json`
- Create: `packages/contracts/src/business.ts`
- Create: `packages/contracts/src/index.ts`
- Create: `packages/contracts/tests/business.test.ts`
- Modify: `packages/contracts/package.json`

**Interfaces:**
- Consumes: Zod 4.x.
- Produces: `businessIdSchema`, `businessRoleSchema`, `businessSchema`, `Business`, `BusinessRole`.

- [ ] **Step 1: Write failing schema tests**

```ts
import { describe, expect, it } from 'vitest';
import { businessIdSchema, businessRoleSchema } from '../src/business.js';

describe('business contracts', () => {
  it('accepts UUID business ids', () => {
    expect(businessIdSchema.parse('9b9885c2-13dd-4d06-9acd-6cf2a7791d53')).toBeTruthy();
  });

  it('rejects unsupported roles', () => {
    expect(() => businessRoleSchema.parse('superuser')).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify failure**

```bash
pnpm --filter @modelo-chat-bot/contracts test
```

Expected: FAIL porque os schemas não existem.

- [ ] **Step 3: Implement schemas**

```ts
import { z } from 'zod';

export const businessIdSchema = z.string().uuid();
export const businessRoleSchema = z.enum(['owner', 'admin', 'agent']);

export const businessSchema = z.object({
  id: businessIdSchema,
  name: z.string().min(1).max(160),
  slug: z.string().regex(/^[a-z0-9-]+$/).min(2).max(80),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type Business = z.infer<typeof businessSchema>;
export type BusinessRole = z.infer<typeof businessRoleSchema>;
```

- [ ] **Step 4: Run package and workspace checks**

```bash
pnpm --filter @modelo-chat-bot/contracts test
pnpm --filter @modelo-chat-bot/contracts typecheck
pnpm test
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts
git commit -m "feat(contracts): define business schemas"
```

---

### Task 4: Schema PostgreSQL inicial

**Files:**
- Create: `supabase/config.toml`
- Create: `supabase/migrations/202608220001_foundation.sql`
- Create: `packages/database/tsconfig.json`
- Create: `packages/database/src/client.ts`
- Create: `packages/database/src/index.ts`
- Modify: `packages/database/package.json`
- Modify: `.env.example`

**Interfaces:**
- Consumes: PostgreSQL 17 e `DATABASE_URL`.
- Produces: tabelas `businesses`, `business_users`, `contacts`, `conversations`, `messages`; `createDatabaseClient(connectionString): postgres.Sql`.

- [ ] **Step 1: Write migration verification SQL**

Criar `supabase/tests/foundation.sql`:

```sql
begin;

select 1 / count(*) from information_schema.tables where table_schema = 'public' and table_name = 'businesses';
select 1 / count(*) from information_schema.tables where table_schema = 'public' and table_name = 'business_users';
select 1 / count(*) from information_schema.tables where table_schema = 'public' and table_name = 'contacts';
select 1 / count(*) from information_schema.tables where table_schema = 'public' and table_name = 'conversations';
select 1 / count(*) from information_schema.tables where table_schema = 'public' and table_name = 'messages';

rollback;
```

- [ ] **Step 2: Run migration test before migration exists**

```bash
supabase start
supabase db reset
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/foundation.sql
```

Expected: FAIL porque as tabelas não existem.

- [ ] **Step 3: Implement foundation migration**

A migration deve criar UUIDs via `gen_random_uuid()` e, no mínimo:

```sql
create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 160),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.business_users (
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner','admin','agent')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  whatsapp_user_id text not null,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, whatsapp_user_id)
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  operational_state text not null default 'AI_ACTIVE' check (operational_state in ('AI_ACTIVE','WAITING_HUMAN','HUMAN_ACTIVE','CLOSED')),
  sales_stage text not null default 'DISCOVERY' check (sales_stage in ('DISCOVERY','QUALIFICATION','RECOMMENDATION','OBJECTION','CLOSING','WON','LOST')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  external_message_id text,
  direction text not null check (direction in ('INBOUND','OUTBOUND')),
  content_type text not null default 'text',
  text_content text,
  processing_status text not null default 'RECEIVED',
  created_at timestamptz not null default now(),
  unique (business_id, external_message_id)
);
```

Adicionar índices por `business_id` e relacionamentos usados em consultas frequentes.

- [ ] **Step 4: Reset database and verify schema**

```bash
supabase db reset
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/foundation.sql
pnpm --filter @modelo-chat-bot/database typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase packages/database .env.example
git commit -m "feat(database): add foundation schema"
```

---

### Task 5: Tenant context explícito no acesso a dados

**Files:**
- Create: `packages/database/src/tenant-context.ts`
- Create: `packages/database/tests/tenant-context.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: `businessIdSchema`, cliente PostgreSQL.
- Produces: `TenantContext = { businessId: string }`, `createTenantContext(input): TenantContext`, `withTenant<T>(sql, context, fn): Promise<T>`.

- [ ] **Step 1: Write failing context tests**

```ts
import { describe, expect, it } from 'vitest';
import { createTenantContext } from '../src/tenant-context.js';

describe('createTenantContext', () => {
  it('accepts valid business UUID', () => {
    expect(createTenantContext({ businessId: '9b9885c2-13dd-4d06-9acd-6cf2a7791d53' })).toEqual({
      businessId: '9b9885c2-13dd-4d06-9acd-6cf2a7791d53',
    });
  });

  it('rejects invalid business id', () => {
    expect(() => createTenantContext({ businessId: 'business-a' })).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify failure**

```bash
pnpm --filter @modelo-chat-bot/database test -- tenant-context.test.ts
```

Expected: FAIL porque o módulo não existe.

- [ ] **Step 3: Implement validated tenant context**

```ts
import { businessIdSchema } from '@modelo-chat-bot/contracts';

export interface TenantContext {
  businessId: string;
}

export function createTenantContext(input: unknown): TenantContext {
  const parsed = businessIdSchema.parse(
    typeof input === 'object' && input !== null && 'businessId' in input
      ? (input as { businessId: unknown }).businessId
      : undefined,
  );
  return { businessId: parsed };
}
```

`withTenant` deve abrir transação, executar:

```sql
select set_config('app.business_id', $1, true);
```

e então executar o callback dentro da mesma transação.

- [ ] **Step 4: Run tests and typecheck**

```bash
pnpm --filter @modelo-chat-bot/database test
pnpm --filter @modelo-chat-bot/database typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/database
git commit -m "feat(database): add validated tenant context"
```

---

### Task 6: Row Level Security e prova automatizada de isolamento

**Files:**
- Create: `supabase/migrations/202608220002_rls.sql`
- Create: `packages/database/tests/tenant-isolation.test.ts`
- Modify: `packages/database/package.json`

**Interfaces:**
- Consumes: `app.business_id` definido por `withTenant`.
- Produces: RLS para tabelas de tenant e teste provando isolamento entre Business A e Business B.

- [ ] **Step 1: Write failing isolation integration test**

O teste deve criar duas empresas e dois contatos com `withTenant`. Em seguida, ao consultar usando o contexto de A, deve enxergar somente A; ao usar B, somente B.

```ts
expect(aContacts.map((row) => row.business_id)).toEqual([businessA]);
expect(bContacts.map((row) => row.business_id)).toEqual([businessB]);
expect(aContacts.some((row) => row.business_id === businessB)).toBe(false);
```

Também deve tentar buscar `contactB.id` sob contexto A e esperar zero linhas.

- [ ] **Step 2: Run test before RLS**

```bash
pnpm --filter @modelo-chat-bot/database test -- tenant-isolation.test.ts
```

Expected: FAIL porque o contexto A ainda consegue observar dados de B.

- [ ] **Step 3: Implement RLS policies**

Para cada tabela tenant-scoped (`businesses` quando apropriado, `business_users`, `contacts`, `conversations`, `messages`), habilitar RLS e criar políticas baseadas em:

```sql
business_id = nullif(current_setting('app.business_id', true), '')::uuid
```

Para tabelas cujo tenant decorre de uma relação, manter também `business_id` materializado quando isso simplificar autorização e índices, conforme a especificação.

Criar função helper SQL estável:

```sql
create or replace function public.current_business_id()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('app.business_id', true), '')::uuid
$$;
```

- [ ] **Step 4: Reset database and prove isolation**

```bash
supabase db reset
pnpm --filter @modelo-chat-bot/database test -- tenant-isolation.test.ts
pnpm test
```

Expected: PASS; Business A não observa Business B.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/202608220002_rls.sql packages/database
git commit -m "feat(database): enforce tenant isolation with rls"
```

---

### Task 7: Business repository tenant-safe

**Files:**
- Create: `apps/api/src/modules/businesses/business.repository.ts`
- Create: `apps/api/src/modules/businesses/business.service.ts`
- Create: `apps/api/tests/businesses.test.ts`
- Modify: `apps/api/package.json`

**Interfaces:**
- Consumes: `TenantContext`, `withTenant`, `businessSchema`.
- Produces:
  - `BusinessRepository.findById(context: TenantContext, id: string): Promise<Business | null>`
  - `BusinessService.getCurrentBusiness(context: TenantContext): Promise<Business>`

- [ ] **Step 1: Write failing service test**

```ts
it('returns only the tenant business', async () => {
  const business = await service.getCurrentBusiness({ businessId: businessA });
  expect(business.id).toBe(businessA);
});
```

Outro teste deve configurar `businessId` inexistente e esperar erro `BusinessNotFoundError`.

- [ ] **Step 2: Run tests to verify failure**

```bash
pnpm --filter @modelo-chat-bot/api test -- businesses.test.ts
```

Expected: FAIL porque repository/service não existem.

- [ ] **Step 3: Implement repository and service**

Repository deve sempre receber `TenantContext`; não expor método `findById(id)` sem tenant.

Service deve buscar exatamente `context.businessId` e lançar erro tipado quando ausente.

- [ ] **Step 4: Run tests**

```bash
pnpm --filter @modelo-chat-bot/api test -- businesses.test.ts
pnpm test
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/businesses apps/api/tests/businesses.test.ts apps/api/package.json
git commit -m "feat(api): add tenant-safe business service"
```

---

### Task 8: API de negócio corrente com tenant derivado no servidor

**Files:**
- Create: `apps/api/src/modules/businesses/business.routes.ts`
- Create: `apps/api/src/plugins/tenant.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/tests/businesses.test.ts`

**Interfaces:**
- Consumes: `BusinessService.getCurrentBusiness`, tenant context validado.
- Produces: `GET /v1/business` retornando a empresa do contexto autenticado; nenhuma rota aceita `business_id` arbitrário no body/query para selecionar tenant.

- [ ] **Step 1: Write failing route tests**

Teste principal:

```ts
const response = await app.inject({
  method: 'GET',
  url: '/v1/business',
  headers: { 'x-test-business-id': businessA },
});
expect(response.statusCode).toBe(200);
expect(response.json().id).toBe(businessA);
```

Teste de segurança deve enviar `?business_id=<businessB>` com header de A e confirmar que a resposta continua sendo A.

O header `x-test-business-id` existe apenas no ambiente de teste; produção futuramente obterá o tenant da sessão autenticada.

- [ ] **Step 2: Run tests to verify failure**

```bash
pnpm --filter @modelo-chat-bot/api test -- businesses.test.ts
```

Expected: FAIL porque a rota/plugin ainda não existem.

- [ ] **Step 3: Implement tenant plugin and route**

O plugin deve decorar request com `tenantContext` criado server-side. Em `NODE_ENV=test`, usar `x-test-business-id`; fora de teste, ausência de principal autenticado deve retornar 401 até o plano de autenticação implementar a resolução real.

A rota não deve ler `business_id` de query ou body.

- [ ] **Step 4: Run security regression**

```bash
pnpm --filter @modelo-chat-bot/api test -- businesses.test.ts
pnpm test
pnpm lint
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api
git commit -m "feat(api): expose tenant-scoped business endpoint"
```

---

### Task 9: CI para qualidade e testes de isolamento

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `README.md`

**Interfaces:**
- Consumes: scripts raiz e testes das Tasks 1–8.
- Produces: CI em pull requests/push para `main` executando instalação, lint, typecheck, testes e verificação de migrations.

- [ ] **Step 1: Create a branch-only CI verification failure**

Antes do workflow, executar:

```bash
test -f .github/workflows/ci.yml
```

Expected: FAIL.

- [ ] **Step 2: Implement GitHub Actions workflow**

Workflow deve:

1. checkout;
2. setup Node 24.19.0;
3. setup pnpm 11.22.0;
4. `pnpm install --frozen-lockfile`;
5. iniciar Supabase CLI/local dependencies conforme documentação oficial validada no momento da implementação;
6. aplicar migrations limpas;
7. `pnpm lint`;
8. `pnpm typecheck`;
9. `pnpm test`;
10. `pnpm format:check`.

O workflow não deve conter credenciais reais; usar segredos apenas quando indispensáveis e nunca para ambiente local efêmero.

- [ ] **Step 3: Document local bootstrap**

README deve incluir comandos concretos:

```bash
pnpm install
supabase start
supabase db reset
pnpm test
pnpm --filter @modelo-chat-bot/api dev
```

E explicar que `.env.example` deve ser copiado para `.env` sem commit de segredos.

- [ ] **Step 4: Run full local verification**

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
git diff --check
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/ci.yml README.md
git commit -m "ci: validate foundation and tenant isolation"
```

---

## Completion Gate

Antes de considerar este plano concluído, o executor deve provar:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm format:check
git diff --check
```

Critérios adicionais:

- `GET /health` responde 200.
- Duas empresas de teste podem possuir o mesmo `whatsapp_user_id` sem colisão global.
- Um tenant não consegue listar ou buscar contatos do outro.
- A API não permite selecionar tenant usando `business_id` vindo do cliente.
- Nenhum segredo real existe no repositório.
- CI passa no pull request.

Depois desse gate, o próximo plano será **WhatsApp Webhook + persistência idempotente + fila de processamento**, construído sobre esta fundação.
