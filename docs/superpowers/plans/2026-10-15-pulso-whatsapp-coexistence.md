# WhatsApp Coexistence da Pulso — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended when independent task review is useful) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** permitir testes controlados no número autorizado da Pulso, com bot e WhatsApp Business coordenados e devolução explícita para a IA.

**Architecture:** reaproveitar webhook, mensagens, tenants, estados de conversa e botões do painel. Adicionar um sinal por integração para Coexistence, identificar saídas do Business App e persistir/pausar a conversa de forma idempotente. O primeiro escopo usa mensagens novas; não importa histórico nem redesenha o painel.

**Tech Stack:** TypeScript, Fastify, PostgreSQL/Neon, node:crypto, pg, Zod, Vitest e transporte WhatsApp oficial. Nenhuma dependência nova é necessária para interpretar o envelope Meta documentado.

**Spec:** [proposta do vendedor e Coexistence](../../research/2026-10-15-pulso-vendas-coexistencia-configuracao-guiada.md), com direção e prioridade aprovadas pelo proprietário na conversa de 15/10/2026. O [roteiro geral](../../plans/2026-10-15-pulso-remanejamento-roadmap.md) delimita as fases posteriores.

**Status:** PLANO PARA REVISÃO. Nenhuma tarefa funcional executada. A revisão do plano não comprova elegibilidade do número nem autoriza operações reais por si só.

**Base inspecionada:** main em 2667a53d67664a8ee8cb403d90a0e83d71065fd8. Antes da execução, atualizar a inspeção de branch/HEAD/diff/worktrees e preservar alterações não relacionadas.

## Global Constraints

- Preservar isolamento entre tenants, autorização no backend e idempotência.
- IA silenciosa durante HUMAN_ACTIVE.
- Não inventar preço, desconto, prazo, estoque, disponibilidade ou condição.
- Comprovante não confirma pagamento; WON exige a condição autorizada.
- Primeiro teste restrito à Pulso e a contatos autorizados; Robinson/Daniel não participa desta fase.
- Não criar billing, editor comercial, onboarding público ou novo painel nesta entrega.
- Não mudar modelo/runtime de IA, hospedagem ou configuração do Gate.
- Usar o número confirmado na Tarefa 0; não apagar registro, migrar ou trocar número por tentativa.
- Não usar credenciais ou banco de produção para testes locais.
- A autenticação do webhook deve corresponder ao transporte real; um envelope de BSP não deve ser tratado como Meta direto sem validação própria.

## Review Focus

1. **API_ONLY versus Business App:** Tarefa 0 deve confirmar uma rota suportada para o número; não presumir que Coexistence é uma flag no app Meta.
2. **Duplicidade e lote misto:** Tarefas 2–3 devem processar eco humano antes de inbound do mesmo callback e não gerar efeito duas vezes.
3. **Concorrência no envio:** Tarefas 3–4 devem impedir novo envio depois da pausa sem apagar resultado de envio já iniciado.
4. **Atribuição e tenant:** Tarefa 3 deve usar o destinatário da mensagem do dono, resolver tenant pelo número da integração e não atribuir a mensagem a um usuário logado inexistente.
5. **Retomada e evento atrasado:** Tarefa 4 deve exigir devolução explícita, preservar casos terminais e não reproduzir mensagens antigas automaticamente.

## 1. Mapa de arquivos

