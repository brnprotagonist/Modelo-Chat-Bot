# Caça a bugs do painel da empresa — 19/11/2026

Escopo: issue #392, item "Caça a bugs". Somente o painel da empresa e as telas de acesso da
jornada. Release e deploy fora deste relatório.

## Ambiente e método

- PostgreSQL 18 local, banco novo preparado por `apps/api/tests/prepare-e2e-db.ts`.
- Pilha igual à do Playwright: fake Neon Auth em `4010`, API `dev:e2e` em `3001` e `vite preview`
  em `5173`, com `CRM_ENABLED`, `ASSISTANT_*` ligados e `BILLING_ENABLED=false`.
- Navegador automatizado (Playwright/Chromium) em 390 e 1440 px, com captura de console,
  `pageerror`, respostas 4xx/5xx e requisições abortadas.
- Usuário semeado `daniel-e2e@example.test` (Robinson & Robinson) e uma empresa nova criada pelo
  cadastro público em cada caminhada manual.
- Estados forçados com `page.route`: 500 na API de dados, atraso de 3,5 s para carregamento e
  ausência de dados (empresa nova).

## Checklist de cobertura

| Superfície | 1440 | 390 | Dados / vazio | Carregando | Erro + Tentar de novo | Resultado |
| --- | --- | --- | --- | --- | --- | --- |
| Hoje | sim | sim | sim | sim | sim | passa; abas de Atendimento na Hoje (#7) |
| Conversas | sim | sim | sim | observado | sim | passa após #1; aviso de IA corrigido (#6) |
| CRM | sim | sim | sim | sim | sim | passa após #3 |
| Meu Assistente (entrevista, teste, publicar) | sim | sim | sim | sim | sim | passa |
| Perfil: Dados | sim | sim | sim | sim | sim | passa |
| Perfil: WhatsApp | sim | sim | sim | sim | sim | passa; estado único com o rodapé (#9) |
| Perfil: Produtos e serviços | sim | sim | sim | sim | sim | passa após #2 e #4 |
| Perfil: Meu Assistente | sim | sim | sim | sim | sim | passa; versão e fontes em português (#12) |
| Perfil: Pagamento | sim | sim | sim | sim | sim | passa |
| Perfil: Equipe | sim | sim | sim | sim | sim | passa após #5 |
| Perfil: Privacidade | sim | sim | sim | sim | sim | passa |
| Perfil: Assinatura | sim | sim | sim | sim | sim | passa após #8 |
| Minha conta | sim | sim | — | carregou em ~4 s | — | passa |
| Menu: Primeiros passos / Rever o tour / Sair | sim | sim | — | — | — | passa |
| Jornada da empresa nova | sim | sim | — | — | — | passa de ponta a ponta |

Também foi verificado: navegação só por teclado, atalhos `[` e `]`, alvos de toque, links
internos (`#hoje`, `#conversas`, `#crm`, `#assistente`, `#perfil`), foco depois de diálogos,
texto em inglês, códigos internos crus e tela em branco.

## Jornada da empresa nova (passou)

Cadastro com nome, e-mail e senha → Código de verificação de 6 dígitos → criação da empresa →
painel com Primeiros passos em "0 de 6" → "Explicar o negócio" abre o Meu Assistente →
rascunho salvo em "Mais ajustes" → 3 perguntas no teste de IA (200 em cada) → publicar com
confirmação nativa → versão 1 publicada → conectar o WhatsApp simulado (rota de onboarding
substituída como no e2e) → Reconectar e "Conectado ✓" → Ligar a IA → primeira conversa
simulada no banco → comemoração "Primeira conversa real!" → lista some → "Primeiros passos"
reabre com 6 de 6. Nenhuma tela em branco, nenhum texto em inglês e nenhum código interno
exposto nessa jornada.

## Achados

### Corrigidos

**#1 — Conversas espremia a conversa em 950–1150 px.** Severidade: alto.
Passos: abrir `#conversas` em 950, 1024 ou 1100 px com o menu lateral aberto.
Esperado: três painéis legíveis, ou a visão de uma coluna usada no celular.
Encontrado: a lista e o contexto mantinham 312 px e 304 px e a conversa ficava com 70–208 px;
em 950 px o texto virava uma coluna vertical de uma letra. Corrigido em `7d2f6e0` mudando o
corte de 900 para 1200 px em `conversations.tsx` e `conversations.css`. Teste:
`e2e/cacada-bugs-painel.spec.ts` → "Conversas vira visão de uma coluna antes de espremer a
conversa".

**#2 — Produtos e serviços ficava em branco quando o catálogo falhava.** Severidade: alto.
Passos: forçar 500 em `GET /api/settings/assistant/catalog` e abrir `#perfil/produtos`.
Esperado: erro com "Tentar de novo". Encontrado: só a faixa de abas, sem esqueleto, erro nem
ação; a falha era engolida pelo componente do catálogo. Corrigido em `7d2f6e0` com esqueleto,
erro e retry em `assistant-catalog.tsx`. Teste: "falha do catálogo mostra erro com Tentar de
novo".

**#3 — CRM ficava em esqueleto eterno quando `/api/crm` falhava.** Severidade: alto.
Passos: forçar 500 em `GET /api/crm` e abrir `#crm`.
Esperado: erro de página inteira com "Tentar de novo". Encontrado: faixa genérica "Não foi
possível concluir agora" e quatro colunas vazias de esqueleto, sem ação; a tentativa seguinte
não recarregava os metadados. Corrigido em `7d2f6e0` com estado de falha e retry em `crm.tsx`.
Teste: "falha ao carregar o CRM mostra erro com Tentar de novo".

**#4 — "Versão ativa" encostava no rótulo do primeiro campo.** Severidade: médio.
Passos: abrir `#perfil/produtos` em 390 e 1440 px. Esperado: status em uma linha e o campo
abaixo. Encontrado: `small` inline e o `label` na mesma linha; "Versão ativa: nenhuma" era
coberto por "Conte a novidade em suas palavras". Corrigido em `7d2f6e0` com `display: block` no
status em `company-profile.css`. Teste: "o status do catálogo não encosta no primeiro campo".

**#5 — "1 integrantes".** Severidade: baixo.
Passos: abrir `#perfil/equipe` com um único integrante. Esperado: "1 integrante". Encontrado:
"1 integrantes". Corrigido em `7d2f6e0` em `settings.tsx`. Teste: "a Equipe usa singular quando
há um único integrante".

**#6 — Aviso de pendência humana aparecia na conversa com a IA no controle.** Severidade: baixo.
Passos: abrir uma conversa em `AI_ACTIVE`. Esperado: só "IA atendendo". Encontrado: o contexto
mostrava "A IA fica silenciosa enquanto a pendência está aberta..." mesmo sem pendência.
Corrigido em `7d2f6e0` em `conversations.tsx`. Teste: "a conversa com IA no controle não mostra
o aviso de pendência humana".

**#8 — Assinatura oferecia contratação com a cobrança desligada.** Severidade: médio.
Passos: `BILLING_ENABLED=false`, abrir `#perfil/assinatura` como empresa existente.
Esperado: estado de cobrança indisponível, sem formulário e sem chamada a `/api/billing/*`.
Encontrado: formulário completo, "Gerar Pix" e um 404 em toda visita ao painel. Corrigido: a
resposta de `/api/settings` informa `billingEnabled` a qualquer integrante, e o painel só abre
a rota de assinatura quando a cobrança existe. Sem cobrança, a aba explica que a assinatura
ainda não está disponível e o erro de carregamento tem "Tentar de novo"; o cadastro público
continua vendo o teste grátis. Testes: `e2e/company-profile.spec.ts` → "with billing off the
Assinatura tab explains it and no panel page calls billing"; `apps/api/tests/team-settings.test.ts`
→ "tells every member whether billing is enabled on this environment".

**#9 — WhatsApp "Conectado" e "Nenhum número conectado" ao mesmo tempo.**
Severidade: médio. Passos: abrir `#perfil/whatsapp` na empresa semeada. Esperado: um único estado,
igual ao rodapé do menu. Encontrado: a aba lia o status técnico e o rodapé lia a integração.
Corrigido: a aba deriva do mesmo `whatsapp` de `/api/settings` que o rodapé e mostra um estado só:
não configurado, aguardando verificação da Meta, conectado ou desconectado. Sem número da Meta,
o estado é "aguardando verificação" e o número aparece como "Ainda não informado pela Meta", nunca
como "Nenhum número conectado" junto de "Conectado". Teste: "the WhatsApp tab shows the same
single state as the side menu footer"; unidade: "estado da conexão do WhatsApp".

**#12 — Códigos internos no Perfil → Meu Assistente.** Severidade: baixo.
Passos: abrir `#perfil/assistente` na empresa semeada. Encontrado: "v0.4-e2e-ticket58" e as fontes
cruas "catalogo-aprovado" e "validacao-proprietario". Corrigido: a versão aparece como "Versão
publicada em data e hora", com o identificador só no `title`, e as fontes viram rótulos em
português ("Catálogo aprovado", "Validado pelo dono"), com fallback legível para código
desconhecido. Teste: "Meu Assistente tab shows the published version, the date and an open
button"; unidade: "rótulos das fontes do Playbook".

### Abertos (precisam de decisão do Brian)

**#7 — "Pendências" abre a página Hoje.** Severidade: médio.
Passos: clicar na aba "Pendências" acima de Conversas, ou abrir "Hoje" pelo menu.
Esperado (ADMIN-PANEL.md): Pendências é a aba de trabalho humano do Atendimento, com a lista de
pendências; Hoje é uma página própria. Encontrado: a aba "Pendências" leva ao mesmo painel
`Hoje`, com a aba "Pendências" marcada como ativa durante a página Hoje. É uma decisão de
produto/rota: a lista de pendências acionáveis já existe dentro de Hoje. Não corrigido.

**#8 — Assinatura oferece contratação com a cobrança desligada.** Severidade: médio.
Passos: `BILLING_ENABLED=false`, abrir `#perfil/assinatura` como empresa existente, preencher os
dados e clicar "Gerar Pix". Esperado: estado de cobrança indisponível, sem formulário que não
pode concluir. Encontrado: "Nenhuma assinatura ativa", formulário completo e "Gerar Pix"; a API
não monta `/api/billing/*` e responde 404, e o erro de carregamento não tem "Tentar de novo".
Também gera um 404 no console em toda visita ao painel. Decisão de produto/ambiente.

**#9 — WhatsApp "Conectado" e "Nenhum número conectado" ao mesmo tempo.**
Severidade: médio. Passos: abrir `#perfil/whatsapp` na empresa semeada.
Esperado: um único estado coerente. Encontrado: a aba mostra "Conectado" e "Nenhum número
conectado", enquanto o rodapé do menu diz "WhatsApp aguardando verificação". É necessário
decidir se o estado da aba é o da integração técnica ou o da verificação da Meta.

**#10 — A folha "Mais" do celular não prende nem devolve o foco.** Severidade: baixo.
Passos: em 390 px, focar "Mais", abrir e pressionar `Esc`. Esperado: foco entra na folha e volta
ao botão. Encontrado: o foco continua no botão "Mais" ao abrir e cai no `body` ao fechar. Fica
em `shell/shell.tsx`, fora dos arquivos desta tarefa.

**#11 — Publicar perde o foco depois da confirmação nativa.** Severidade: baixo.
Passos: publicar o perfil e aceitar o `confirm`. Esperado: foco no status de publicação ou no
botão que abriu o diálogo. Encontrado: foco vai para o `body`. O `confirm` nativo é conhecido e
aprovado; a perda de foco é o efeito colateral. Precisa de decisão junto do fluxo de publicação.

## Regras de produto conferidas

- Conversas não tem caixa de envio, nem "assumir", nem "devolver"; só o aviso para responder
  pelo WhatsApp Business. Passou.
- O CRM só oferece "Confirmar pagamento" nos cards de comprovante; nenhum caminho de UI move o
  contato para Comprou fora do botão. Passou.
- O catálogo e o rascunho só publicam após confirmação explícita; preço exibido vem do catálogo
  publicado. Passou na jornada e nos estados vazios.
- A empresa nova só chega a "IA ligada" depois de conectar o WhatsApp e ligar explicitamente;
  conectar não liga a IA. Passou.

## Prova

- `pnpm lint`, `pnpm typecheck`, `pnpm test` (115 arquivos, 845 testes), `pnpm format:check`:
  passaram.
- `CI=1 pnpm exec playwright test e2e/cacada-bugs-painel.spec.ts` contra banco novo:
  6 testes passaram.
- `CI=1 pnpm exec playwright test e2e/company-profile.spec.ts e2e/subscription.spec.ts
  e2e/panel.spec.ts` e `CI=1 E2E_BILLING_ENABLED=1 pnpm exec playwright test e2e/subscription.spec.ts
  e2e/subscription-connection-journey.spec.ts` contra banco novo: #8, #9 e #12 cobertos.
- `TEST_DATABASE_URL=postgres://postgres@localhost:5432/pulso_caca_test pnpm test`.
