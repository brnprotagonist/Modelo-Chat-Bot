# CRM — layout C aprovado e integrado

O proprietário escolheu a opção C em 29/10/2026, antes da publicação. O CRM passa a usar resumo no topo, cartões compactos, abas Kanban/Contatos e configurações recolhidas. Mantém os temas e a navegação existentes da Pulso.

## Comportamento

- Contadores e busca/filtros usam o banco real e abrangem todas as páginas do quadro, com isolamento por empresa. “Com proposta enviada” conta oportunidades com ao menos uma versão SENT; não duplica versões nem revela o indicador a quem não pode consultar propostas.
- Cartões exibem nome, próximo passo, etiquetas cadastradas, temperatura, responsável e estado real da conversa/resultado. Etapa e responsável continuam editáveis em “Gerenciar cartão”, com revisão concorrente e autorização no backend.
- Contatos e configurações ficam fora da visão principal. Alternar abas preserva a ficha em edição. A lista de contatos só é consultada quando sua aba é aberta.
- A entrada sem funil continua sendo uma fila da empresa compartilhada entre quadros. O texto identifica isso explicitamente; a métrica interna `unstaged` não se confunde com o filtro de responsável ausente.
- Busca com debounce de 250 ms, sem chamadas de IA nem polling novo. O CRM não altera os modelos de vendas/configuradora ou o Conversation Lock.
- Animação curta respeita `prefers-reduced-motion`; quadro tem rolagem horizontal focável pelo teclado. Mobile foi conferido a 320 px, incluindo abertura dos filtros.

## Verificação local

- Teste inicialmente vermelho para a busca do quadro; verde após integração dos filtros no servidor.
- 15 testes focados aprovados: 11 API/banco e 4 política. Incluem paginação sem totais truncados, isolamento, propostas realmente enviadas, múltiplas versões e permissão de consulta.
- 2 E2E aprovados no Brave, sem retries: configuração/etiqueta/contato, preservação de edição entre abas, movimentação/atribuição, filtros, busca, temas claro/escuro e mobile.
- Lint, formatação e typecheck da API/painel aprovados. A rodada completa do CI do novo commit será conferida no PR #284; resultados anteriores não certificam este diff.
- Capturas de teste: [desktop claro](evidence/crm-layout-c/crm-c-desktop.png), [desktop escuro](evidence/crm-layout-c/crm-c-dark.png) e [mobile escuro](evidence/crm-layout-c/crm-c-mobile.png). Dados pertencem à fixture descartável, não à produção.

## Revisão independente

Revisão de métricas/rotas não encontrou P1 nem vazamento concreto entre tenants. Ajustados nomes de métricas para distinguir etapa ausente e responsável ausente; contador definido como oportunidades com proposta enviada, comprovado por teste de versões repetidas. A inclusão de contatos sem funil foi preservada como fila de entrada e ficou explícita na interface e no contrato do produto.

Sem nova migração. Não houve merge, deploy nem alteração de dados reais. Aplicação/reversão continuam em `CRM-ROLLOUT.md`; a escolha visual não autoriza produção.
