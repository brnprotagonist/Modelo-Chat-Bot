# Pulso / Chatbot — auditoria do projeto em 02/10/2026

## Parecer

O projeto já tem uma base funcional relevante: isolamento por tenant, permissões no backend, convites, atendimento humano, orçamento, pagamento, tratamento de mídia, retenção e testes automatizados. A prioridade é estabilizar esses fluxos e provar a operação do piloto. Os achados não justificam uma reescrita ou a criação de microserviços.

Os pontos mais importantes são a exclusão de dados durante envio humano, a edição de permissões com RLS realmente aplicado, a integridade das atualizações comerciais concorrentes e a confiabilidade da validação automatizada. Depois vêm recuperação de notificações, acabamento do painel, documentação operacional e medição do piloto.

Esta revisão produziu recomendações, sem corrigir o produto nem publicar mudanças.

## Escopo e limites

- Repositório: `brnprotagonist/Modelo-Chat-Bot`.
- Commit analisado: `2667a53d67664a8ee8cb403d90a0e83d71065fd8`, também confirmado como `origin/main` nesta revisão.
- Áreas: API, autenticação e autorização, migrations/RLS, atendimento comercial/Eve, orçamento/pagamento, mídia, notificações, privacidade, painel, landing, testes/evals, configuração, operação, documentação e pendências no GitHub.
- Ambiente de execução: Windows, Node 24.19.0, pnpm 11.19.0; o projeto declara pnpm 11.22.0. Essa diferença deve ser eliminada na próxima execução canônica.
- Banco: PostgreSQL 18 descartável, escutando apenas em localhost. As reproduções de permissões e privacidade usaram uma role `NOSUPERUSER NOBYPASSRLS`, com os privilégios de tabelas necessários para o aplicativo.
- Nenhuma conexão com o banco de produção, envio de WhatsApp, inferência paga ou alteração de infraestrutura foi realizada.
- Achados por inspeção indicam caminhos possíveis no código; não provam que um incidente aconteceu em produção. Checklists antigos não provam ausência atual de uma capacidade.
- Não foram inspecionadas todas as conversas privadas do projeto ChatGPT “ChatBot”; esta auditoria cobre o repositório escolhido e as informações de projeto disponíveis nele.

## Verificações executadas

| Verificação | Resultado e interpretação |
| --- | --- |
| Preflight de documentação/configuração | Passou. Valida estrutura e referências; não detecta contradições de significado. |
| ESLint | Passou. |
| TypeScript | Passou em todos os projetos participantes. |
| Build do painel | Passou com `VITE_API_BASE_URL` explicitamente configurada. |
| Landing | 20 testes passaram. |
| Testes sem banco | 113 passaram e 122 foram pulados. Esse resultado sozinho não valida os fluxos comerciais. |
| Testes com banco | 235 testes: **206 passaram, 27 falharam e 2 foram pulados**. |
| Navegador, suíte completa | **36 passaram e 1 falhou** no posicionamento inicial do histórico da conversa. |
| Navegador, repetição isolada do caso que falhou | Passou. Registrar instabilidade; causa ainda não determinada. |
| Evals no Windows | Bloqueados por `spawnSync pnpm ENOENT`; não equivale a reprovação da qualidade do modelo. |
| Dependências de produção | `pnpm audit`: 12 alertas altos, 14 moderados, 7 baixos, zero críticos no resultado consultado. Contagens podem incluir versões diferentes da mesma dependência. |
| Formatação | Verificação padrão acusou 122 arquivos, majoritariamente por LF/CRLF. Com `--end-of-line auto`, restaram `apps/web/src/app.tsx` e `e2e/panel.spec.ts`. |
| Reprodução de permissões com RLS | Alteração pelo próprio gerente e pelo OWNER retornou SQLSTATE `42501` ao desativar permissões existentes. |
| Reprodução de exclusão durante envio humano | Exclusão retornou `resolved`; depois, `recordHumanMessage` persistiu conteúdo novo com `content_expired_at = null`, mesmo com contato anonimizado. |

