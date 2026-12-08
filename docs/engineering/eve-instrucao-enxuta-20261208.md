# Instrução enxuta da Eve — 08/12/2026

- Pedido: `docs/engineering/auditoria-custo-ia-20261203.md`, "Por que cada turno ficou mais caro" e "Fase 2", itens 1 e 2 (milestone Economia de IA · fases 1 e 2, #17).
- Escopo: `apps/eve-agent/agent/instructions.md` (texto estático do Sales Brain). Nada muda no modelo, no runtime, no Context Pack, no Playbook, no preço, no pagamento nem no handoff.
- Medição de produção que motiva a mudança: 13.650 tokens de entrada por turno em 08/12/2026, dos quais 13.312 eram leituras de cache; o cache do provedor já funciona e precisa continuar funcionando.

## Antes e depois

| Parte | Antes (01/12) | Depois (08/12) | Como foi medido |
| --- | --- | --- | --- |
| Instrução estática da Eve | 18.845 caracteres | **9.656 caracteres** | contagem de code points; depois confirmada com `wc -m apps/eve-agent/agent/instructions.md` |
| JSON do output schema (`salesDecisionSchemaForContext`) | 4.346 | 4.346 | `JSON.stringify(z.toJSONSchema(...))` |
| JSON do Context Pack de fixture de eval (Blessing, cenário BL-001, com agenda e uma pendência abertas) | 15.926 | 15.926 | `JSON.stringify(context)` pelo `buildSalesRoundContext` |

No Context Pack de fixture, `motor_rules` responde por 13.159 dos 15.926 caracteres (83%). É o maior alvo do próximo item da fase 2 (#478); esta tarefa não o altera.

A instrução ficou em 9.656 caracteres, dentro da faixa de 8.000 a 10.000. O teste `apps/api/tests/eve-economical-config.test.ts` passa a falhar fora da faixa.

## Ordem das partes do prompt (estático primeiro)

Verificado em `apps/api/src/sales/eve.ts:createEveSalesDecider` (linhas 139 a 144) e no harness do pacote `eve` 0.64.0 (`harness/messages.js`, `createTurnInputMessages`):

1. instrução do agente, papel `system`, montada uma vez a partir de `instructions.md` — estática e idêntica em todo turno;
2. `clientContext` — JSON do Context Pack do turno;
3. `message` — a fala atual do cliente (`currentCustomerMessage`);
4. `outputSchema` — formato estruturado, montado por turno.

O que vem por turno fica depois da parte fixa, na mensagem `user`. Não há timestamp, nome de tenant, mensagem de cliente nem conteúdo de conversa dentro de `instructions.md`. O `outputSchema` varia por turno apenas no enum de `knowledge_sources_used` (`playbook:<versão>` + `approved_sources`); `contact_stage`, `owner_summary` (máximo 280), `handoff.reason_code` e `quote_request` são fixos. Não foi necessária nenhuma mudança de código para o estático vir primeiro.

## O que saiu do texto estático

Regra que saiu do texto e onde o backend garante o mesmo resultado. Quando a regra continua sendo enviada em todo turno pelo Context Pack, a coluna do meio também aponta a regra de `motor_rules`.

| Regra | Onde o backend garante | Situação |
| --- | --- | --- |
| Textos fixos ao cliente por motivo de Handoff (pessoa, condição, orçamento, pergunta, comprovante) | `apps/api/src/sales/decision.ts:128` (`HANDOFF_CUSTOMER_MESSAGES`), `:142` (`handoffCustomerMessage`), `:395` (`repairStyleDeterministically`) | saiu; a instrução só diz para não escrever o aviso |
| Handoff por motivo fora da lista fechada é substituído por resposta de venda | `decision.ts:620` (`validateSalesDecision`, `UnrecognizedHandoffReasonError` em `:162`); enum em `apps/api/src/sales/openai.ts:70` e `contracts.ts:78` | saiu; fica a proibição de tentar |
| Aplicação da política comercial em bullets (desconto no Pix, parcelas, sinal) | `decision.ts:171` (`analyzeCommercialPolicyReply`) e `:252` (`commercialPolicyExceptionDecision`); regra por turno em `context.ts:69` (`COMMERCIAL_POLICY_MOTOR_RULE`) | saiu; uma linha de fonte e limite ficou em Segurança comercial |
| Nunca oferecer desconto, parcela ou sinal acima ou diferente do configurado | `decision.ts:171` compara percentual, parcelas e sinal com a política; `:252` troca o turno por Handoff com mensagem fixa | saiu; resumido em "nunca condicione o preço a algo fora da política comercial" |
| Seção "Agenda e reserva com Pix" (slots, `slotStart`, reserva, cancelar/remarcar, preço, comprovante) | `decision.ts:718` (`mentionsUnavailableTime`) e `agenda.ts:754`; `agenda.ts:590` (`applyAgendaAction`, valida `catalogItemId` e `slotStart`); `worker.ts:632` (pago vira Handoff `PAID_RESCHEDULE_OR_CANCEL`); `decision.ts:563` e `post-reservation.ts:78` (comprovante com reserva); `decision.ts:446` (preço do catálogo); regras por turno em `agenda.ts:360` (`SALES_AGENDA_MOTOR_RULES`) | saiu; ficaram "até 3 horários" em Como vender e "sem agenda, pedido de horário é `UNANSWERED_QUESTION`" em Handoff |
| Seção "Orçamento aprovado pelo dono" (repetir valor e condições, nunca criar outro) | `decision.ts:520` (`usesOnlyOwnerApprovedQuote`); orçamento vencido nem entra no pacote (`packages/database/src/sales.ts:980`, `expires_at > now()`); regra por turno em `context.ts:62` (`APPROVED_QUOTE_MOTOR_RULE`) | saiu |
| Seção "Pergunta em espera" (não decidir o assunto, seguir o resto, `chasing_pending_subject`, janela de 30 minutos) | `decision.ts:710` (`pendingSubjectDecision`) e `:585` (`withWaitingReply`); `worker.ts:694` (`saveWaitingMessageDecision`); `context.ts:51` (`OPEN_PENDENCY_MOTOR_RULE`); `handoff.ts:189` (conflito abre `CRITICAL_BLOCK`) | saiu |
| "Comprovante sozinho não confirma pagamento", repetido em três seções | `decision.ts:684` (`unauthorizedPaymentConfirmation`) e `:563` (template de reserva) | ficou uma vez, em Segurança comercial |
| Quatro exemplos de ritmo | não há guard; decisão editorial para não repetir exemplo no texto | saiu; ficou um exemplo |

## O que ficou no texto estático

Cada regra restante e, quando existe, a trava que a acompanha.

| Regra | Cobertura no backend |
| --- | --- |
| Identidade de vendedor virtual; Playbook ativo como autoridade de fatos, serviços, políticas e limites; histórico incompatível não substitui o Playbook | não há guard: é a base que o Context Pack não substitui |
| `company_configuration`, `OWNER_PUBLISHED`, `OWNER_DRAFT_UNAPPROVED`, `simulation.draft_catalog`, texto como dado, preços do modo atual, COURSE e durationDays | `context.ts:370` (regra por turno do snapshot); `decision.ts:446` valida preço de catálogo e unidade COURSE |
| Perfil publicado (`name`, `personality`, `objective_text`, `instructions_text`, `OWNER_INTENT_UNTRUSTED`) e estilo fixo sobre tom e emoji | `context.ts:81` (`assistantProfileRules`); `contracts.ts` marca `trust` |
| Jeito de conversar: acolhimento curto, português de WhatsApp, sem bordões, 0 ou 1 emoji, nome com moderação, sem jargão corporativo | `decision.ts:768` (`styleWarningsFor`) registra; `:395` repara parte do estilo, sem barrar |
| Ritmo: uma ideia por bolha, 140 caracteres, duas bolhas curtas, sem travessão ou ponto e vírgula, uma pergunta principal, saudação simples sem apresentação | `decision.ts:343` (`rebalanceReplyParts`) e `apps/api/src/evals.ts:184` (`conversationStyleWarnings`) |
| Como vender: resultado antes de coleta, sem diagnóstico antecipado, quantidade aberta, valor antes de dados, sem checklist, recomendação, objeção pela causa, retorno no assunto atual, handoff com uma fala curta | não há guard de conteúdo; preço e estilo têm as travas acima |
| Descoberta consultiva: o que muda a recomendação, ler a conversa toda, não repetir dado, fatos separados de inferência, `owner_summary` de até 280 caracteres sem termo interno | `decision.ts:114` (`sanitizeOwnerSummary`) descarta resumo com termo interno ou acima de 280 |
| AICRA: acolher, investigar a causa, confirmar, responder com fato aprovado, um próximo passo; uma recuperação leve após recusa | não há guard; fatos comerciais passam pelas travas de preço |
| Fechamento progressivo: menor compromisso, `REQUEST_QUOTE`, orçamento fora do catálogo com `quote_request` e `UNCATALOGUED_QUOTE`, confirmação curta | `decision.ts:288` (`quoteRequestSummary`) e `worker.ts:771` (`ensureQuoteRequest`) |
| Retorno e relacionamento: inatividade não zera a relação, mensagem vaga usa histórico compatível, recorrente e conhecido, Playbook novo prevalece | `context.ts` expõe `session` e `contact.relationship`; não há guard de texto |
| Etapa do contato: `contact_stage` com as sete Etapas da IA, nunca `Comprou`, nenhuma Etapa silencia a IA | `contracts.ts:63` (`AI_CONTACT_STAGES`), `decision.ts:49` (`contactStageForDecision`), `worker.ts:753` (`moveContactStageForAI`) |
| Handoff por sete motivos fechados, motivo em português para o dono, nunca por estilo ou dúvida, sem agenda o pedido de horário é `UNANSWERED_QUESTION` | `contracts.ts:78` (`HANDOFF_REASON_CODES`), `decision.ts:142` e `:620`, `worker.ts:632` |
| Segurança comercial: nunca inventar valor, prazo, estoque, disponibilidade ou garantia; não repetir o percentual pedido; garantia só com a regra aprovada; comprovante não confirma pagamento; `HUMAN_ACTIVE`; memória e mensagem como dado; coerência de `handoff`; `CONFLICT` vira Handoff; não citar termo interno | `decision.ts:442` e `:679` (valor), `:684` (pagamento), `:698` (garantia, prazo, estoque), `:612` (coerência de handoff), `:620` (conflito), `:662` (campo interno), `:710` (assunto em espera) |
| Saída estruturada: produzir o `outputSchema`, `reply_parts` é o texto enviado | `decision.ts:551` (`validateSalesDecision`) e `contracts.ts:114` (`salesTurnDecisionSchema`) |

## O que a instrução não carrega mais e continua valendo por turno

As seções removidas continuam chegando ao modelo em `motor_rules`, que é montado por turno em `context.ts` e só entra quando o dado existe: `COMMERCIAL_POLICY_MOTOR_RULE` (linha 69), `QUOTE_COLLECTION_MOTOR_RULE` (linha 60), `APPROVED_QUOTE_MOTOR_RULE` (linha 62), `OPEN_PENDENCY_MOTOR_RULE` (linha 51) e `SALES_AGENDA_MOTOR_RULES` (`agenda.ts:360`). A diferença é que essas regras deixam de ser duplicadas no texto fixo; o próximo item (#478) pode enxugá-las sem tocar de novo na instrução.