| Arquivo | Responsabilidade nesta entrega |
| --- | --- |
| docs/engineering/WHATSAPP-COEXISTENCE-PULSO.md — novo | Viabilidade, transporte escolhido, configuração e roteiro operacional, sem segredos |
| docs/PRODUCT-DECISIONS.md e docs/PRODUCT-DEFINITION-GATE.md | Registrar o recorte aprovado para teste interno antes do código |
| docs/product/ADMIN-PANEL.md e docs/CURRENT-STATE.md | Registrar regra de controle e estado efetivamente validado, nas respectivas etapas |
| packages/database/migrations/0020_whatsapp_coexistence.sql — novo | Sinal por integração, origem da mensagem e política restrita de auditoria necessária |
| packages/database/src/coexistence.ts — novo | Ingestão transacional de mensagens do app e pausa da conversa |
| packages/database/src/index.ts | Composição do store, configuração da integração e exclusão de Coexistence no retorno automático |
| apps/api/src/whatsapp/webhook.ts | Parser do evento smb_message_echoes |
| apps/api/src/app.ts | Receber ecos autenticados e processá-los antes de entradas que poderiam acionar IA |
| apps/api/tests/whatsapp-coexistence-parser.test.ts — novo | Contrato puro de parsing |
| apps/api/tests/whatsapp-coexistence.test.ts — novo | Fronteira HTTP + banco + controle de conversa |
| apps/api/tests/human-takeover.test.ts | Regressão de takeover, devolução e modo legado |
| apps/api/tests/sales-worker.test.ts | Corrida entre envio em partes e intervenção pelo app, se a cobertura existente não bastar |
| packages/database/tests/tenant-isolation.test.ts | Garantir isolamento nas novas escritas |

O número 0020 é o próximo livre no snapshot. Se a main avançar, usar o próximo número livre sem renumerar migrations publicadas.

apps/web/src/app.tsx permanece sem redesenho. Alterá-lo somente se um teste demonstrar que os controles já existentes não conseguem representar o estado humano ou fazer a devolução. Essa correção deve ser mínima e ter aceite próprio.

## 2. Contrato mínimo da implementação

### Dados

- whatsapp_integrations.coexistence_enabled: boolean, NOT NULL, DEFAULT false.
- messages.message_origin: text, NOT NULL, DEFAULT 'WHATSAPP_API', com valores permitidos 'WHATSAPP_API' e 'WHATSAPP_BUSINESS_APP'.
- Reutilizar a unicidade existente (tenant_id, external_message_id).
- Integração existente não é habilitada pela migration.
- A API pública não recebe endpoint novo para habilitar Coexistence.
- Configuração interna aceita coexistenceEnabled opcional; omitir em uma atualização preserva o valor anterior. Inserção sem valor usa false.

### Interfaces novas

No módulo packages/database/src/coexistence.ts:

```ts
export type BusinessAppEcho = {
  externalMessageId: string;
  to: string;
  messageType: string;
  textBody: string | null;
  sentAt: Date;
};

export function createCoexistenceStore(pool: Pool): {
  ingestWhatsAppBusinessAppEchoes(
    phoneNumberId: string,
    echoes: readonly BusinessAppEcho[],
  ): Promise<boolean>;
};
```

O tipo é reexportado por @pulso/database, seguindo o padrão existente. O store é composto em createDatabase, sem criar outra conexão/banco por tenant.

No parser apps/api/src/whatsapp/webhook.ts:

```ts
export function parseWhatsAppBusinessAppEchoes(
  rawBody: Buffer,
): Map<string, BusinessAppEcho[]>;
```

- O parser somente normaliza; validação da assinatura continua na fronteira HTTP.
- Agrupa por metadata.phone_number_id.
- Processa changes com field igual a smb_message_echoes e os itens de value.message_echoes.
- O contato destinatário é echo.to, não echo.from.
- Texto vem de text.body; para mídia, usar caption quando existir, ou null, preservando o tipo.
- Ignorar campos/eventos desconhecidos sem afetar o parsing de messages/statuses existente.
- Rejeitar eco conhecido sem ID, destinatário ou timestamp válido.
- History e smb_app_state_sync não geram conversas novas, inferência ou replay nesta entrega.

### Resultado da ingestão

- true: lote persistido, duplicado ou aceito sem efeitos para integração conhecida desabilitada.
- false: número não mapeado.
- Erro de banco: exceção; transação revertida para permitir retry.
- Integração conhecida desabilitada com eco recebido gera aviso operacional sem conteúdo do cliente; não habilita a função sozinha.
- Número conhecido habilitado: inserir saída e mudar a conversa para HUMAN_ACTIVE na mesma transação.
- Suspensão operacional do tenant não concede permissão para enviar; mensagens recebidas continuam seguindo o contrato existente de retenção.

### Política de controle

