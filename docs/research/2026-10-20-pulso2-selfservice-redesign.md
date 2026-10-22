# Pulso 2.0 — revisão e remodelagem do Meu Assistente

Data: 20/10/2026. **Status: proposta, não aprovada; sem alterações na produção.**
Origem: Issue #244. T1 (PR #248) e T2 (PR #249) estão em rascunho. Não confundir com o ambiente antigo ainda rodando, cujo banco Neon está suspenso.

## Decisão de produto proposta

Nova Pulso será configurada pelo cliente, e não manualmente pelo fundador. O cliente preencherá dados simples, testará o atendente e publicará versões do seu assistente. A plataforma conservará um motor seguro e comum. O termo Playbook poderá desaparecer da interface, mas a estrutura versionada de conhecimento deve permanecer internamente até substituir os acoplamentos e validar rollback.

## Matriz do código existente

| Atual, fonte real | Papel atual | Direção |
| --- | --- | --- |
| apps/api/src/app.ts, server.ts | API, webhook Meta, sessões, recursos comerciais | Manter protocolos; reorganizar módulos por domínio |
| apps/api/src/sales/ e packages/database/src/sales.ts | Context Pack, regras, motor, fila, geração e retries | Manter guardrails; consumir versão publicada pelo próprio cliente |
| packages/database/src/assistant.ts, migrations/0020 e 0021 | Draft e cotas de simulação | Aproveitar PRs #248 e #249 |
| apps/web/src/assistant.tsx e assistant-simulator.tsx | Nome, três estilos, objetivo, conversa sintética | Tornar Meu Assistente a experiência principal |
| packages/database/src/settings.ts, playbook_versions, active_playbooks | Playbook controlado pela equipe da Pulso | Trocar gerenciamento manual por editor guiado e publicação pelo OWNER |
| apps/web/src/app.tsx, settings.tsx, platform.tsx | Inbox, comercial, ajustes e provisionamento de tenants | Redesenhar navegação, manter inbox e painel do fundador separado |
| auth/neon.ts, bootstrap-platform-admin.ts, bootstrap-pilot.ts | Neon Auth, identidade, OWNER e PLATFORM_ADMIN | Reconstruir login com identidade real e papéis distintos no banco novo |
| whatsapp_integrations, rota webhooks/meta/whatsapp | Phone Number ID ligado a tenant, assinatura e idempotência | Preservar número oficial e teste permitido; não duplicar webhooks |
| notificações, privacidade, mídia B2, pagamentos e auditoria | Proteções, pendências e retenção | Reutilizar; nunca autorizar pela IA ações financeiras |
| apps/web/src/settings.tsx e app.tsx | Refresh de telas a cada 3 s | Substituir consulta ociosa por eventos mais fallback econômico |
| #251/#252, workers | Polling histórico de 250 ms | Otimizar sem perder jobs; regressão de 265 testes passou integrada ao T1 localmente |

## Jornada recomendada de Meu Assistente (P0)

1. Identidade: nome do assistente, exatamente três estilos aprovados (simpático e próximo; profissional e objetivo; descontraído e acolhedor), objetivo em texto livre com sugestões editáveis.
2. Negócio: nome, categoria, descrição e horário; quem atende em exceções.
3. Conhecimento self-service: serviços e produtos, valores aprovados, FAQ, políticas, prazos confirmados e arquivos opcionais. Informação ausente não pode ser inventada.
4. Comportamento: saudação, retorno de cliente, ausência, coleta de informações e handoff. Agendamento e pagamentos exigem integrações e autoridade próprias; objetivo livre não as cria.
5. Simulador: usa mesmo motor e rascunho do tenant, sem mensagens Meta reais nem mutações comerciais; cotas para não esgotar IA.
6. Publicação: checagem, confirmação explícita OWNER, versão imutável e rollback seguro. Salvar rascunho nunca altera automaticamente o bot ativo.

Estados: SEM CONFIGURAÇÃO, RASCUNHO, TESTÁVEL, PUBLICÁVEL, ATIVO e SUSPENSO. Sem versão ativa válida, bloquear resposta externa ou escalar para humano, não improvisar.

## Navegação proposta

