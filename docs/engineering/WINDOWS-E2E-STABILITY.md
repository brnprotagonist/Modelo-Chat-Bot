# Estabilidade de interação e E2E Windows — issue #306

Candidata de desenvolvimento, ainda não publicada. Continuação da auditoria sobre o controle de IA #305.

## Causas e correções

O toque do Kanban recebia pointerdown/move/up e o botão estava habilitado. Depois da troca de largura desktop → 760px, o efeito de animação FLIP ainda usava posições anteriores. A mudança do destino ao passar sobre a coluna disparava a animação: o navegador identificava a coluna de destino no move e o próprio cartão da coluna de origem no up. A gravação não era solicitada.

O cache de posições agora é invalidado no resize; a animação depende de mudanças no board, sem executar por hover do destino. O teste original de mouse, teclado e toque passou sem ampliar timeout nem retirar asserções de persistência.

O carregamento de Pendências terminava quando a consulta de conversas acabava, mesmo com action-center pendente. Agora Hoje aguarda as duas consultas; Conversas continua liberando sua lista antes da consulta complementar. O carregamento inicial é reiniciado ao entrar na área.

A regressão mantém a resposta inicial real de pendências retida enquanto aguarda o detalhe de conversa. Antes da correção, aria-busy era false indevidamente; depois, permanece true até a resposta. O teste exige a contagem conhecida 1 antes de provocar 503 e conferir preservação. O teste de navegação móvel também aguarda a pendência real antes do clique.

A fixture de cartões demo limpa somente os registros da empresa de teste antes/depois de cada cenário CRM. Uma falha não deixa demonstrações que contaminem o cenário seguinte.

A primeira execução completa já corrigida passou 111 de 112. A falha restante era um callback route.fetch do cenário anterior ainda ativo ao encerrar o teste de scroll; o erro aparecia no próximo cenário. O finally agora aguarda os handlers terminarem com unrouteAll/behavior wait, sem ignorar erros.

## Provas

- Reprodução original do toque falhou também com 90 segundos; ampliar timeout não corrigia a causa.
- Diagnósticos registraram botão habilitado, aria-busy false e todos os eventos de toque, com alvo mudando de coluna entre move/up.
- Teste original de toque após o patch: 1/1 aprovado.
- Carregamento inicial controlado: RED confirmado antes do patch.
- Três regressões principais de CRM/pendências: 3/3 aprovadas.
- Sequência de scroll e histórico após limpeza do callback: 2/2 aprovada.
- Execução completa Windows final: **112/112 aprovados, zero retries, zero flaky, 10,4 minutos**.
- Build de frontend do E2E aprovado. Tipos web, lint, formato e preflight aprovados. Revisões independentes do diff sem bloqueadores. CI do HEAD é registrada no PR antes de ready.

Banco PostgreSQL descartável, autenticação e adapters fake. As falhas HTTP provocadas em testes são intencionais. Nenhum envio real, alteração de modelo, migração ou escrita em produção. Screenshots de outras frentes regenerados pela suíte foram descartados.