- Coexistence habilitado: HUMAN_ACTIVE não volta automaticamente por inatividade, seja a intervenção iniciada no app ou no painel.
- Coexistence desabilitado: preservar retorno de 15 minutos já aprovado para o modo legado.
- Mensagem manual não autentica uma identidade OWNER/MEMBER. Registrar origem e auditoria sem inventar actor_auth_subject.
- Não converter texto manual em aprovação de orçamento, pagamento, desconto ou WON.
- Eco novo e atrasado pode pausar conservadoramente; eco duplicado conhecido não pausa novamente depois de devolução.
- Devolver para IA mantém bloqueios WON/LOST existentes e espera a próxima entrada do consumidor; não reprocessa automaticamente o backlog antigo.
- Envio já despachado não pode ser recolhido. Depois da pausa, não iniciar nova parte ou tentativa.

## 3. Tarefa 0 — verificar número, transporte e ambiente

**Files:** criar docs/engineering/WHATSAPP-COEXISTENCE-PULSO.md na execução; registrar escopo em PRODUCT-DECISIONS, PRODUCT-DEFINITION-GATE e contrato de controle do painel antes de código funcional. Não alterar AGENTS.md/CLAUDE.md.

**Interfaces:**
- Consome: ativos protegidos do número da Pulso, estado real do ambiente e proposta aprovada.
- Produz: registro de número-alvo, tenant, classificação de cadastro, elegibilidade, caminho escolhido, eventos/autenticação esperados, impacto e recuperação.

- [ ] Ler as instruções e o estado atual; conferir branch, HEAD, status, diff, untracked relevantes e worktrees.
- [ ] Reutilizar worktree da tarefa se existir; na execução de código, isolar branch própria da main correta. Não misturar a branch de estudos com código funcional.
- [ ] Conferir número completo privadamente, Phone Number ID, WABA, app, tenant e acesso ao Business App.
- [ ] Classificar o cadastro como app, API ou Coexistence já existente, usando evidência atual. Os registros de setembro mostram Cloud API; isso não prova presença no Business App.
- [ ] Confirmar rota suportada, elegibilidade e permissões sem remover registro ou vincular ativo.
- [ ] Confirmar que Playbook, identidade e informação do teste representam a Pulso; não reutilizar a marca Robinson como se fosse a demonstração atual.
- [ ] Confirmar ambiente de teste isolado. Se runtime/credencial/allowlist forem compartilhados com empresas ativas, não alternar flags globais para fazer o teste.
- [ ] Conferir acesso operacional alternativo para deploy e recuperação, já que Gate está offline.
- [ ] Registrar o recorte: mensagens novas, controle explícito nas integrações habilitadas, histórico fora do primeiro teste.
- [ ] Registrar estado dos bloqueios #176/#177/#235 com evidência; resolver somente os que de fato bloquearem a validação da entrega, em mudanças focadas.
- [ ] Commit de documentação da viabilidade e escopo.

**Passa quando:** número e rota elegíveis estão comprovados, efeito operacional está entendido e existe recuperação.

**Condição de parada específica:** se o número for API-only e a rota exigir novo cadastro/migração, apresentar esse procedimento e seus efeitos antes de executá-lo. Não excluir conta ou desregistrar como experimento.

**Transporte:** o detalhamento abaixo parte do envelope Meta direto. Se o caminho escolhido exigir autenticação, payload ou envio próprios de um BSP, registrar seu contrato e acrescentar a adaptação mínima desse caminho antes da implantação. Não implementar ambos antecipadamente nem conectar um endpoint sem autenticação correta.

## 4. Tarefa 1 — acrescentar dados mínimos sem habilitar o canal

**Files:** criar migration 0020; modificar WhatsAppIntegrationInput/configureWhatsAppIntegration em packages/database/src/index.ts; testar em apps/api/tests/whatsapp-coexistence.test.ts e packages/database/tests/tenant-isolation.test.ts.

**Interfaces:**
- Consome: configuração interna existente da integração.
- Produz: campos definidos na seção 2; configuração com coexistenceEnabled opcional.

