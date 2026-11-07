# Implementação do consumo — issue #305

Candidata em desenvolvimento sobre o PR #304. Não publicada e não representa conclusão integral do controle financeiro C05.

## Primeira entrega: reserva e ledger

Migração 0035 cria política por empresa e ledger de consultas, ambos com RLS forçada. O proprietário pode configurar teto mensal de 0 a 1.000.000 consultas ou deixar sem teto explícito. A API e o painel serão ligados nas próximas entregas.

A reserva é persistida antes do início da consulta. RESERVED expira em 60 segundos; iniciar exige reserva válida. STARTED, SUCCEEDED e FAILED permanecem contabilizados, inclusive depois de reinício ou falha de resultado desconhecido. Apenas uma reserva comprovadamente não iniciada pode devolver capacidade.

Proprietário e worker usam o mesmo lock por UUID canônico da empresa. A política é conferida tanto na reserva quanto antes do início, preservando alterações concorrentes e pausa em zero. A geração já iniciada permanece contada após redução do teto.

O período é o mês UTC do início da transação de reserva. Uma consulta reservada antes da virada permanece nesse período, mesmo se o provedor responder no mês seguinte. Esse agrupamento operacional não substitui a fatura do provedor.

Tokens e custo ausentes permanecem null. Zero somente aparece como medição quando explicitamente informado. O relatório distingue reservas, resultados não confirmados, sucesso, falha e medições ausentes.

## Provas observadas

- RED inicial: 3 falhas por ausência da interface.
- GREEN inicial: 3 cenários aprovados em PostgreSQL com role NOBYPASSRLS.
- Redução de teto antes do início: regressão reproduziu uma consulta que ainda poderia iniciar depois da pausa; corrigida, 7/7 aprovados.
- UUID em letras maiúsculas/minúsculas: regressão conseguiu 2 reservas para 1 vaga; lock agora normaliza a identidade no PostgreSQL.
- Suíte completa após a correção: **410/410 testes aprovados**, incluindo os oito cenários do store.
- Tipos do banco e lint focado aprovados.

Os cenários incluem concorrência, tenants separados, MEMBER, revisão obsoleta, limites inválidos, estorno antes do início, reinício após início incerto, fim idempotente, mudança de período e consulta direta sob RLS.

## Próximas entregas deste mesmo escopo

Wrapper por consulta com medição real dos adapters; ligação no runtime, simulador, configuradora e mídia; pausa segura e pendência humana; configurações e indicadores do período; provas integradas, revisão e CI.

O SDK Eve 0.64.0 usa eventos step.completed com usage.costUsd extraído dos metadados gateway.cost. Nenhuma estimativa local será apresentada como custo faturado. Passos repetidos precisam de deduplicação e ausência de medição continua explícita.

A coexistência WhatsApp Business permanece por último.