Os 27 testes falhos concentram-se em notificações acionáveis (4), qualificação (1), mídia (2), oportunidades/clientes/perdas (2), pagamento (5), orçamento (4) e worker comercial (9). Esses números não representam 27 defeitos independentes de produção. Há fixtures desatualizadas e falhas de tempo/execução a classificar. A reprodução isolada do caso de orçamento persistiu um fallback de handoff no lugar da decisão esperada; a causa específica da rejeição precisa ser explicitada pelo teste.

## Prioridade alta — tratar antes de ampliar o piloto

### 1. Impedir conteúdo novo após uma exclusão concluída

**Confirmado por reprodução local com RLS ativo.** A sequência foi: preparar mensagem humana (`SENDING`), resolver exclusão, registrar a conclusão da mensagem humana. A exclusão foi concluída e o texto voltou a ser persistido.

`stopPendingCommercialWork` protege envios do worker comercial e de propostas, mas não considera `human_message_attempts`. `recordHumanMessage` conclui a tentativa e insere o texto sem revalidar a exclusão do contato.

- Evidência: `packages/database/src/privacy.ts:284–355, 653–660`; `packages/database/src/index.ts:1782–1870, 1909–1934`.
- Reprodução: `prepared=ok`, `resolved=resolved`, `anonymized=true`, seguida de mensagem com texto e sem marca de expiração. Não houve envio externo; a confirmação de transporte foi simulada pela chamada ao método de persistência.
- Melhorar: coordenar exclusão com todos os envios em andamento, inclusive humanos e estados incertos; definir quando a exclusão pode ser concluída e como tratar a confirmação tardia de um transporte já iniciado.
- Aceite: nenhuma mensagem iniciada antes da exclusão pode reintroduzir conteúdo após a conclusão; teste de concorrência com role de aplicação e confirmação tardia.

### 2. Corrigir edição/revogação de permissões com RLS aplicado

**Confirmado por reprodução local.** Um membro tinha `GERENCIAR_EQUIPE`. Tanto ele quanto o OWNER tentaram substituir seu conjunto de permissões. Ambos falharam com `new row violates row-level security policy for table "membership_permissions"`, na instrução que altera `is_active` para `false`.

- Evidência: `packages/database/src/settings.ts:331–369`; policies em `packages/database/migrations/0011_team_settings.sql`.
- Impacto: a gestão de acessos não é confiável quando a conexão usa uma role comum com RLS. Não foi verificado qual role é usada atualmente em produção.
- Melhorar: ajustar as policies e a transação para permitir a desativação autorizada sem ampliar acesso entre tenants. Executar testes de equipe usando uma role sem `BYPASSRLS`, além dos testes que preparam dados como administrador.
- Aceite: OWNER concede e revoga; gerente altera outro membro autorizado; membro comum é recusado; OWNER permanece protegido; revogação passa a valer imediatamente.

**Limite de segurança separado:** o backend não proíbe explicitamente que um gerente altere as próprias permissões, embora a especificação fale em “demais integrantes”. No cenário reproduzido, o RLS bloqueou a operação antes disso; portanto, não foi confirmado um bypass explorável nessa configuração. Ao corrigir o RLS, incluir a proibição/decisão explícita sobre autoedição para não expor essa lacuna. Evidência: `docs/product/ACCESS-CONTROL.md:78–82`, `apps/api/src/app.ts:781–802`.

### 3. Atualizar dependências com alertas de segurança

**Confirmado pelo audit de dependências.** Há alertas altos envolvendo Fastify, fast-uri e Undici, inclusive versões transitivas trazidas pelo runtime de IA.

