# Prontidão comercial Pulso — revisão Astra

Data: 26/09/2026

Issue: #201

Revisor independente: GPT-6 Astra via `codex-handoff`
Run: `20260926T163015613429Z-0c3fbbc6`

## Resumo executivo

A Robinson & Robinson está madura para um **piloto acompanhado com Daniel no ambiente controlado agora**. Isso não é o mesmo que liberar o número comercial real para operação autônoma. O menor caminho seguro é usar Daniel imediatamente para validar a rotina real, corrigir duas lacunas técnicas de operação, fechar onboarding/contingência e então executar o smoke ponta a ponta que libera o cutover do número real.

A Pulso também já pode começar **prospecção e venda de implantação assistida** enquanto o piloto acontece. O segundo/terceiro cliente não deve ser ativado antes de existir evidência do fluxo completo com Daniel e um onboarding manual repetível.

Não há motivo para construir agora billing SaaS, onboarding self-service, CRM genérico, campanhas, multiagentes, fine-tuning ou integração bancária automática.

## Marco A — entregar a Daniel

### Pode começar agora

Daniel pode receber acesso ao painel e usar o número controlado da Pulso em um ensaio acompanhado. O núcleo já possui:

- Playbook Robinson v0.4 aprovado pelo proprietário;
- Eve em modo econômico com `deepseek/deepseek-v4.1-flash`;
- WhatsApp Cloud API real e webhook ativo;
- orçamento com aprovação humana;
- confirmação de pagamento separada do comprovante;
- controle `AI_ACTIVE` / `HUMAN_ACTIVE`;
- retorno automático da IA após 15 minutos sem resposta humana no takeover manual;
- permissões e tenant isolation no backend;
- retenção e privacy requests implementados;
- avaliações críticas da Robinson já registradas no rollout controlado.

Referências: `docs/CURRENT-STATE.md`, `docs/clients/tapecaria-robinson-robinson/OWNER-VALIDATION.md`, issues #143 e #199.

### Bloqueadores antes do número comercial real

#### P0 — mídia precisa ser utilizável pelo proprietário no painel

Hoje o chat mostra que existe `Foto`, `Áudio` ou `Documento`, filename/transcrição e observações, mas o contrato/render atual não oferece ao operador uma forma de abrir a imagem/documento bruto. Para uma tapeçaria, a foto é insumo do orçamento, não detalhe visual.

Evidência: `apps/web/src/app.tsx` (`ConversationMedia` e `media-preview`).

Menor solução: endpoint autenticado/tenant-scoped para acesso temporário à mídia + preview/link no chat, respeitando retenção e autorização existentes.

#### P0 — falha posterior de entrega Meta precisa virar estado operacional

O webhook valida e parseia callbacks de status, mas atualmente os statuses são apenas registrados em log. Ao mesmo tempo, fluxos como orçamento consideram envio concluído após a aceitação inicial da API. A Meta pode aceitar a requisição e posteriormente reportar `failed`.

Isso já aconteceu na prática no smoke do cutover, com erro `131047` por janela de atendimento fechada.

Evidência: `apps/api/src/app.ts`, `packages/database/src/index.ts`, `docs/audits/2026-09-25-free-oci-cutover.md`.

Menor solução: persistir status final/erro relevante, tornar falha posterior visível/acionável no painel e não reenviar automaticamente resultados incertos.

#### P0 operacional — provar Daniel como operador

Antes do go-live real:

- Daniel aceita o convite OWNER e faz login no celular;
- confirma-se recuperação de acesso;
- recebe um alerta real;
- aprova um orçamento;
- assume/devolve conversa e entende a regra de 15 minutos;
- confirma um pagamento no painel;
- entende o procedimento de contingência e suporte.

Isso é mais importante agora do que adicionar funções novas.

#### P0 operacional — smoke comercial completo

Falta uma evidência única do fluxo atual completo:

`mensagem -> mídia -> IA -> pedido de orçamento -> aprovação humana -> proposta entregue -> comprovante -> confirmação humana -> WON -> Cliente -> handoff pós-venda`

O smoke deve registrar SHA, Playbook, runtime/modelo, custo observado e resultado. As avaliações 18/18 e 12/12 existentes são fortes, mas não substituem esse caminho inteiro no candidato atual.

