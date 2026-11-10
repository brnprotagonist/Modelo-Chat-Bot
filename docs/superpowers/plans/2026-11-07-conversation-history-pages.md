# Plano: histórico de conversa em páginas

Execução pelo responsável principal. Escopo autorizado: C04, mensagens anteriores às últimas100; critérios na issue #308 de mensagens antigas. Base inicial abe3daa, correção Windows #306 validada em 112/112 E2E.

Objetivo: operador percorre todo o histórico em páginas limitadas, com autorização, privacidade, seleção/sessão e posição de leitura preservadas. Contexto/modelo de IA, regras comerciais, envio, listas e importadores ficam fora desta fatia.

### Task 1: Consulta compartilhada e cursor estável

**Files:** criar packages/database/src/conversation-messages.ts e packages/database/tests/conversation-messages.test.ts; integrar packages/database/src/index.ts.

**Interface:** readConversationMessagePage(client,tenant,conversation,before?) retorna messages e nextCursor. getConversation mantém campos existentes e acrescenta messagePage. getConversationMessages aplica a mesma principal transacional, verifica conversa visível e lê uma página. Cursor versionado, vinculado a tenant/conversa, com timestamps UTC em seis casas e UUID; InvalidConversationCursorError para entrada inválida.

- [x] Escrever testes para 250+ mensagens, empates/precisão micro, limite100, vazio, cursor cruzado/malformado e RLS; observar falhas antes da implementação.
- [x] Reutilizar projeção/mapeamento da consulta atual com ordenação sent_at,received_at,id DESC e limite101 para determinar próxima página; devolver ordem cronológica.
- [x] Preservar status de entrega e mídia; conteúdo expirado não aparece. Arquivo bruto DELETED sem expiração não remove transcrição legítima.
- [x] Tipos/lint e provas focadas aprovados; registrar decisão sobre índice existente.

### Task 2: API de mensagens anteriores

**Files:** apps/api/src/app.ts e novo apps/api/tests/conversation-messages.test.ts.

**Interface:** GET /api/conversations/:conversationId/messages?before=cursor; corpo conversationId,messages,nextCursor. Ator resolvido no backend e consultas vinculadas ao tenant. Sem inferência, tamanho livre, offset ou tenant recebido como alvo.

- [x] Regressões401/403/404/423, UUID/cursor/query inválidos, MEMBER e suporte autorizado com runtime restrito.
- [x] Registrar rota e mapear cursor inválido400, conversa inacessível404; no-store.
- [x] Provar metadado inicial e travessia real de páginas, sem registros de consumo de IA.

### Task 3: Navegação, refresh e privacidade no painel

**Files:** apps/web/src/conversation-history.ts, apps/web/src/app.tsx, estilos pontuais e e2e/conversation-history.spec.ts.

**Interface:** hook recebe detalhe atual e ref do viewport, vincula estado a sessão/tenant/conversa. Somente página histórica atual+pilha de cursores; ações anteriores/mais recentes/recentes. Revalidação da página no refresh do detalhe, sem retry automático. Âncora de mensagem/offset preservada ao atualizar; navegação explícita escolhe início/fim.

- [x] E2E RED com histórico real maior100, navegação e retorno; frontend não oferece ação inexistente.
- [x] Implementar requests com abort/sequence/generation e descarte de resposta de outra conversa/sessão.
- [x] 503 conserva página com aviso;401/403/404/423 limpam dados privados. Expiração no refresh desmonta prévias.
- [x] Provar chegada de nova mensagem, scroll manual, troca rápida, mídia e 375px/teclado; registrar previews.

### Task 4: Integração, revisão e fechamento

**Files:** documentos desta candidata e CURRENT-STATE.

- [x] Integrar base Windows validada, sem alterações não relacionadas ou artefatos de outras frentes.
- [x] Tipos/lint/formato/preflight, suíte/evals, migração/readiness/restauração e E2E aprovados.
- [x] Revisão independente; corrigir somente achados comprovados e preservar provas.
Gate final: commit/push/PR com comportamento, evidências e limites claros; ready somente após CI do HEAD. Nenhum merge/deploy/migração de produção. O cumprimento desse gate fica no fechamento do PR e no registro de execução.
