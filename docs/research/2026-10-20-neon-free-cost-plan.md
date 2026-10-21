# Estratégia gratuita Neon para Pulso (proposta)

Data: 20/10/2026. Documento preparatório, sem autorização para mudar produção ou dados.

## Prioridade comercial
A Pulso deve evitar despesas recorrentes de infraestrutura até receber o primeiro pagamento de cliente. Não contratar planos pagos nem criar contas para contornar indevidamente restrições.

## Limites anunciados em 02/10/2026
Neon Free: até 100 projetos na mesma conta/organização, 1 GB PostgreSQL por projeto, 100 CU-horas mensais por projeto e 10 branches por projeto. Não é um banco agregado de 100 GB. Melhor usar projetos legítimos dentro da conta já existente, não criar emails novos.

Fonte primária: https://neon.com/blog/neon-free-plan-1-gb-per-project

## Arquitetura existente
- Backend/webhook OCI, WhatsApp Meta e Sales Brain em serviços separados de Neon.
- DATABASE_URL alimenta PostgreSQL pg.Pool e o banco relacional multi-tenant, com RLS, transações, auditoria, conversas, contatos, CRM, oportunidades, orçamentos, pagamentos e rascunhos.
- Neon Managed Better Auth alimenta login e sessão por proxy; migrar auth não equivale a trocar DATABASE_URL.
- Mídia bruta deve permanecer em object storage privado, não em tabelas PostgreSQL.
- Verificação feita na OCI em 20/10: API, painel e túnel ativos; /readiness da API respondeu 503 database:error. Logs anteriores reportaram "Your account or project has exceeded the quota". A dimensão da quota (storage, compute, etc.) ainda não foi identificada.

## Achado técnico com forte impacto potencial em CU-horas
- apps/api/src/sales/worker.ts: startSalesWorker cria setInterval com tick() a cada 250 ms; tick() invoca database.claimSalesJob() mesmo quando a fila está vazia.
- apps/api/src/notifications/worker.ts: tick a cada 250 ms com database.claimNotificationDispatches() quando worker habilitado.
- apps/api/src/media.ts: consulta listExpiredRawMedia() a cada 60 segundos quando adapters estão habilitados.
- apps/api/src/privacy/worker.ts: ciclo por hora.
- Os timers rápidos podem manter o Neon continuamente ativo e inviabilizar o scale-to-zero. Isso é hipótese técnica sustentada pelo código, não prova da dimensão efetivamente esgotada no painel da Neon.
- Orientação Neon: conexões frequentes e processos recorrentes podem impedir autosuspensão. A 0.25 CU, 100 CU-h equivalem a 400 horas de banco acordado; não cobre um mês de execução continuamente ativa.
Fonte: https://neon.com/docs/manage/endpoints/

## Decisão recomendada para o piloto
1. Medir no console Neon o uso de storage, CU-horas e outros limites do projeto exato, antes de migrar, apagar dados ou mudar planos.
2. Reduzir polling ocioso do worker sem prejudicar latência WhatsApp, idempotência, retomada após falha e handoff humano. Estudar wake-up disparado por evento com fallback de recuperação lento e testes de concorrência; não simplesmente aumentar o timer.
3. Manter CRM, conversas recentes, usuários e oportunidades no mesmo PostgreSQL principal. Separar em bancos diferentes agora quebraria joins, constraints e transações.
4. Usar PostgreSQL local para testes e avaliações; armazenar arquivos binários no storage privado, com política de retenção vigente.
5. Considerar arquivamento de conversas antigas ou um projeto Neon dedicado por cliente somente com métricas que justifiquem e após desenho de autorização, backup, acesso ao histórico e transações distribuídas.
6. Em projetos gratuitos distintos, medir consumo separadamente. Multiplicar projetos não garante disponibilidade: o mesmo worker de polling contínuo pode esgotar os 100 CU-h mensais de cada projeto.
7. Nenhuma alteração de produção, migração de dados, publicação ou mudança de cobrança sem aprovação específica.

## Critério de sucesso antes de implantação
- Identificar qual limite foi excedido com dados do painel do Neon.
- Demonstrar escala a zero em ambiente isolado e comportamento correto de filas e retomadas.
- Rodar testes de tenant isolation, RLS, pagamentos, handoff e Playwright.
- Garantir backup e rollback e validar smoke de WhatsApp.
- Estado atual do documento: PROPOSTA, NÃO IMPLEMENTADO.