- Melhorar: atualizar a cadeia completa usando o lockfile, validar a aplicabilidade dos avisos e repetir os testes relevantes. A [issue #235](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/235) já acompanha parte desse trabalho.
- Referências primárias consultadas: [Fastify](https://github.com/advisories/GHSA-667r-xxjv-c9mm), [fast-uri](https://github.com/advisories/GHSA-qw65-cvwx-89v3), [Undici](https://github.com/advisories/GHSA-w293-vg96-wgc3).
- Limite: um alerta no pacote não prova que a aplicação expõe o caminho vulnerável. Não houve teste de exploração em produção.

### 4. Tornar atômica a aplicação de uma decisão comercial válida

**Risco confirmado por inspeção do encadeamento, sem reprodução concorrente nesta auditoria.** O worker verifica a geração ao salvar a decisão. Depois disso, atualiza oportunidade, cria pendências e pode abrir orçamento em transações separadas, sem repetir a condição de geração vigente nesses efeitos.

- Evidência: `apps/api/src/sales/worker.ts:263–332`; `packages/database/src/sales.ts:722–748, 837–981`.
- Cenário: chega outra mensagem depois de salvar a decisão e antes de aplicar seus efeitos. O envio antigo pode ser corretamente barrado depois, mas a oportunidade ou a pendência já pode ter sido alterada com contexto antigo.
- Melhorar: aplicar os efeitos sob a mesma condição de geração/claim vigente, respeitando também atendimento humano e exclusão. Uma checagem isolada antes de outra transação não fecha a janela.
- Aceite: intercalar nova mensagem, takeover e exclusão entre a decisão e cada efeito; nenhuma geração vencida deixa mudança comercial válida.

### 5. Recuperar uma base de testes confiável para liberar versões

**Confirmado pela execução.** Não há, nesta revisão, uma execução completa verde dos testes com banco. A [issue #177](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/177) já descreve fixtures afetadas pelas regras de estilo; não basta mudar expectativas até todos passarem.

- Melhorar: classificar os 27 failures entre fixture, bug, timeout e isolamento; alinhar fixtures com decisões realmente aceitas pelo contrato; manter casos explícitos de rejeição/fallback.
- Acrescentar cobertura dos cenários 1, 2 e 4, queda de processo e transporte incerto.
- Executar fluxos de autorização relevantes com RLS aplicado. A suíte principal com usuário administrador não substitui essa validação.
- Tratar o teste de rolagem como instável até identificar influência de ordem, renderização ou estado compartilhado; ele passou isoladamente.
- Aceite: um comando reproduzível verifica preflight, lint, tipos, testes com banco, evals determinísticos e navegador, sem pular silenciosamente o banco.

## Prioridade seguinte — confiabilidade operacional e experiência

### 6. Recuperar tentativas de notificação interrompidas

**Risco por inspeção.** O claim avança a sequência e o próximo horário, grava tentativas `SENDING` e só depois faz o envio externo. Uma queda nesse intervalo deixa tentativa órfã; não há lease/reconciliação equivalente nesse fluxo.

- Evidência: `packages/database/src/notifications.ts:130–228`; `apps/api/src/notifications/worker.ts:16–28`.
- Impacto: atraso/perda de uma tentativa e histórico inconsistente. Ciclos posteriores ainda podem enviar novas sequências; não é necessariamente perda permanente da pendência.
- Melhorar: prazo de claim, estado para resultado incerto e recuperação controlada, com cuidado para evitar mensagens duplicadas.

### 7. Fazer validação local funcionar no Windows

**Confirmado.** `scripts/run-evals.ts:127–129` chama `spawnSync('pnpm', ...)`, que falhou com `ENOENT` neste ambiente. Há também sintaxe POSIX de variável de ambiente em `evals:robinson:eve` no `package.json`.

- Melhorar: invocar o executor de forma compatível com Windows e Linux; fixar a versão declarada do pnpm; entregar o comando de CI local que a [issue #176](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/176) já solicita.
- Padronizar LF no Git e corrigir os dois desvios reais de formatação. Não confundir conversão de fim de linha com centenas de problemas no código.
- O problema do runner não mede a qualidade das respostas do modelo; evals pagos precisam de uma execução controlada separada.

### 8. Concluir ou retirar controles sem função no painel

**Confirmado por inspeção.** O botão de anexo, a busca global, o sino de notificações e o menu de conta aparecem sem comportamento implementado. Não foi encontrado um fluxo de logout da sessão no frontend.

- Evidência: `apps/web/src/app.tsx:684, 2740–2776`; o teste de login verifica o tamanho do botão de anexo, não o envio de um arquivo.
- Melhorar primeiro: saída da conta e navegação útil para pendências. Implementar busca onde o produto precisa dela. Se envio de anexos não fizer parte do piloto, retirar/desabilitar o controle com explicação clara.
- Traduzir termos internos mostrados ao cliente, como `WON`, `Quote Ready` e `Handoffs`, sem alterar os nomes técnicos do domínio.

### 9. Fechar concorrência residual nas atualizações do painel

**Risco por inspeção.** Conversa e métricas já protegem troca de conversa/período/sessão, mas permitem pedidos sobrepostos dentro do mesmo contexto. Uma resposta antiga pode chegar por último e substituir a mais nova. A tela de configurações também atualiza a cada três segundos sem ordenação das respostas.

- Evidência: `apps/web/src/app.tsx:2133–2165, 2183–2208`; `apps/web/src/settings.tsx:106–125`.
- Melhorar: impedir sobreposição ou descartar respostas por sequência, incluindo atualização após ações do usuário.
- A [issue #137](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/137) está parcialmente atendida: a proteção de contexto já existe. Não reabrir o problema inteiro como se nada tivesse sido feito.

### 10. Reconciliar documentação e configuração com o runtime escolhido

**Contradições verificadas.** `CURRENT-STATE.md` diz que OCI é o backend atual e, na seção “O que já não é verdade”, também classifica a permanência na OCI como falsa. Runbooks ainda direcionam passos ao Railway. `.env.example` sugere runtime `legacy` e outro modelo, enquanto o estado atual documenta Eve/DeepSeek.

- Evidência: `docs/CURRENT-STATE.md:46–58, 91–101`; `.env.example:32–37`; `docs/engineering/OPERATIONS-READINESS.md:39–44`; `apps/web/public/_worker.js:2` mantém fallback de origem Railway.
- Melhorar: uma tabela atual de ambiente, provedor, endpoint, modelo/runtime, responsável e última evidência; variáveis críticas explícitas no deploy; marcar os caminhos antigos como históricos ou rollback deliberado.
- Reconciliar go-live e onboarding com os smokes já registrados. Não apagar evidências antigas nem tratar uma checkbox antiga como prova automática de falta atual.

### 11. Completar procedimentos de deploy, reversão, recuperação e alertas

**Lacuna de evidência operacional atual, não comprovação de indisponibilidade.** Há healthchecks, logs, scripts de migration e teste de restore. Falta uma evidência unificada que permita reproduzir o ciclo operacional atual na OCI e confirmar quem recebe alertas.

- Criar/fechar um runbook curto: release → migrations → troca de versão → restart → readiness → smoke → reversão; explicar separadamente o risco de migrations ao voltar a aplicação.
- Atualizar o exercício de recuperação: o registro de Neon consultado trata 12 migrations em agosto; o estado atual registra 21. Um teste em Postgres local não comprova o restore do provedor atual.
- Confirmar alertas acionáveis para webhook parado, filas acumuladas, banco indisponível, falha de transporte e provedor de IA, com limiar, destinatário e teste datado.
- Evidência: `ops/README.md`; `docs/engineering/OPERATIONS-READINESS.md`; `docs/engineering/CONTROLLED-ENVIRONMENT.md:45–56`.

### 12. Fechar o aceite real do piloto

**Trabalho de validação e decisão de negócio.** O próprio estado atual distingue o ambiente de testes do número/tenant real Robinson & Robinson.

- Consolidar um checklist com responsável, data e evidência para convite do proprietário, login/recuperação, atendimento completo, orçamento, pagamento autorizado, retorno ao humano, mídia, notificações e exclusão.
- Confirmar regras comerciais e dados do Playbook com o proprietário: serviços, cobertura, informações faltantes, preços autorizados, prazos/garantias e condições de pagamento.
- Revisar a autorização de entrada do cliente real, URL de privacidade e treinamento operacional antes de abrir atendimento.
- Aproveitar [#80](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/80), [#143](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/143) e [#201](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/201); reconciliar o que já existe em PRs, em vez de duplicar planejamento.

## Evolução após estabilização

### 13. Medir qualidade e custo por resultado comercial

O contrato do piloto prevê dez indicadores, incluindo falhas críticas, lacunas de conhecimento, perguntas repetidas, handoffs inesperados e custo por venda. O painel/retorno de métricas atual cobre principalmente o funil comercial. Não foi encontrado um percurso completo desses indicadores de custo/qualidade até o scorecard; o callback de uso do adaptador direto também não é conectado em `server.ts`.

- Evidência: `docs/product/PILOT-METRICS.md:66–98`; `packages/database/src/metrics.ts`; `apps/api/src/sales/openai.ts:61–80`; `apps/api/src/server.ts:29–42`.
- Acrescentar: identificação de versão do Playbook/modelo por resultado, contagem de fallback/rejeição, tokens/custo, latência e amostra de qualidade, com minimização de conteúdo sensível.
- Definir um orçamento operacional e alarmes a partir de medição. Preservar a restrição já existente de uma inferência bem-sucedida por turno no Eve.
- Converter falhas reais em evals e comparar versões com volume/período explícitos; não prometer aumento de conversão sem baseline.

### 14. Reduzir carregamento desnecessário antes de escalar

O polling geral consulta várias coleções a cada três segundos mesmo quando suas telas não estão abertas. Conversas, métricas e configurações ainda acrescentam suas próprias consultas. A listagem de conversas não tem paginação externa nessa consulta.

- Evidência: `apps/web/src/app.tsx:2026–2121`; `packages/database/src/index.ts:559–635`.
- Melhorar conforme volume: carregar por tela ativa, paginar listas/histórico e medir latência/carga com dados representativos. Não é necessário introduzir WebSockets ou serviços novos sem necessidade medida.

### 15. Dividir arquivos por responsabilidade existente

O painel concentra cerca de 2,8 mil linhas não vazias em `app.tsx`; o banco central, cerca de 2 mil; estilos, cerca de 2,5 mil. Isso aumenta a superfície de regressão e dificulta revisar permissões e transições comerciais.

- Extrair módulos existentes de conversas, ações comerciais, métricas, sessão e configuração, preservando interfaces simples e comportamento.
- Consolidar validação de decisão entre worker e evals a partir da função `acceptSalesDecision` que já existe; a [issue #133](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/133) não deve ser interpretada como ausência total dessa função.
- Manter o monólito modular. Não adicionar camadas genéricas, event bus ou abstrações sem uso concreto.

## Ordem de execução recomendada

1. Corrigir exclusão/envio e edição de permissões sob RLS; incluir autoedição na regra explícita e nos testes.
2. Atualizar dependências, corrigir a aplicação de efeitos de gerações vencidas e recuperar testes/evals reproduzíveis.
3. Implementar recuperação das notificações, logout e acabamento das funções expostas no painel.
4. Unificar estado operacional, validar restore/alertas/reversão e fechar o aceite do piloto real.
5. Medir qualidade/custo, observar volume e só então paginar/refatorar onde houver benefício demonstrado.

## Evidências locais da execução

Artefatos temporários preservados em `C:\Users\bgznx\AppData\Local\Temp\pulso-audit-20261002-34a86515`:

- `vitest-db.json`: resultados detalhados da execução com banco.
- `e2e-ready.log`: execução completa do navegador.
- `e2e-scroll-repro.log`: repetição isolada do teste de rolagem.
- `security-privacy-repro.log`: resultados das reproduções com RLS.
- `security-privacy-repro.mts`: roteiro sintético usado na reprodução; o import aponta para a posição original no workspace e precisa ser ajustado se executado desta pasta temporária.

O PostgreSQL descartável foi desligado após as verificações. Os artefatos temporários não fazem parte do repositório. A alteração prévia em `AGENTS.md` foi preservada.