- [ ] Escrever testes de banco: integração existente continua false; mensagem existente recebe origem WHATSAPP_API; nova integração sem flag usa false; atualização sem flag preserva valor já true; campo inválido é rejeitado.
- [ ] Rodar os testes no PostgreSQL descartável e confirmar falha pela ausência da migration/contrato.
- [ ] Criar migration aditiva e estender somente a configuração interna.
- [ ] Prever política de auditoria restrita à ação WHATSAPP_BUSINESS_APP_MESSAGE, tenant resolvido e ator nulo; não ampliar permissões humanas ou liberar auditoria arbitrária.
- [ ] Confirmar que um usuário de outro tenant não lê/altera configuração nem mensagens novas.
- [ ] Rodar testes e verificar resultado sem skips dos testes de banco.
- [ ] Commit: feat: add controlled WhatsApp coexistence metadata.

**Aceite:** banco prepara a capacidade; nenhum número ou tenant muda de modo automaticamente.

## 5. Tarefa 2 — interpretar mensagens do Business App

**Files:** apps/api/src/whatsapp/webhook.ts; criar apps/api/tests/whatsapp-coexistence-parser.test.ts.

**Interfaces:**
- Consome: Buffer do payload Meta.
- Produz: parseWhatsAppBusinessAppEchoes e BusinessAppEcho conforme seção 2.

- [ ] Escrever testes com envelope oficial de exemplo normalizado e IDs fictícios.
- [ ] Fixar assertions: um eco textual para to=5511000000001 resulta no destinatário 5511000000001; timestamp em segundos vira Date correto; dois números geram dois grupos; mídia mantém tipo e caption/null; messages/statuses não viram ecos.
- [ ] Cobrir evento desconhecido, history e smb_app_state_sync sem inferência; eco conhecido inválido deve ser rejeitado.
- [ ] Rodar pnpm exec vitest run apps/api/tests/whatsapp-coexistence-parser.test.ts; confirmar falha inicial do novo comportamento.
- [ ] Implementar o parser com Zod já instalado, sem nova dependência.
- [ ] Rodar parser e whatsapp-webhook.test.ts para provar que entrada/status legados permanecem válidos.
- [ ] Commit: feat: parse WhatsApp Business App message echoes.


Exemplo mínimo de assertion do parser (fixture com timestamp '1700000000', mensagem 'wamid.coex-1', número 'phone-pulso-test' e destinatário '5511000000001'):

```ts
expect(parsed.get('phone-pulso-test')).toEqual([
  {
    externalMessageId: 'wamid.coex-1',
    to: '5511000000001',
    messageType: 'text',
    textBody: 'Eu continuo por aqui',
    sentAt: new Date(1700000000000),
  },
]);
```

O teste deve chamar parseWhatsAppBusinessAppEchoes com o envelope completo da fixture; parsed é o Map devolvido.

**Aceite:** o evento não é confundido com pergunta do consumidor nem com confirmação de entrega.

## 6. Tarefa 3 — persistir a mensagem e pausar a conversa

**Files:** criar packages/database/src/coexistence.ts; compor/exportar em index.ts; integrar em apps/api/src/app.ts; ampliar apps/api/tests/whatsapp-coexistence.test.ts.

**Interfaces:**
- Consome: Map do parser, pool existente e contexto de ingestão do banco.
- Produz: database.ingestWhatsAppBusinessAppEchoes(phoneNumberId, echoes): Promise<boolean> e persistência/controle do mesmo atendimento.