Visão Geral (status e próximos passos); Meu Assistente (identidade e personalidade); Conhecimento (serviços e FAQs); Testar (simulação); Conversas (inbox e humano); Configurações (WhatsApp, equipe, cobrança futura). O fundador vê visão própria de integridade, quota, erros e suporte excepcional. CRM, oportunidades e métricas podem permanecer acessíveis porém secundários até validados como produtos self-service.

## Permissões e isolamento

- FUNDADOR ou PLATFORM_ADMIN: operação global, custos e saúde. Não herda acesso indiscriminado aos dados de clientes.
- OWNER do tenant: edita e publica assistente, administra conhecimento, número e equipe.
- MEMBER: atende conversas e recebe permissões específicas; não publica assistente nem muda Pix por permissão implícita.
- SUPPORT: somente atendimento excepcional, com tenant e sessão autorizados, auditoria.
- IA: aplica versão publicada, jamais confirma pagamentos, inventa preço, apaga registros ou contorna políticas.
- Fundador pode ser simultaneamente PLATFORM_ADMIN e OWNER do ambiente de testes, com grants distintos e identidade verificada.

## O que manter, o que retirar

Manter: Meta Cloud API oficial, inbox, takeover, idempotência, RLS multi-tenant, registros críticos, segurança de pagamento, métricas úteis, memória e privacidade.
Tirar da operação principal: publicação manual de playbooks por operador, editor markdown obrigatório, fluxo de configuração feito pelo fundador, telas comerciais excessivamente complexas para novos clientes.
Não remover tabelas ou permissões antigas sem migração testada. Congelar o piloto anterior para rollback e somente desativar seu processo após substituição comprovada.
Postergar: campanhas outbound, construtor visual amplo, milhares de integrações, billing SaaS completo, apps nativos. Já estão na visão da Issue #244, mas não no P0.

## Base nova Free e número atual

A base original Neon pulso-controlled está suspensa por 110,09 CU-h consumidas de 100 CU-h, mas recebeu snapshot manual. O projeto secundário Modelo-Chat-Bot está praticamente vazio; NÃO é cópia da identidade ou dos dados.
Se o fundador confirmar que histórico anterior é descartável, pode-se inicializar base limpa com migrations, criar identidade verdadeira no provedor Auth, vincular OWNER e PLATFORM_ADMIN, configurar tenant teste, conectar Phone Number ID atual e limitar inbound processado ao número pessoal de teste. O número Meta não precisa ser comprado novamente. Não criar webhook duplo nem trocar DATABASE_URL sem testes de rollback.
Sem serviços pagos antes do primeiro cliente e sem promessa de disponibilidade 24/7 no Neon Free.

## Alternativas discutidas

A — Só nome + objetivo + três estilos: rápido, porém não é self-service funcional sem conhecimento e publicação.
B — Assistente configurável guiado + conhecimento + teste + publicação versionada: **RECOMENDAÇÃO**, entrega autonomia sem reinventar o motor.
C — Automação visual completa, marketplace de integração e billing na primeira versão: adia lançamento e amplia risco/custo, reservar para P1–P3.

## Etapas propostas

D0 Aprovar esta redefinição e telas; atualizar a spec vinculada à Issue #244.
D1 Resolver PRs #248 e #249, checks e habilitar em staging isolado.
D2 Conhecimento self-service e personalização com dados validados e RLS.
D3 Publicação/rollback atômico por tenant e integração do motor à versão ativa.
D4 Projeto Neon Free limpo, identidade FUNDADOR/OWNER, número Meta atual, allowlist e redução de polling.
D5 Testes completos, múltiplos tenants, segurança, recuperação de banco, webhook de teste, painel em tempo real, controle de quota; somente então cutover autorizado.

## Portões de aceite

Proprietário configura/testa/publica sem intervenção manual na base de dados; um tenant não lê nem publica para outro; draft não altera a versão ativa; rollback seguro; pagamentos e preços não são inventados; número oficial do WhatsApp permanece; nenhum gasto recorrente inesperado; métricas de Neon e IA visíveis; mensagens não se perdem nem são enviadas em duplicidade.

**Decisões pendentes:** (1) assistente geral com objetivo livre ou vendedor especializado como padrão; (2) grau da navegação simplificada; (3) autorização final para descartar somente os dados de teste do banco antigo, sem destruir snapshot; (4) aceite da spec antes de qualquer remodelagem funcional.
