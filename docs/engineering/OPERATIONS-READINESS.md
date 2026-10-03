# Prontidão operacional — Pulso MVP

Data: 28/08/2026
Status: **PRODUCT DEFINITION GATE APROVADO; execução de deploy continua condicionada aos tickets implementados e checks de release**.

> **Estado operacional em 02/10/2026:** o runtime vigente está na OCI e o procedimento executável atual está em `ops/RUNBOOK.md`. Referências históricas a Railway em registros datados não definem o deploy atual.

## Objetivo

Deixar definidos os controles operacionais que não dependem da implementação funcional, para que o trabalho pós-gate não precise rediscutir secrets, ambientes, deploy, rollback, backup, observabilidade ou critérios de release.

Este documento não escolhe framework, ORM, fila ou biblioteca. Essas decisões pertencem à spec pós-gate.

## 1. Ambientes

O MVP trabalha com três contextos operacionais:

1. **local** — desenvolvimento e testes sem cliente real;
2. **teste controlado** — integração real com provedores e números de teste antes do piloto;
3. **piloto** — Robinson & Robinson com dados reais depois de autorização de go-live.

Nunca reutilizar banco, tokens ou credenciais do piloto em testes locais. O ambiente de teste controlado deve ser distinguível do piloto em logs e configurações.

## 2. Contrato de configuração

A lista semântica de variáveis está em `/.env.example`.

Regras:

- `.env` e variantes locais nunca são versionados;
- secrets reais ficam no arquivo privado de runtime da OCI ou nos gerenciadores dos provedores, conforme a origem;
- frontend nunca recebe token da Meta, chave OpenAI, connection string administrativa ou segredo de autenticação;
- variáveis públicas devem ser tratadas separadamente das variáveis server-side;
- rotação de segredo não pode exigir alteração de código;
- valores específicos de tenant ficam em configuração protegida do domínio quando forem dados de negócio, não espalhados em env global.

## 3. Responsabilidade por segredo

| Configuração | Uso | Onde deve existir |
| --- | --- | --- |
| `DATABASE_URL` | backend → Neon | runtime privado da OCI/teste local protegido |
| `NEON_AUTH_BASE_URL` | identidade administrativa | runtime privado da OCI |
| `NEON_AUTH_COOKIE_SECRET` | cookie/sessão do Neon Managed Better Auth | runtime privado da OCI |
| `AI_GATEWAY_API_KEY` | modelos via Vercel AI Gateway | runtime privado da OCI |
| `META_APP_SECRET` | validação Meta | runtime privado da OCI |
| `META_WEBHOOK_VERIFY_TOKEN` | handshake do webhook | runtime privado da OCI + configuração Meta |
| `META_WHATSAPP_ACCESS_TOKEN` | envio pela Cloud API | runtime privado da OCI |
| IDs Meta de conta/número | roteamento da integração | backend/configuração protegida |
| credenciais do object storage | retenção server-side de mídia bruta do MVP multimodal | backend/rotina operacional |

Nenhum segredo é documentado com valor real no GitHub.

## 4. Deploy

O ciclo atual de release, migration, restart, readiness, rollback e recuperação está em `ops/RUNBOOK.md`. Esta seção mantém os critérios de aceite do deploy.

Com o gate aprovado, uma release só pode avançar depois dos tickets aplicáveis implementados e quando:

- CI/checks estiverem verdes;
- migrations necessárias tiverem sido revisadas;
- secrets obrigatórios existirem no ambiente alvo;
- health check responder;
- aplicação conseguir conectar ao banco sem executar ação comercial;
- integração Meta estiver em modo/teste apropriado antes do piloto;
- Core Evals e Client Evals aplicáveis estiverem verdes;
- nenhuma falha crítica conhecida estiver aberta.

### Ordem operacional de publicação

```text
validar build/checks
→ aplicar migration compatível
→ publicar backend
→ validar health/readiness
→ publicar painel
→ validar login/autorização
→ validar integração em ambiente controlado
→ smoke test
→ somente então liberar tráfego do piloto
```

