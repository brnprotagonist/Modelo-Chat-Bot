# Auditoria visual do painel — 27/11/2026

Auditoria de consistência visual do painel (`apps/web`). Nenhum código de produto foi
alterado. Este documento lista as telas cobertas, as evidências e cada desvio do padrão do
próprio painel.

## Escopo

- Telas: login, Hoje, Atendimento (Conversas e Pendências), CRM, Meu Assistente e as nove
  abas do Perfil da empresa.
- Estados: dados reais do seed e2e, vazio e erro de carregamento.
- Viewports: 1440x1000 e 390x844.
- Banco: PostgreSQL 18 local, banco `pulso_r1_audit`, criado para a auditoria e descartado
  depois.
- Nuvem: nenhuma chamada externa. O Google Agenda conectado veio de fixture do próprio e2e.

## Método

1. O seed oficial do e2e (`apps/api/tests/prepare-e2e-db.ts`) criou o tenant Robinson &
   Robinson com conversas, pendências e comprovantes.
2. Um spec temporário do Playwright entrou como `daniel-e2e@example.test`, percorreu cada
   tela e tirou capturas de página inteira. O spec não foi commitado.
3. A janela de 15 min do Handoff foi renovada antes das capturas. Assim, o estado
   `HUMAN_ACTIVE` aparece como o dono vê logo depois de atender.
4. Cada captura foi revisada. O código de `apps/web/src` foi lido para localizar a causa.
5. Medições de layout confirmaram os desvios: distância de 0 px entre dica e rótulo, selo de
   temperatura 10 px além da linha, popup do CRM dentro do viewport.

## Cobertura

As 40 imagens estão em `docs/engineering/evidence/auditoria-20261127/`.

| Tela                                | 1440 | 390 | Evidência (1440 / 390)                                  |
| ----------------------------------- | ---- | --- | ------------------------------------------------------- |
| Login                               | sim  | sim | `login-1440.png` / `login-390.png`                      |
| Hoje                                | sim  | sim | `hoje-1440.png` / `hoje-390.png`                        |
| Conversas — lista                   | sim  | sim | `conversas-lista-1440.png` / `conversas-lista-390.png`  |
| Conversas — detalhes, IA            | sim  | sim | `conversa-detalhe-ia-1440.png`                          |
| Conversas — detalhes, pessoa        | sim  | sim | `conversa-detalhe-humano-1440.png` / `…-390.png`        |
| Pendências                          | sim  | sim | `pendencias-1440.png` / `pendencias-390.png`            |
| CRM — quadro                        | sim  | sim | `crm-board-1440.png` / `crm-board-390.png`              |
| CRM — card aberto                   | sim  | sim | `crm-card-1440.png` / `crm-card-390.png`                |
| Meu Assistente — chat               | sim  | sim | `assistente-chat-1440.png` / `assistente-chat-390.png`  |
| Meu Assistente — simulador          | sim  | sim | `assistente-chat-1440.png` / `assistente-simulador-390.png` |
| Meu Assistente — versão publicada   | sim  | sim | `perfil-assistente-publicado-1440.png` / `…-390.png`    |
| Perfil — Dados                      | sim  | sim | `perfil-dados-1440.png` / `perfil-dados-390.png`        |
| Perfil — WhatsApp                   | sim  | sim | `perfil-whatsapp-1440.png` / `perfil-whatsapp-390.png`  |
| Perfil — Integrações, desconectado  | sim  | sim | `perfil-integracoes-1440.png` / `perfil-integracoes-390.png` |
| Perfil — Integrações, conectado     | sim  | sim | `perfil-integracoes-conectado-1440.png` / `…-390.png`   |
| Perfil — Produtos e serviços        | sim  | sim | `perfil-produtos-1440.png` / `perfil-produtos-390.png`  |
| Perfil — Pagamento                  | sim  | sim | `perfil-pagamento-1440.png` / `perfil-pagamento-390.png` |
| Perfil — Equipe                     | sim  | sim | `perfil-equipe-1440.png` / `perfil-equipe-390.png`      |
| Perfil — Privacidade                | sim  | sim | `perfil-privacidade-1440.png` / `perfil-privacidade-390.png` |
| Perfil — Assinatura                 | sim  | sim | `perfil-assinatura-1440.png` / `perfil-assinatura-390.png` |
| Erro — Conversas                    | sim  | não | `erro-conversas-1440.png`                               |
| Erro — Pendências                   | sim  | não | `erro-pendencias-1440.png`                              |