#### P0 operacional — ativos reais, privacidade e recuperação

Antes de conectar o número Robinson:

- confirmar WABA/número legítimos e autorização do ativo;
- validar aviso/URL de privacidade acessível ao cliente;
- definir quem atende pedido de acesso/correção/exclusão;
- registrar recuperação de Meta, Neon, Cloudflare/OCI e AI Gateway fora do GitHub;
- confirmar procedimento de interrupção e retomada do serviço;
- obter autorização separada para o cutover real.

## O que não é bloqueador real apesar de aparecer aberto

As issues #134–#138 precisam de reconciliação com o código atual, não de cinco implementações completas antes do piloto.

- **#134:** boa parte de delivery compartilhado, retries limitados, incerteza e observabilidade já existe. Risco residual relevante para escala: duração máxima de dependências externas em um worker comercial serial.
- **#135:** limite durante streaming de mídia já está implementado/testado; não bloqueia Daniel nem próximo cliente.
- **#136:** idempotência e outcome incerto de envio humano já existem; não bloqueia. Falta procedimento de suporte para casos incertos.
- **#137:** respostas stale de polling já possuem guardas/abort; não bloqueia pelos critérios originais.
- **#138:** `release:migrate-and-check` já explicita mutação/migration. Falta apenas completar rastreabilidade de SHA em evidência de eval quando necessário.

O checklist antigo do painel e partes da issue #80 também estão desatualizados: ainda citam Railway e deixam componentes implementados desmarcados. Eles devem ser reconciliados, não usados como contagem de funcionalidades faltantes.

## Marco B — vender para segundo e terceiro clientes

Pode-se começar prospecção e fechar oferta de **implantação assistida** durante o piloto da Robinson. Antes de ativar cada novo cliente pagante, exigir:

1. fluxo completo comprovado com Daniel e nenhuma falha crítica aberta;
2. onboarding manual repetível: tenant isolado, OWNER, Playbook aprovado, ativos Meta autorizados e smoke de isolamento;
3. estratégia de autorização Meta por cliente comprovada no runtime real; o código atual usa credenciais de provider configuradas globalmente no processo e isso precisa ser compatível com os ativos contratados;
4. contrato comercial simples cobrindo implantação/mensalidade, limites de uso, custos externos, suporte, responsabilidades por preços/pagamentos/dados e encerramento;
5. custo/capacidade observados, incluindo texto, mídia, transcrição, templates Meta e suporte humano.

Não é necessário billing automático. Cobrança manual é suficiente para os primeiros clientes.

## Infra gratuita

OCI + Cloudflare Tunnel é suficiente para começar e evita custo recorrente de Railway. API/Eve possuem supervisão e restart automático, e os dados principais ficam fora da VM.

Risco operacional: Pulso e Gate compartilham a mesma VM/túnel. Para piloto e primeiros clientes, aceitar esse desenho somente com:

- recuperação da OCI independente do próprio túnel;
- alerta externo de indisponibilidade;
- procedimento documentado de restaurar release e secrets;
- restore do banco revalidado no esquema atual.

Não construir alta disponibilidade complexa antes de existir receita/uso que justifique.

## Sequência recomendada

1. **Colocar Daniel no ambiente controlado agora**, acompanhado pela Pulso, e observar uso real do painel.
2. **Corrigir os dois P0 técnicos:** acesso/preview de mídia e status/falha posterior de entrega Meta.
3. **Fechar operação do OWNER:** convite/login/recuperação, alertas, privacidade, instrução de pagamento e recuperação operacional.
4. **Executar o smoke completo** no candidato atual e registrar SHA, Playbook, modelo/runtime, custo e resultados.
5. **Com autorização separada, conectar o tenant/número real Robinson** e iniciar piloto limitado com revisão diária das primeiras conversas.
6. **Começar comercialização assistida** para próximos clientes usando esse mesmo gate manual, sem construir automação SaaS ainda.

## Decisão recomendada

Não continuar expandindo o produto horizontalmente agora. O investimento seguinte deve ser o que permite que Daniel veja o pedido completo, aprove o orçamento, saiba se a mensagem realmente chegou e conclua uma venda real com segurança.