- [ ] Escrever testes HTTP assinados com banco descartável para: texto manual novo, eco duplicado, número desconhecido, assinatura inválida, integração desabilitada e dois tenants.
- [ ] Exigir uma mensagem OUTBOUND com origem WHATSAPP_BUSINESS_APP, contato correspondente a to, HUMAN_ACTIVE e zero novos jobs comerciais provocados pelo eco.
- [ ] Exigir que repetir o evento não duplique mensagem/auditoria nem provoque novo efeito.
- [ ] Testar falha no meio da transação: mensagem e controle não podem ser confirmados pela metade.
- [ ] Rodar a suíte focada e observar falhas antes de implementar.
- [ ] Implementar ingestão usando resolução por phone_number_id, contexto transacional e RLS existentes. Resolver/criar contato e conversa sem confiar em tenant_id do cliente.
- [ ] Bloquear a conversa em transação; se a mensagem já existe, não modificar estado nem origem. Se é nova, inserir, marcar HUMAN_ACTIVE e auditar a ação WHATSAPP_BUSINESS_APP_MESSAGE sobre a conversa com ator nulo, sem identidade administrativa falsa.
- [ ] Invalidar trabalho pendente que ainda não entrou em SENDING, seguindo o padrão atual de takeover. Preservar attempts/resultados em andamento e UNCERTAIN.
- [ ] Na rota autenticada, processar os ecos antes dos inbounds do mesmo callback. Responder 401 para assinatura inválida, 400 para payload conhecido inválido, 422 para número desconhecido e 200 somente após persistência/aceite conforme contrato.
- [ ] Não executar publicação de Playbook, aprovação financeira ou mudança comercial por texto do eco.
- [ ] Rodar testes HTTP/banco e isolamento.
- [ ] Commit: feat: pause AI after Business App intervention.

**Aceite:** persistência e pausa são atômicas; retries e lote misto não iniciam resposta da IA indevida.

## 7. Tarefa 4 — preservar controle humano e retomar com segurança

**Files:** autoReturnInactiveHumanConversations em packages/database/src/index.ts; tests human-takeover e whatsapp-coexistence; sales-worker.test.ts quando necessário. Reutilizar beginSalesSend e deliverSalesMessages existentes.

**Interfaces:**
- Consome: coexistence_enabled e estados atuais.
- Produz: mesmos endpoints /takeover e /return-to-ai, com exclusão do modo Coexistence na varredura de retorno automático.

- [ ] Escrever teste: integração habilitada permanece HUMAN_ACTIVE depois de mais de 15 minutos simulados no banco; integração desabilitada mantém o comportamento legado.
- [ ] Testar que assumir no painel uma conversa iniciada pelo app não remove essa proteção.
- [ ] Testar devolução autorizada e rejeição sem permissão; preservar bloqueios terminais WON/LOST.
- [ ] Testar evento duplicado depois de devolver: permanece AI_ACTIVE. Evento novo atrasado pausa conservadoramente e não dispara resposta.
- [ ] Testar resposta de IA pronta quando o humano ganha a corrida: nenhum envio começa depois do commit da pausa.
- [ ] Testar duas bolhas: se uma parte já foi despachada, seu resultado é preservado e a próxima não começa depois da pausa. Não prometer desfazer a primeira.
- [ ] Testar repetição de callback de envio da própria API: não atribuir à intervenção humana e não criar loop.
- [ ] Rodar os casos para obter falha do novo comportamento.
- [ ] Ajustar o filtro da varredura por integração, mantendo os outros filtros existentes. Não remover o retorno automático de todos os tenants.
- [ ] Manter a checagem de beginSalesSend antes de cada parte. Alterar a lógica de entrega somente se um teste demonstrar lacuna.
- [ ] Confirmar que retorno explícito não reenvia backlog antigo automaticamente e que nova entrada do consumidor pode seguir normalmente.
- [ ] Rodar regressões de takeover, sales worker e delivery status.
- [ ] Commit: fix: require explicit AI return for coexistence chats.

**Aceite:** dono mantém controle até devolver; a mudança é restrita ao número habilitado.

## 8. Tarefa 5 — validar o candidato antes de operação real

**Files:** testes e evidência de release; atualizar runbook de Coexistence. Sem publicação nesta tarefa.

**Interfaces:**
- Consome: commits técnicos anteriores e ambiente descartável.
- Produz: SHA candidato, resultados de checks, limitações e plano concreto de publicação/recuperação.