Não ativar o bot para clientes apenas porque o deploy terminou. **Deploy e go-live são ações diferentes.**

## 5. Rollback

Rollback deve priorizar parar dano antes de recuperar conveniência.

Ordem mínima:

1. usar a pausa global da IA quando houver risco de resposta incorreta;
2. interromper envio automático se necessário;
3. reverter aplicação para a última versão conhecida como estável;
4. nunca reverter migration destrutiva automaticamente;
5. validar integridade do banco e mensagens pendentes;
6. executar smoke test reduzido antes de reativar a IA.

Versão de Playbook pode voltar somente para uma versão previamente aprovada, conforme a política de publicação do produto.

## 6. Banco e migrations

Regras pré-definidas para a futura implementação:

- toda migration entra versionada no repositório;
- migrations são revisadas junto do ticket que exige a mudança;
- mudanças destrutivas exigem plano explícito de preservação/backup;
- tenant isolation e constraints de integridade não podem depender só da UI;
- deploy não deve executar seed de dados de demonstração no ambiente piloto;
- dados do Playbook/tenant devem ser carregados de forma identificável e auditável.

O mecanismo/ORM exato será decidido na spec.

## 7. Backup e restauração

Antes do piloto:

- confirmar capacidade de backup do Neon no plano ativo;
- definir export/backup adicional somente se o requisito real ultrapassar o recurso nativo;
- o ticket multimodal usa object storage privado S3 compatível para retenção server-side de foto/áudio/documento; Backblaze B2 é o padrão controlado e backup adicional continua separado até existir requisito real;
- executar **ao menos um teste de restauração** antes do go-live;
- registrar data, ambiente, responsável e resultado do teste.

Um backup sem teste de restauração não conta como controle validado.

O script versionado `pnpm backup:restore:drill` valida dump/restore somente em banco descartável, vazio e diferente da origem. Ele não substitui a política de backup/restore do Neon nem autoriza restauração sobre o banco ativo. Ver `ops/RUNBOOK.md`.

## 8. Observabilidade mínima

Começar com os recursos nativos dos provedores antes de contratar plataforma adicional.

Cada processamento relevante deve permitir correlação por IDs técnicos, sem depender de conteúdo sensível. Registrar no mínimo:

- tenant;
- correlation/message ID quando aplicável;
- etapa do pipeline;
- sucesso/falha;
- latência;
- tipo de erro;
- ação humana crítica com usuário responsável.

Alertas operacionais mínimos antes do piloto:

- backend indisponível;
- falha recorrente de webhook/envio;
- falha de conexão com banco;
- falha recorrente do provedor de IA;
- pendência acionável não resolvida conforme cadência do produto;
- qualquer falha crítica definida em `docs/product/PILOT-METRICS.md`.

Limiar, destinatário, canal e teste datado de cada alerta precisam ser registrados antes do piloto real. Ausência desse registro deve ser tratada como pendência, não como alerta configurado.

Não logar chave, token, comprovante bruto, documento sensível ou conteúdo integral sem necessidade.

## 9. Incidente

Fluxo mínimo:

```text
detectar
→ pausar/mitigar
→ preservar evidência técnica mínima
→ identificar tenant/impacto
→ corrigir
→ validar
→ reativar
→ registrar aprendizado/eval quando aplicável
```

Incidentes de dados seguem também `docs/product/PRIVACY-RETENTION.md`.

## 10. Critério de “pronto para conectar a tapeçaria”

A estrutura técnica só poderá ser considerada pronta para receber o WhatsApp real quando, pós-gate:

- backend e painel estiverem publicados em ambiente controlado;
- banco/migrations estiverem validados;
- login e permissões estiverem validados;
- health/readiness estiverem verdes;
- secrets estiverem configurados sem aparecer no repositório;
- backup/restore tiver sido testado;
- observabilidade mínima estiver funcional;
- smoke test com número de teste tiver passado;
- Client Evals da Robinson & Robinson não tiverem falha crítica conhecida.

Nesse ponto, a etapa restante passa a ser onboarding do número/ativos reais da Robinson & Robinson e smoke test final do piloto.