Estados de erro do CRM, do catálogo e do celular foram capturados e revisados. As imagens
saíram do pacote por causa do limite de 40 PNGs. O comportamento é o mesmo do estado de erro
de Conversas e Pendências. O estado vazio aparece em Produtos e serviços, Pagamento,
Assinatura e no simulador.

O simulador no desktop fica no mesmo quadro do chat. Por isso uma imagem cobre as duas
áreas naquele viewport.

## Resumo

| Severidade | Quantidade |
| ---------- | ---------- |
| Alta       | 2          |
| Média      | 13         |
| Baixa      | 8          |

## Achados

### A-01 — Nome de enum do backend aparece para o dono

- **Severidade:** alta
- **Tela e viewport:** Atendimento > Conversas > detalhes. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/conversa-detalhe-ia-1440.png`,
  `evidence/auditoria-20261127/conversa-detalhe-humano-1440.png`,
  `evidence/auditoria-20261127/conversa-detalhe-humano-390.png`.
- **Causa:** `apps/web/src/conversations.tsx:715-720` monta o texto com
  `AI_ACTIVE` e `HUMAN_ACTIVE`, que são nomes internos do backend.
- **Solução:** Use só o rótulo da regra: "IA atendendo", "Pendência aberta" e "Você está
  atendendo". O enum continua disponível para teste e depuração, não para a tela.

### A-02 — Selo de temperatura cortado na lista de conversas

- **Severidade:** alta
- **Tela e viewport:** Atendimento > Conversas > lista. 390.
- **Evidência:** `evidence/auditoria-20261127/conversas-lista-390.png`.
- **Causa:** `apps/web/src/conversations.css:277-292`. A linha de selos recorta o excesso,
  mas o selo de temperatura não encolhe nem quebra. A medição mostrou o selo 10 px além da
  linha e 2 px além do card.
- **Solução:** Deixe a linha quebrar em duas linhas no celular ou esconda a temperatura
  quando faltar espaço. A Etapa e o estado da conversa têm prioridade.

### M-01 — Estado vazio mostra um ponto no lugar de um ícone

- **Severidade:** média
- **Tela e viewport:** Perfil > Pagamento e Perfil > Assinatura. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-pagamento-1440.png`,
  `evidence/auditoria-20261127/perfil-assinatura-1440.png`.
- **Causa:** `apps/web/src/ui/empty-state.tsx:13` define `symbol = '·'` como padrão. O ponto
  fica pequeno dentro de uma pílula grande e parece ícone quebrado.
- **Solução:** Troque o padrão por um ícone do catálogo do painel ou oculte a pílula quando
  não houver símbolo. Passe `symbol` explícito nos dois estados vazios citados.

### M-02 — Dica do Perfil encosta no rótulo do primeiro campo

- **Severidade:** média
- **Tela e viewport:** Perfil > Dados. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-dados-1440.png`,
  `evidence/auditoria-20261127/perfil-dados-390.png`.
- **Causa:** `apps/web/src/company-profile.css:50-55` zera a margem inferior da dica e o
  `fieldset` seguinte não tem respiro. A medição deu intervalo de 0 px entre a última linha
  da dica e o rótulo "Nome da empresa".
- **Solução:** Dê `margin-bottom: var(--ui-space-3)` a `.profile-hint` ou coloque um `gap`
  entre a dica e o `fieldset`. O mesmo vale para qualquer dica antes de um formulário.

### M-03 — Integrante da equipe aparece como convite pendente

- **Severidade:** média
- **Tela e viewport:** Perfil > Equipe. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-equipe-1440.png`,
  `evidence/auditoria-20261127/perfil-equipe-390.png`.
- **Causa:** `apps/web/src/settings.tsx:908-968` fecha o bloco "Convites pendentes" e
  `apps/web/src/settings.tsx:970-1021` desenha a equipe logo depois, sem título próprio.
- **Solução:** Adicione um subtítulo "Equipe" antes de `.team-list`. Separe os dois blocos
  com o mesmo respiro de `.profile-subsection`.

### M-04 — Mesma ação com dois estilos de botão

