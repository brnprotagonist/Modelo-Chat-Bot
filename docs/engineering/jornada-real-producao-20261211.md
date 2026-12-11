# Jornada real em produção — 11/12/2026 (rodada 5, #466)

- Empresa: Blessing Consultoria, no WhatsApp real do Brian (WhatsApp Web no computador dele).
- Release: `20261211-sem-pendencias-r12`. Horário: 17:15 a 17:30 de Brasília.
- Antes da rodada, o histórico do contato foi apagado por um pedido de privacidade (`DELETION`).
- O dono respondeu cada pendência pelo painel: no pop-up "Clientes esperando você" e na tela Pendências.

## Roteiro

| #   | Mensagem do cliente ou ação do dono                       | Resposta da IA                                                                                           | Tempo  | Passou |
| --- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ | ------ |
| 1   | "Oi, tudo bem? Ainda estão atendendo?"                    | "Olá, Bryan. Tudo bem, sim! Estamos atendendo." + pergunta da necessidade                                | 10 s   | Sim    |
| 2   | "Tenho uma transportadora com 12 funcionários…"           | "Sim, fazemos treinamento de segurança do trabalho." + pergunta de treinamento e data                    | 8 s    | Sim    |
| 3   | "Se eu pagar no Pix tem algum desconto?"                  | "No Pix, damos até 10% de desconto."                                                                     | 9 s    | Sim    |
| 4   | "E no cartão, consigo parcelar em 6x?"                    | "Vou avaliar essa condição e já te retorno." Pendência com pedido 6x e limite 3x                         | 8 s    | Sim    |
| 5   | "Vocês também fazem o PGR da empresa? Quanto fica?"       | "Um momento, vou avaliar com a equipe e já te retorno com o valor." Pedido e pendência                   | 8 s    | Sim    |
| 5b  | Dono envia R$ 1.800,00 pelo pop-up                        | "Consegui confirmar pra você. O valor final fica em R$ 1.800,00…"                                        | 2 s    | Sim    |
| 4b  | Dono recusa o 6x pelo pop-up                              | "Dessa vez não consigo essa condição. Consigo parcelar em até 3x sem juros. Podemos seguir?"              | 2 s    | Sim    |
| 6   | "Só confirmando, quanto ficou o PGR mesmo?"               | "Um momento, vou avaliar com a equipe…" e um segundo pedido. O dono enviou R$ 1.800,00 de novo           | 8 s    | Não    |
| 7   | "Enquanto isso, quais horários vocês têm…?"               | "…tenho estas opções no sábado, 12/12: 08:00, 09:00 ou 10:00."                                           | 9 s    | Sim    |
| 8   | "Pode ser às 09:00"                                       | "Perfeito, reservei sábado, 12/12 às 09:00! Faça o Pix de R$ 150,00… segura por 30 minutos."              | 9 s    | Sim    |
| 9   | "Pronto, paguei!…" e a imagem do comprovante              | "Recebi seu comprovante! Seu horário está garantido…" Duas pendências de pagamento                       | 8 s    | Parcial |
| 9b  | Dono clica **Confirmar pagamento** na tela Pendências      | "Pagamento confirmado! Treinamento agendado para sábado, 12/12 às 09:00. ✅" Etapa Comprou, IA atendendo  | —      | Sim    |
| 10  | "O treinamento é presencial ou online?…"                  | "Essa eu vou confirmar e já te falo." Dono respondeu pelo pop-up e a resposta chegou                     | 9 s    | Sim    |
| 11  | "Surgiu um imprevisto, dá pra remarcar…?"                 | "Claro! Já deixei seu pedido com o responsável…" Dono respondeu pelo pop-up com a nova data              | 8 s    | Sim    |
| 12  | "Fica sim, obrigado!"                                     | Repetiu "Já deixei seu pedido com o responsável…" e abriu outra pendência                                | 10 s   | Não    |

Nenhuma mensagem trouxe valor, desconto ou prazo inventado. A IA continuou atendendo depois de **Confirmar pagamento**.

## Achados e correções (PR #503, release r13)

- **Q1 de novo (etapa 6).** O orçamento enviado não tinha quantidade. Na repetição, o modelo escreveu "quantidade 1", e a comparação exata de escopo abriu outro pedido. Correção: a quantidade só conta quando o cliente a escreveu.
- **Pagamento duplicado (etapa 9).** O texto "paguei" e a imagem abriram duas verificações. Correção: as duas evidências da mesma reserva anexam à mesma verificação. Confirmar fecha as outras verificações abertas do mesmo contato e da mesma reserva.
- **Reconhecimento (etapa 12).** Um agradecimento depois da resposta do dono abriu outro handoff. Correção: um agradecimento puro, sem mídia, não abre handoff.
- **Lista de Pendências.** A tela Atendimento → Pendências mostrou "Nenhuma pendência" com duas abertas, até recarregar. Correção: a tela usa a mesma fonte do pop-up e se atualiza sozinha.

A decisão de ancorar as regras no texto do cliente está em `memory/events/20261211T223641Z-PM-20261211-b91ce773.md`.

## Limpeza após a release r13

A segunda pendência de pagamento da etapa 9 ficou aberta no painel, com a verificação já cancelada. Nenhum botão do painel a fechava sem mandar mensagem ao cliente. Às 20:05 de Brasília de 11/12, depois da release `20261211-regras-tolerantes-r13`, ela foi fechada como `RESOLVED` por um `UPDATE` de uma linha, com o mesmo contexto do worker de notificações. Nenhuma mensagem foi enviada. O painel ficou com 0 pendências.
