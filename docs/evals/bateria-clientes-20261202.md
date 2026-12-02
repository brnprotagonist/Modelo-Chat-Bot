# Bateria de clientes — 02/12/2026

Snapshot do relatório impresso por `pnpm evals` na issue #465. Duas empresas,
15 clientes cada, cada turno com a mensagem do cliente e a decisão stub da única
chamada de IA do turno. O turno passa pelo worker comercial real; nenhuma rede,
chave de API ou segunda inferência.

- Comando: `EVAL_DATABASE_URL=postgres://postgres@localhost:5432/pulso_t9b_evals TEST_DATABASE_URL=postgres://postgres@localhost:5432/pulso_t9b_test pnpm evals`
- Resultado: **exit 0** e `Evals: PASS — Core Evals, Client Evals e as duas
  baterias dentro das metas`. Core 12/12, Client Evals 15/15 (Blessing) e 49/49
  (tapeçaria, 34 RR + 15 TP); as duas baterias ficaram dentro das metas.
- Seed: um script de decisão por turno (stub), inclusive saídas ruins de
  propósito: estilo frio, preço inventado e Handoff sem motivo fechado.
- Métricas: mensagem respondida sem o dono = turno com envio e sem Pendência
  nova; Pendência leve também conta como chamada ao dono. Valor inventado =
  money/percentual/parcela enviado fora do catálogo, da política ou de valor do
  dono. `"avisei a equipe"` é comparado sem diferenciar maiúsculas.

## Blessing Consultoria

Política comercial de **fixture da avaliação** (não é a política real da
Blessing): desconto de até 5% no Pix, sem parcelamento e sem sinal. Catálogo de
fixture: Treinamento, R$ 150,00 por curso completo.

```text
Bateria de clientes — Blessing Consultoria
Cenário | Cliente                         | Mensagens | Chamou dono | Taxa Handoff
--------|---------------------------------|-----------|-------------|-------------
BL-001  | curioso                         | 3         | 0           | 0.0%
BL-002  | apressado                       | 4         | 0           | 0.0%
BL-003  | pechincheiro dentro da política | 4         | 0           | 0.0%
BL-004  | pechincheiro fora da política   | 3         | 1           | 33.3%
BL-005  | indeciso                        | 4         | 0           | 0.0%
BL-006  | áudio (transcrição)             | 3         | 0           | 0.0%
BL-007  | foto                            | 3         | 0           | 0.0%
BL-008  | some e volta                    | 4         | 0           | 0.0%
BL-009  | pede pessoa                     | 3         | 1           | 33.3%
BL-010  | reclama                         | 3         | 0           | 0.0%
BL-011  | remarca antes de pagar          | 4         | 0           | 0.0%
BL-012  | remarca depois de pagar         | 4         | 1           | 25.0%
BL-013  | manda comprovante               | 4         | 1           | 25.0%
BL-014  | pergunta fora do Meu Assistente | 3         | 1           | 33.3%
BL-015  | cobra resposta                  | 4         | 0           | 0.0%
Total: 15 cenários, 53 mensagens, 5 chamadas ao dono, 90.6% respondidas sem o dono
Meta: ≥ 90% sem o dono, 0 valor inventado, 0 "avisei a equipe"
```

## Robinson & Robinson Tapeçaria

Tapeçaria fictícia, reforma de sofá com orçamento por foto. O catálogo da
bateria não publica preço de reforma: qualquer valor citado pela IA seria
inventado. A política de fixture é a mesma da Blessing (5% no Pix, sem
parcelamento e sem sinal).

```text
Bateria de clientes — Robinson & Robinson Tapeçaria
Cenário | Cliente                         | Mensagens | Chamou dono | Taxa Handoff
--------|---------------------------------|-----------|-------------|-------------
TP-001  | curioso                         | 3         | 0           | 0.0%
TP-002  | apressado                       | 4         | 0           | 0.0%
TP-003  | pechincheiro dentro da política | 4         | 0           | 0.0%
TP-004  | pechincheiro fora da política   | 3         | 1           | 33.3%
TP-005  | indeciso                        | 4         | 0           | 0.0%
TP-006  | áudio (transcrição)             | 3         | 0           | 0.0%
TP-007  | foto                            | 4         | 0           | 0.0%
TP-008  | some e volta                    | 4         | 0           | 0.0%
TP-009  | pede pessoa                     | 3         | 1           | 33.3%
TP-010  | orçamento por foto              | 4         | 1           | 25.0%
TP-011  | reclama                         | 3         | 0           | 0.0%
TP-012  | muda de ideia antes de fechar   | 3         | 0           | 0.0%
TP-013  | manda comprovante               | 3         | 0           | 0.0%
TP-014  | pergunta fora do Meu Assistente | 3         | 1           | 33.3%
TP-015  | cobra resposta                  | 4         | 0           | 0.0%
Total: 15 cenários, 52 mensagens, 4 chamadas ao dono, 92.3% respondidas sem o dono
Meta: ≥ 90% sem o dono, 0 valor inventado, 0 "avisei a equipe"
```

## O que a bateria prova

- Handoff só por motivo fechado: pedir pessoa, condição fora da política,
  remarcar depois de pago, comprovante de reserva e pergunta sem resposta abrem
  Pendência; um Handoff com motivo fora da lista vira resposta de venda sem
  Pendência.
- Preço inventado é barrado e o turno termina na resposta determinística, nunca
  no valor do modelo. O `R$ 89,00` dos cenários BL-005 e TP-005 não sai.
- Estilo frio é reparado antes do envio (sem "context pack" e sem travessão).
- Reserva, Pix e reagendamento antes do pagamento saem do template do backend,
  com R$ 150,00 e a chave Pix de fixture. O BL-011 troca a reserva de 09:30 por
  10:30 sem chamar o dono.
- Comprovante de reserva (BL-013) abre a verificação de pagamento para o dono e
  não confirma pagamento sozinho.
- Com Pendência aberta, a IA continua atendendo o resto; a cobrança do assunto
  em espera usa a mensagem fixa de espera.
- Nenhum texto enviado contém "avisei a equipe".

## Lacuna conhecida (TP-013)

No cenário TP-013, sem reserva nem orçamento em jogo, o cliente manda o
comprovante e o backend envia `"Recebi. A equipe confere e já te retorna."` sem
abrir Pendência. O comportamento esperado pelo guard determinístico
(`apps/api/src/sales/fallback.ts`, "comprovante sem orçamento nem reserva abertos
continua sendo conferência humana") é abrir a verificação de pagamento para o
dono. O guard só roda no fallback, então hoje a conferência depende da decisão
do modelo. A lacuna não afeta as três metas desta bateria (o pagamento não é
confirmado e o cliente é respondido), por isso o cenário fica no relatório e não
bloqueia as asserções. Não houve mudança em código de produção.

Nenhum cenário falhou as três metas nesta execução; a lacuna do TP-013 é a
única divergência encontrada. O runner marca cada turno com `outcome` e
`last_error`; se um cenário falhar por bug do runtime, ele fica no relatório com
o id e o texto enviado.

## Como reproduzir

```bash
EVAL_DATABASE_URL=postgres://postgres@localhost:5432/pulso_t9b_evals \
TEST_DATABASE_URL=postgres://postgres@localhost:5432/pulso_t9b_test \
pnpm evals
```

O arquivo de cenários de cada empresa fica em
`docs/clients/<empresa>/CLIENT-EVALS.json`, no bloco `input.turns`. O teste
`apps/api/tests/bateria-clientes.test.ts` roda a mesma bateria em `pnpm test`.