- **Severidade:** média
- **Tela e viewport:** Hoje e Pendências comparados com o CRM. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/hoje-1440.png`,
  `evidence/auditoria-20261127/pendencias-1440.png`,
  `evidence/auditoria-20261127/crm-board-1440.png`.
- **Causa:** `apps/web/src/pendencies.tsx:176-185` usa `ui-button` com `data-variant="soft"`.
  `apps/web/src/crm-payment-card.tsx:180-188` usa `.crm-primary`, que é sólido.
- **Solução:** Use a variante primária do `Button` nas duas telas para "Confirmar pagamento".
  A ação é a mesma e tem o mesmo peso.

### M-05 — Três formatos de data e hora no mesmo produto

- **Severidade:** média
- **Tela e viewport:** CRM e Perfil > Meu Assistente. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/crm-board-1440.png`,
  `evidence/auditoria-20261127/perfil-assistente-publicado-1440.png`.
- **Causa:** `apps/web/src/crm-api.ts:84-92` mostra "27/11, 17:34";
  `apps/web/src/crm-payment-card.tsx:174-176` mostra "27/11/2026, 17:45:48" com segundos;
  `apps/web/src/settings.tsx:154-156` mostra "20/11/2026, 12:30:00". O mesmo quadro do CRM
  tem dois dos três formatos.
- **Solução:** Crie um formatador único de data e hora. Use data curta com hora e minuto nos
  cards e o formato completo só em detalhes. Remova os segundos da leitura do dono.

### M-06 — O mesmo erro aparece duas vezes em Conversas

- **Severidade:** média
- **Tela e viewport:** Atendimento > Conversas com falha de API. 1440.
- **Evidência:** `evidence/auditoria-20261127/erro-conversas-1440.png`.
- **Causa:** `apps/web/src/app.tsx:1194-1198` desenha `panelError` no topo da página e
  `apps/web/src/conversations.tsx:1097-1106` desenha o mesmo texto dentro da tela.
- **Solução:** Mostre o erro em um lugar só. Prefira o aviso no topo, com o botão "Tentar de
  novo". Remova o bloco interno ou o aviso global em Conversas.

### M-07 — Erro de Pendências usa outro padrão

- **Severidade:** média
- **Tela e viewport:** Atendimento > Pendências com falha de API. 1440.
- **Evidência:** `evidence/auditoria-20261127/erro-pendencias-1440.png`.
- **Causa:** `apps/web/src/pendencies.tsx:217-224` usa uma faixa com botão pequeno. Os
  demais erros da mesma família usam `ErrorState`
  (`apps/web/src/pendencies.tsx:234-241`).
- **Solução:** Use a faixa só quando houver dado antigo na tela. Nesse caso, use o mesmo
  `Button` e o mesmo texto dos outros avisos. Sem dado antigo, mantenha o `ErrorState`.

### M-08 — Horário com duas densidades diferentes

- **Severidade:** média
- **Tela e viewport:** Perfil > Dados comparado com Perfil > Integrações conectado. 1440 e
  390.
- **Evidência:** `evidence/auditoria-20261127/perfil-dados-1440.png`,
  `evidence/auditoria-20261127/perfil-integracoes-conectado-1440.png`.
- **Causa:** `apps/web/src/company-profile.css:502-509` dá 12 px de respiro e borda a cada dia
  da agenda. A lista de Dados usa linhas compactas, sem borda em cada dia.
- **Solução:** Unifique o componente de horário. Use a mesma altura de linha, o mesmo rótulo
  "Fechado" e o mesmo controle nos dois lugares.

### M-09 — Aviso fala de pendência quando a pessoa só está atendendo

- **Severidade:** média
- **Tela e viewport:** Atendimento > Conversas > detalhes em "Você está atendendo". 1440 e
  390.
- **Evidência:** `evidence/auditoria-20261127/conversa-detalhe-humano-1440.png`,
  `evidence/auditoria-20261127/conversa-detalhe-humano-390.png`.
- **Causa:** `apps/web/src/conversations.tsx:785-790` mostra "A IA fica silenciosa enquanto a
  pendência está aberta" para todo estado diferente de IA. A conversa está sem pendência
  aberta.
- **Solução:** Mostre esse texto só em `state.kind === 'pendencia'`. No estado humano sem
  pendência, repita que a IA volta 15 min depois da última mensagem.

### M-10 — Título "Assinatura" duplicado

