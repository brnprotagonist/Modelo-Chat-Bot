# Implementação do consumo — issue #305

Candidata validada sobre o PR #304. Não publicada e não representa conclusão integral do controle financeiro C05.

## Primeira entrega: reserva e ledger

Migração 0035 cria política por empresa e ledger de consultas, ambos com RLS forçada. O proprietário pode configurar teto mensal de 0 a 1.000.000 consultas ou deixar sem teto explícito. A API e o painel reutilizam Configurações da empresa.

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

## Segunda entrega: medição por consulta

O wrapper persiste o início antes de chamar o adapter. Cota negada, reserva expirada, abort antes do início ou banco indisponível impedem a consulta. Depois do início, falha do provedor ou da gravação do resultado mantém a tentativa contabilizada; não há retry automático.

O caminho direto informa tokens por callback da própria consulta, sem acumulador entre empresas; o hook antigo de avaliações continua funcionando. A Eve agrega eventos por turno/etapa, deduplica replay, ignora bloqueio local de sessão que não iniciou outro modelo e não soma cache novamente ao total de entrada.

Medição incompleta de uma etapa torna o campo agregado desconhecido. Custo positivo é arredondado para cima em micros de dólar (US$ 0,000001); zero só é confirmado quando informado. São métricas da integração, não fatura nem teto monetário. O modelo do ledger identifica o modelo solicitado/configurado.

Provas: 13/13 wrapper/Eve após RED inicial; segunda regressão demonstrou ausência do callback direto e contagem indevida do bloqueio local. Depois da correção, 20/20 cenários focados e **424/424 na suíte completa** aprovados; tipos API e lint focado aprovados. O teste direto usa servidor HTTP local e comprova isolamento dos callbacks concorrentes, sem provedor real.

## Terceira entrega: aplicação nos fluxos existentes

A reserva foi ligada a decisão comercial, simulador, configuradora de texto/áudio, transcrição e interpretação de imagem/documento. Os modelos configurados e as cotas anteriores foram preservados.

No teto, o worker conclui a geração sem chamada, resposta automática ou retry contínuo e registra uma pendência de consumo na mesma transação. O controle AI_ACTIVE/HUMAN_ACTIVE continua pertencendo à ação autorizada do operador. O aviso de consumo permanece somente no painel; o scheduler exclui esse tipo/motivo do claim e do cálculo de próxima execução, preservando outras notificações.

O takeover autorizado já fecha as pendências da conversa. A próxima resposta bem-sucedida também resolve a pendência de consumo. Alterar o teto não dispara inferência nem reenvio automático.

As regressões observaram o comportamento anterior: três endpoints ainda respondiam 200 no teto zero; mídias e worker ainda chamavam o modelo. Depois da ligação, uma comparação de BIGINT retornado como string impedia a pendência, embora bloqueasse o provedor; a comparação foi alinhada ao mapper existente do job.

**Sete cenários focados aprovados**: bloqueio em todos os caminhos, mídia aceita sem inferência, transcrição usando a última vaga e impedindo decisão posterior, entrada determinística sem gasto, nenhuma notificação externa de consumo, demais notificações preservadas e takeover humano autorizado. Tipos API/banco e lint focado aprovados. A suíte completa passou com **431/431 testes** e as avaliações com **37/37**. O tracer de pausa também passou com role NOBYPASSRLS e gate de runtime ativo, sem permissão de escrita no histórico de migrações.

## Quarta entrega: controles no painel

Configurações da empresa agora apresenta o mês UTC, consultas, distribuição por origem, resultados e medições disponíveis. O proprietário pode salvar um limite inteiro ou escolher explicitamente sem limite mensal; 0 pausa novas consultas. A partir de 80% há aviso no painel.

A API usa a empresa autenticada e compara a empresa esperada pela tela, além da revisão. Uma troca de sessão entre abas não pode transformar uma edição antiga em alteração do teto de outra empresa. MEMBER e suporte autorizado leem sem alterar. Toda mudança de limite é auditada.

O card recebe a empresa do contexto exibido no painel e recusa qualquer GET de outra empresa, mesmo antes de /api/me perceber uma troca de login em outra aba. O PUT usa esse mesmo contexto. O card carrega ao abrir e por atualização explícita. 503 preserva os últimos dados com aviso; 401/403/404 e suspensão 423 limpam os dados privados. Uma gravação com resultado incerto ou revisão conflitante exige leitura antes de nova tentativa, sem repetição automática. A geração de sessão e o cancelamento impedem respostas antigas de preencher a empresa seguinte.

Na revisão independente, três regressões reproduziram consulta iniciada após o prazo e ausência de tokens transformada em zero. O timeout do simulador agora cancela a reserva pendente; o wrapper confere novamente o sinal imediatamente antes do adapter. Uma tentativa cujo início já foi persistido continua contabilizada, mesmo cancelada nessa janela. A configuradora preserva ausência até o ledger, aplicando defaults somente ao acumulador legado de estimativas.

**443/443 testes e 30/30 cenários integrados de navegador aprovados**, incluindo dez específicos de consumo. Avaliações 37/37, readiness com 35 migrações, tipos, lint e preflight aprovados. [Evidências e previews](evidence/ai-usage/validation.md).

CI ec807d7 aprovada em push e PR: 112 cenários de navegador Linux e restauração de 41 tabelas. A revisão independente final não identificou bloqueadores.

A migração 0035 precisa ser aplicada antes de ativar esta versão. O valor padrão sem teto mantém a operação existente; os registros não recuperam gastos históricos e não contêm mensagens, mídia ou identidade de clientes. A implantação continua separada da candidata.

O SDK Eve 0.64.0 usa eventos step.completed com usage.costUsd extraído dos metadados gateway.cost. Nenhuma estimativa local é apresentada como custo faturado. Passos repetidos são deduplicados e ausência de medição continua explícita.

Não representa conclusão integral de C05 financeiro. Um teto monetário estrito depende de capacidade e contrato do provedor.

A coexistência WhatsApp Business permanece por último.