- [ ] Executar instalação reproduzível conforme packageManager/engines do repositório.
- [ ] Executar pnpm preflight, pnpm typecheck, pnpm lint e pnpm format:check.
- [ ] Executar pnpm test com TEST_DATABASE_URL descartável e confirmar que os casos novos não foram pulados.
- [ ] Executar Core/Client Evals conforme workflow, em banco de eval separado; não fazer comparação paga de modelos.
- [ ] Executar release:migrate-and-check e backup:restore:drill somente com bancos descartáveis apropriados.
- [ ] Executar build do painel e E2E exigidos pelo workflow; não confundir skip com resultado aprovado.
- [ ] Executar audit exigido no repo; registrar bloqueios ainda presentes, sem declará-los resolvidos por existir override em worktree não publicado.
- [ ] Se GitHub Actions não iniciar, usar o fallback oficial comprovado da #176. Se ele ainda não estiver pronto, registrar a lacuna; não alterar silenciosamente a regra de release.
- [ ] Revisar diff contra base, isolamento, validações e preservação dos testes legados; review independente quando viável, sem selecionar Astra sem autorização.
- [ ] Registrar evidência sem tokens, números pessoais, conteúdo de clientes ou dumps de banco.
- [ ] Abrir PR de código próprio e apresentar o candidato concreto para revisão.

**Aceite:** checks aplicáveis passam de verdade; nenhum bloqueio crítico é escondido como “só configuração”.

## 9. Tarefa 6 — publicação e vinculação em janela controlada

**Files:** runbook; configuração privada do ambiente; CURRENT-STATE somente depois do fato comprovado.

**Interfaces:**
- Consome: candidato aprovado, rota elegível da Tarefa 0 e procedimento de recuperação.
- Produz: integração real preparada com IA pausada, apta ao smoke restrito.

- [ ] Apresentar o efeito concreto de deploy/conexão e obter a autorização operacional exigida antes de executá-los.
- [ ] Fazer backup/verificar recuperação; não restaurar banco de cliente para teste.
- [ ] Pausar respostas no ambiente controlado. Usar SALES_WORKER_ENABLED=false apenas se a instância não atende empresas alheias; não impor allowlist global a produção compartilhada.
- [ ] Preparar contatos autorizados em SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON na instância controlada.
- [ ] Rodar pnpm onboarding:check conversation com worker pausado. Esse comando prova configuração, não elegibilidade nem entrega real.
- [ ] Publicar migrations/candidato conforme runbook atual da OCI, preservando acesso de recuperação independente do Gate.
- [ ] Executar o fluxo oficial de conexão do número confirmado; passos no celular e autorizações de conta pertencem ao proprietário.
- [ ] Guardar credenciais só no ambiente protegido e conferir tenant/número; não mover integração entre tenants com histórico sem plano de integridade.
- [ ] Habilitar coexistence_enabled somente para a integração escolhida depois de confirmar a vinculação oficial.
- [ ] Conferir assinatura/autenticação, inscrições de eventos e histórico das novas mensagens com a IA ainda pausada.
- [ ] Validar que o Business App continua operável no dispositivo homologado.

**Aceite:** nenhuma resposta autônoma foi liberada por apenas terminar o onboarding; o ambiente está pronto para a janela restrita seguinte.

## 10. Tarefa 7 — smoke real Pulso e recuperação

**Files:** criar docs/audits/2026-10-15-pulso-coexistence-smoke.md na data real da execução; atualizar o estado atual após evidência. Se a execução ocorrer em outro dia, usar a data efetiva.

**Interfaces:**
- Consome: número ligado, versão candidata e contatos explicitamente autorizados.
- Produz: relatório de cada cenário, dispositivos usados, versão/modelo e decisão de permanecer em teste ou encerrar a janela.