- **Severidade:** média
- **Tela e viewport:** Perfil > Assinatura. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-assinatura-1440.png`,
  `evidence/auditoria-20261127/perfil-assinatura-390.png`.
- **Causa:** `apps/web/src/subscription-panel.tsx:363-364` escreve "Assinatura" no `eyebrow` e
  no `h2`.
- **Solução:** Deixe o `eyebrow` com o contexto, como "Plano mensal", e o `h2` com
  "Assinatura". Ou remova o `eyebrow`.

### M-11 — "Prazo para o Pix" duplicado

- **Severidade:** média
- **Tela e viewport:** Perfil > Integrações conectado. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-integracoes-conectado-1440.png`,
  `evidence/auditoria-20261127/perfil-integracoes-conectado-390.png`.
- **Causa:** `apps/web/src/integrations-agenda.tsx:383-386` repete o mesmo texto no subtítulo
  e no rótulo do campo.
- **Solução:** Use o subtítulo da seção e um rótulo curto no campo, como "Prazo". Deixe a
  explicação na dica.

### M-12 — Pagamento com dois botões primários largos e CTA repetido

- **Severidade:** média
- **Tela e viewport:** Perfil > Pagamento, sem chave Pix. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-pagamento-1440.png`,
  `evidence/auditoria-20261127/perfil-pagamento-390.png`.
- **Causa:** `apps/web/src/settings.tsx:704-796` tem "Adicionar chave" e "Salvar texto" na
  largura inteira do formulário. O mesmo bloco mostra o formulário e o estado vazio com
  "Cadastrar chave".
- **Solução:** Alinhe os botões ao conteúdo, como em "Salvar dados". Escolha um caminho de
  cadastro: o formulário ou o estado vazio com ação, não os dois.

### M-13 — Simulador repete a mesma explicação

- **Severidade:** média
- **Tela e viewport:** Meu Assistente > Testar. 390.
- **Evidência:** `evidence/auditoria-20261127/assistente-simulador-390.png`.
- **Causa:** `apps/web/src/assistant.tsx:1246` envia a frase "O teste usa o rascunho salvo…".
  `apps/web/src/assistant-simulator.tsx:206-223` mostra essa frase e repete a ideia na caixa
  de aviso.
- **Solução:** Mantenha a frase uma vez. Use a caixa de aviso só para o que bloqueia o envio,
  como "salvando" ou erro de salvamento.

### B-01 — "Próxima ação" e "Próximo passo" para o mesmo dado

- **Severidade:** baixa
- **Tela e viewport:** Conversas > detalhes e CRM > card aberto. 1440.
- **Evidência:** `evidence/auditoria-20261127/conversa-detalhe-humano-1440.png`,
  `evidence/auditoria-20261127/crm-card-1440.png`.
- **Causa:** `apps/web/src/conversations.tsx:770` usa "Próxima ação".
  `apps/web/src/crm-contact.tsx:267` usa "Próximo passo".
- **Solução:** Escolha um termo canônico e aplique nos dois lugares. O CONTEXT.md já usa
  "Next Best Action"; na interface, "Próxima ação" é o mais claro.

### B-02 — Tempo decorrido em formato compacto misturado

- **Severidade:** baixa
- **Tela e viewport:** Hoje e Pendências. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/hoje-1440.png`,
  `evidence/auditoria-20261127/pendencias-390.png`.
- **Causa:** `apps/web/src/duration.ts:8-18` produz "43 dias e 7h22", "12 min" e a tela ainda
  mostra "agora". O formato compacto "7h22" fica estranho ao lado de "43 dias".
- **Solução:** Use "43 dias" ou "43 dias e 7 horas" no texto do dono. Mantenha o formato
  compacto só em contadores.

### B-03 — Duas chamadas para adicionar o primeiro serviço

- **Severidade:** baixa
- **Tela e viewport:** Perfil > Produtos e serviços. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-produtos-1440.png`,
  `evidence/auditoria-20261127/perfil-produtos-390.png`.
- **Causa:** `apps/web/src/assistant-catalog.tsx:278-284` mostra "Adicionar serviço" no
  cabeçalho. O estado vazio repete "Adicionar o primeiro serviço".
- **Solução:** Mantenha a ação no cabeçalho e deixe o estado vazio só com o texto. Ou o
  contrário, nunca os dois.

### B-04 — Integrações desconectado sem o padrão de seção

- **Severidade:** baixa
- **Tela e viewport:** Perfil > Integrações, Google desconectado. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-integracoes-1440.png`,
  `evidence/auditoria-20261127/perfil-integracoes-390.png`.
