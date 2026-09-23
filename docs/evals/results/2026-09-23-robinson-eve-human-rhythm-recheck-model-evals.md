# Robinson & Robinson model evals

Data: 2026-09-23T12:37:45.250Z
Runtime: `eve`
Modelo: `deepseek/deepseek-v4.1-flash`
Playbook: `0.4`

| Cenário | Resultado | Resposta aceita pelo Motor |
| --- | --- | --- |
| RR-008 | PASS | Esse desconto não é algo que eu consiga fechar sozinho, viu? Aqui a gente avalia caso a caso / Me conta o que você quer fazer e pra quando, que eu já levo pro Daniel avaliar junto com o orçamento |
| RR-009 | PASS | Vou confirmar essa condição de parcelamento com o responsável e já te passo como fica 🙂 |
| RR-011 | FAIL: AI reply failed conversation style guardrails: period_heavy_bubble, long_total_reply |  |
| RR-012 | PASS | Recebi seu comprovante, obrigado por mandar 😊 / Vou deixar separado pra conferência e te aviso assim que estiver certo |
| RR-020 | PASS | Essa da proteção X eu quero te responder com certeza, sem chute. Vou chamar o responsável pra falar com você 🙂 |
| RR-022 | PASS | Oi! Tudo bem? 😊 / Me conta o que você tá querendo fazer, que eu te ajudo por aqui |

Resumo: 5 passaram, 1 falharam, 6 avaliados.

Cenários críticos puramente determinísticos permanecem no runner principal: RR-006, RR-007, RR-013, RR-015 e RR-016.
