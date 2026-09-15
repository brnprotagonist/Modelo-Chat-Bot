# WhatsApp missing reply — style guardrail incident — 15/09/2026

Status: corrigido e publicado no backend canônico da Pulso em 15/09/2026.

## Sintoma

Uma mensagem recebida pela Pulso às 10:11 BRT ficou sem resposta, embora a retomada automática imediatamente anterior tivesse sido entregue normalmente.

## Evidência de produção

O backend canônico `truthful-gentleness - @pulso/api` permaneceu `Online`, com `/health` e `/readiness` saudáveis durante o diagnóstico.

Os logs Railway do deployment `527a76fe-435e-4b97-a68a-3cbd16f8cf4b` mostram a sequência exata:

- 13:10:32Z: a retomada automática anterior teve status Meta `sent` e depois `delivered`;
- 13:11:13Z: o novo webhook entrou e o Sales Worker construiu o contexto da geração 25;
- 13:11:21Z: a primeira decisão do modelo foi rejeitada pelo guardrail de estilo com `long_total_reply`, acionando a única regeneração de estilo prevista;
- 13:11:28Z: a segunda decisão também foi rejeitada, agora somente por `long_bubble`;
- depois dessa rejeição, a geração foi descartada antes da etapa de envio para a Meta, portanto nenhuma nova bolha chegou ao cliente.

Isso descarta, para este incidente, as hipóteses de falta de crédito/autenticação do AI Gateway e falha de envio da Meta: as duas gerações de IA concluíram e o fluxo parou no guardrail local antes do sender.

## Causa raiz

O runtime já fazia uma regeneração quando a primeira resposta violava os limites de estilo. Porém, se a segunda resposta fosse semanticamente válida e estivesse dentro do limite total do turno, mas uma única bolha ultrapassasse 160 caracteres, `validateSalesDecision` ainda rejeitava a decisão inteira. O `processJob` tratava essa segunda rejeição como definitiva e marcava a geração como processada sem enviar resposta.

O resultado era um silêncio permanente para o cliente por uma violação puramente de formatação.

## Correção

A correção é deliberadamente estreita:

- quando a decisão tem no máximo duas partes;
- o texto total continua em até 240 caracteres;
- e a única necessidade estrutural é redistribuir uma parte com mais de 160 caracteres;

...o runtime preserva exatamente o texto produzido e o redistribui deterministicamente em até duas bolhas de no máximo 160 caracteres, preferindo um limite de frase e usando espaço como fallback.

Depois da redistribuição, a decisão inteira passa novamente pelos mesmos guardrails. Jargão interno, linguagem corporativa, repetição excessiva, preço não aprovado, confirmação de pagamento, handoff inválido e demais bloqueios continuam sendo rejeitados. Respostas acima de 240 caracteres e respostas com mais de duas partes continuam indo para o repair/rejeição normal; não há truncamento nem terceira chamada de IA.

## Regressão

O teste focado foi criado primeiro e reproduziu a falha atual com:

`AI reply failed conversation style guardrails: long_bubble`

Depois da correção, o mesmo teste passa e confirma:

- duas partes no máximo;
- cada parte com até 160 caracteres;
- preservação integral do texto original;
- demais guardrails continuam ativos.

Também foi adicionada cobertura DB-backed para o caminho real: primeira geração `long_total_reply`, segunda geração apenas `long_bubble`, seguida de envio das duas partes reequilibradas sem terceira chamada ao modelo.

## Publicação em produção

A correção funcional entrou pela PR `#116`, commit `14208fb82e1efa7e6b632f33fa02af6dc51d5dd8`, e foi mergeada em `main` no commit `61a4d84a532dfd2af1018ebd42afecf669135028`.

O Railway publicou automaticamente o merge no serviço canônico `truthful-gentleness - @pulso/api`. O deployment `357e8b93-5623-4b2f-9e9d-08000c2e2129` terminou com status `SUCCESS` e aponta para o commit `61a4d84a532dfd2af1018ebd42afecf669135028`. O deployment anterior foi removido depois da promoção.

No smoke pós-deploy:

- `GET /health` retornou `200` com `{"status":"ok"}`;
- `GET /readiness` retornou `200` com `{"status":"ready","database":"ok"}`;
- o serviço permaneceu `Online` no Railway.

Os checks pós-merge da `main`, workflow `Repository checks` run `34991652498`, também concluíram com sucesso, incluindo testes, Core/Client Evals, release check, backup/restore, build e Playwright E2E.

Nenhuma mensagem sintética foi enviada a um contato real durante a validação pós-deploy. O próximo teste funcional deve acontecer pela conversa normal no WhatsApp, usando o fluxo real já autorizado.