- [ ] Autorizar e abrir janela curta de IA somente para os contatos definidos.
- [ ] Cliente autorizado envia mensagem nova e recebe resposta da Pulse; conferir entrega real.
- [ ] Dono assume no painel antes de responder no app: IA fica silenciosa.
- [ ] Em outra conversa de teste, dono responde direto pelo app: eco aparece e pausa subsequentes; registrar qualquer corrida ocorrida.
- [ ] Cliente manda outra mensagem durante HUMAN_ACTIVE: persistir sem resposta automática.
- [ ] Devolver pelo painel e mandar nova entrada: IA volta com contexto, sem repetir o que já foi resolvido.
- [ ] Testar imagem de entrada e mensagem manual de mídia. Na primeira entrega, eco de mídia pode ser representado por tipo/caption sem preview; não chamá-lo de conteúdo integral sincronizado.
- [ ] Testar consumidor pedindo humano e os limites de orçamento/desconto sem efetuar pagamento ou pedido real.
- [ ] Testar duplicação e atraso com fixtures assinadas no ambiente controlado; não alterar eventos de terceiros.
- [ ] Interromper e retomar somente o componente controlado na janela autorizada, comprovando que backlog humano não provoca envio automático indevido.
- [ ] Testar cada dispositivo efetivamente usado; dispositivo sem eventos suportados não pode ser anunciado como sincronizado.
- [ ] Registrar custos observados, IDs técnicos e resultados com dados pessoais minimizados.
- [ ] Encerrar ou manter o teste conforme decisão registrada; atualizar CURRENT-STATE com o que foi comprovado, não com expectativa.

**Critério de aprovação:** todos os cenários críticos passam; app continua disponível; evento humano aparece no tenant correto; IA não retoma sozinha; não há duplicidade, autoridade financeira concedida por eco ou contato fora da janela autorizada.

**Critério de interrupção:** exposição entre tenants, envio indevido, loop, perda de controle humano, vinculação de número divergente ou falta de mecanismo de recuperação.

### Recuperação

- [ ] Primeiro pausar a IA no escopo afetado, sem interromper outras empresas.
- [ ] Preservar dados e resultados incertos; não apagar filas para “limpar o teste”.
- [ ] Se necessário reverter aplicação, manter respostas pausadas até conferir a compatibilidade das migrations aditivas.
- [ ] Não desligar coexistence_enabled com conversas humanas ativas como atalho: isso poderia reabilitar o retorno legado.
- [ ] Não desconectar o Business App ou desregistrar o número como rollback padrão; seguir o procedimento suportado da rota aprovada.
- [ ] Reconciliar eventos/controle antes de reabrir a IA.

## 11. Limites da primeira entrega

Sem importação histórica, onboarding público, mudança geral do painel, integração de estoque/agenda, billing ou mudança do Motor. O painel atual serve para assumir e devolver; novas telas entram no roteiro geral depois da homologação.

Coexistence não comprova pausa sem corrida em toda situação. Quando a intervenção foi feita somente pelo aplicativo, a pausa depende da chegada do evento. A interface deve orientar assumir antes de responder quando for necessário controlar esse intervalo.

O plano não garante elegibilidade ou prazo de revisão Meta. Essas respostas pertencem à Tarefa 0 e precisam de evidência atual.

## 12. Referências e revisão do plano

- [Roteiro completo](../../plans/2026-10-15-pulso-remanejamento-roadmap.md).
- [Regras do repositório](../../../AGENTS.md), [estado atual](../../CURRENT-STATE.md), [contrato do painel](../../product/ADMIN-PANEL.md).
- [Webhook atual](../../../apps/api/src/whatsapp/webhook.ts), [rotas](../../../apps/api/src/app.ts), [controle de conversa](../../../packages/database/src/index.ts), [entrega em partes](../../../apps/api/src/sales/delivery.ts).
- [Onboarding de Coexistence](https://docs.360dialog.com/docs/hub/embedded-signup/coexistence-onboarding).
- [Eventos do Business App](https://docs.360dialog.com/partner/onboarding/whatsapp-coexistence/coexistence-webhooks).
- [Limitações e elegibilidade documentadas por fornecedor](https://respond.io/help/whatsapp/whatsapp-coexistence).

Consulta externa: 15/10/2026. Documentação técnica Meta apresentou HTTP 429 nas pesquisas anteriores; elegibilidade da Pulso não foi consultada no painel do provedor nesta tarefa.

A auto-revisão conferiu cobertura, interfaces, dependências e testes dos cinco pontos de Review Focus. As etapas estão desmarcadas porque este turno entrega planejamento, não código implementado ou resultado de teste real.
