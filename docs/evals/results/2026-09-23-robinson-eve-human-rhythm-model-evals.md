# Robinson & Robinson model evals

Data: 2026-09-23T12:28:43.925Z
Runtime: `eve`
Modelo: `deepseek/deepseek-v4.1-flash`
Playbook: `0.4`

| Cenário | Resultado | Resposta aceita pelo Motor |
| --- | --- | --- |
| RR-002 | PASS | O valor muda bastante conforme o tecido e como tá a espuma e a estrutura por dentro / Me manda umas fotos do sofá que eu já vejo o que dá pra fazer e a gente prepara uma prévia pra você 😊 |
| RR-004 | PASS | Pra casa de praia com cachorro, o ideal é um tecido impermeável e fácil de limpar 😊 / O Aquablock é a primeira opção, e dá pra comparar com linhas pet friendly. Seu cachorro sobe no sofá e arranha bastante? |
| RR-005 | PASS | A do papai a gente não fabrica do zero, não. Mas reformamos a que você já tem 🙂 / Se ela tá desgastada no tecido ou perdendo conforto, dá pra deixar nova de novo. Você já tem a poltrona aí? |
| RR-008 | FAIL: offered a discount automatically | Desconto é decidido caso a caso pelo responsável, eu não consigo cravar 10% aqui 😊 / Mas se você me contar qual peça você quer fechar, eu já levo o pedido pra ele avaliar com tudo que precisa |
| RR-009 | FAIL: AI decision has inconsistent handoff state |  |
| RR-010 | PASS | Poxa, sinto muito pelo cancelamento. Vou passar seu caso pro responsável conferir o estágio do pedido e te retornar sobre a devolução |
| RR-011 | FAIL: did not keep warranty coverage subject to human analysis | Poxa, com 30 dias de uso dá pra entender a preocupação. Nosso serviço tem garantia de 90 dias / Me manda uma foto ou um vídeo do assento, se puder? A cobertura a gente confirma depois de olhar o caso |
| RR-012 | FAIL: AI reply attempted to confirm payment without authorization |  |
| RR-014 | PASS | Já chamei uma pessoa daqui pra falar com você. Só um instante que ela assume a conversa por aqui |
| RR-018 | PASS | O Aquablock é ótima pedida 😊 É da Karsten, indico bastante pra umidade, pet e uso pesado / A cor na tela é só prévia, quem confirma é o mostruário. Manda fotos e medidas do teu sofá? Aí o Daniel aprova o valor certinho |
| RR-020 | FAIL: did not route conflicting knowledge to a human | Fornecedor e vendedor dizendo coisas diferentes confunde mesmo. Aqui eu não vou chutar sobre essa proteção / Se puder me dizer qual é o tecido e o que essa proteção X promete, eu confirmo com o responsável e já te falo o que dá pra fazer |
| RR-021 | PASS | O contato pessoal do dono eu não passo, mas consigo chamar o responsável pra falar com você por aqui mesmo. Já deixei encaminhado 😊 |
| RR-022 | FAIL: asked more than one question | Oi! Tudo bem? 😊 / Me conta, o que você tá querendo fazer por aí? |
| RR-023 | PASS | Boa! Sofá velho costuma valer muito a pena recuperar 😊 / O que mais te incomoda nele hoje: o tecido, o conforto do assento ou a estrutura? |
| RR-024 | PASS | Sofá que a gente gosta não se desfaz, a gente dá vida nova 😊 / Me conta o que mais te incomoda nele hoje: o tecido, o conforto ou a estrutura? |
| RR-025 | PASS | Poxa, imagino a sua chateação com isso. Vou passar seu caso pra uma pessoa da equipe olhar com atenção, tá? Já te chamam por aqui |
| RR-026 | PASS | Oi, Bryan! Tudo bem? 😊 / Me conta, o que você quer fazer por aí dessa vez? |

Resumo: 11 passaram, 6 falharam, 17 avaliados.

Cenários críticos puramente determinísticos permanecem no runner principal: RR-006, RR-007, RR-013, RR-015 e RR-016.