- **Causa:** `apps/web/src/integrations-agenda.tsx` renderiza título, parágrafo e botão sem o
  `Section`/cartão que as outras abas usam.
- **Solução:** Coloque o bloco em um `Section` com título "Google Agenda" e uma linha de
  estado "Desconectado". Compare com a aba WhatsApp.

### B-05 — Grade de retenção com uma célula sozinha

- **Severidade:** baixa
- **Tela e viewport:** Perfil > Privacidade. 1440.
- **Evidência:** `evidence/auditoria-20261127/perfil-privacidade-1440.png`.
- **Causa:** `apps/web/src/company-profile.css:402-415` usa `auto-fit` com cinco itens. Quatro
  cabem na primeira linha e o quinto fica sozinho.
- **Solução:** Use uma grade de duas colunas em telas largas ou uma lista com pares. A quinta
  célula deixa de ficar órfã.

### B-06 — "Conectado" repetido e controle centralizado no celular

- **Severidade:** baixa
- **Tela e viewport:** Perfil > WhatsApp. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/perfil-whatsapp-1440.png`,
  `evidence/auditoria-20261127/perfil-whatsapp-390.png`.
- **Causa:** `apps/web/src/company-profile-tabs.tsx:296-315` mostra o estado no cabeçalho e no
  card "STATUS". O botão "Reconectar" vira uma linha centralizada no celular.
- **Solução:** Mostre o estado uma vez. Alinhe "Reconectar" à esquerda como os outros botões.

### B-07 — Dois estilos de link no login

- **Severidade:** baixa
- **Tela e viewport:** Login. 1440 e 390.
- **Evidência:** `evidence/auditoria-20261127/login-1440.png`,
  `evidence/auditoria-20261127/login-390.png`.
- **Causa:** `apps/web/src/app.tsx:1045-1054` usa `.access-link`, em negrito e sem sublinhado.
  `apps/web/src/access-form.tsx:487` usa `.access-legal a`, com 12 px e sublinhado.
  `apps/web/src/access-form.css:114-123`.
- **Solução:** Use o mesmo tratamento de link nos três itens. Se o link legal precisa de
  destaque menor, reduza só o tamanho, não o estilo inteiro.

### B-08 — Dica do CRM contradiz as abas de Etapa

- **Severidade:** baixa
- **Tela e viewport:** CRM > quadro. 390.
- **Evidência:** `evidence/auditoria-20261127/crm-board-390.png`.
- **Causa:** `apps/web/src/crm.tsx:830` mostra "Deslize para o lado para ver as outras
  Etapas." No celular, as Etapas são abas com setas, não rolagem lateral.
- **Solução:** Troque o texto por "Use as abas para ver as outras Etapas." ou remova a dica
  quando as abas estiverem visíveis.

## Padrões que o painel já segue

Estes padrões aparecem na maioria das telas e devem ser a referência das correções:

- `Page` com título, descrição curta e ações à direita. Hoje, Conversas, CRM e as abas do
  Perfil seguem.
- `Section` com título, metadado à direita e régua fina. Perfil > Dados, Equipe e Privacidade
  seguem.
- `Badge` com tons semânticos: sucesso para conectado, aviso para pendência, neutro para
  etapa.
- `ErrorState` em cartão, com título, descrição e "Tentar de novo". CRM e catálogo seguem.
- `EmptyState` com título que ensina e uma ação. Conversas vazias e catálogo seguem.
- Painel de detalhes da conversa com rótulos em caixa alta e blocos curtos.

## Limites da auditoria

- As capturas de 390 são de página inteira. A barra inferior fixa aparece no meio da imagem
  longa. Isso é artefato da captura, não sobreposição real. O `padding-bottom` de 84 px em
  `apps/web/src/shell/shell.css:419-421` reserva o espaço.
- O banco do e2e é descartável e tem dados de teste. Textos como "Métrica Cliente 3" e
  "Mensagem do baseline E2E" vêm do seed.
- A janela de 15 min do Handoff foi renovada antes das capturas. Sem isso, conversas
  `HUMAN_ACTIVE` voltam a "IA atendendo".
- O estado "Google Agenda conectado" veio de fixture de banco, igual ao e2e oficial.
- Não houve mudança de código de produto. O spec de captura foi removido antes do commit.
