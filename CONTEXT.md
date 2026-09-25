# Glossário do domínio — Pulso

## Pulso

Produto de vendedor virtual comercial para WhatsApp. O nome histórico do repositório é Modelo Chat Bot.

## Motor

Comportamento comercial reutilizável compartilhado por todas as empresas. Não contém fatos específicos de um cliente.

## Tenant / Empresa

Negócio isolado dentro da plataforma. Dados, conhecimento, usuários, contatos, oportunidades e ações de um tenant nunca podem atravessar para outro.

## Proprietário

Pessoa que detém a autoridade principal sobre o tenant. No piloto da Robinson & Robinson, é o usuário administrativo inicial.

## Integrante

Pessoa adicionada à equipe do tenant. Só executa ações sensíveis quando possui a permissão correspondente.

## ADM

Proprietário ou integrante autorizado a executar uma ação administrativa/comercial específica. `ADM` não significa acesso irrestrito.

## Operador Pulso

Pessoa da equipe interna da Pulso responsável por operações da plataforma que não pertencem às permissões do tenant, como publicar uma nova versão validada de Playbook no primeiro MVP.

## Membership

Vínculo entre uma identidade autenticada e um tenant. É por esse vínculo que o sistema resolve papel e permissões válidas.

## Contato

Pessoa que se comunica com uma empresa. Um contato pode ter várias oportunidades ao longo do tempo.

## Cliente

Relação comercial de um contato com um tenant depois que uma oportunidade cumpre a condição de venda ganha. Não é sinônimo de oportunidade.

## Conversa

Canal/histórico de mensagens entre contato e empresa. O estado de controle da conversa é separado do estágio comercial da oportunidade.

## Sessão de atendimento

Trecho contínuo de interação dentro de uma Conversa. Uma sessão pode terminar por inatividade e ser retomada depois sem encerrar a Conversa, apagar o contexto ou marcar a Oportunidade como perdida.

## Oportunidade

Necessidade comercial específica de um contato. Possui contexto, temperatura, estágio, orçamento e resultado próprios.

## Temperatura

Qualificação dinâmica da oportunidade como `FRIO`, `MORNO` ou `QUENTE`, sempre acompanhada de sinais, motivo e próxima ação recomendada. Não existe score 0–100 no MVP.

## Next Best Action

Próxima ação comercial recomendada para a oportunidade com base no contexto atual e nas regras do Playbook.

## Playbook Comercial

Conjunto versionado de conhecimento, regras, limites, linguagem e operação específicos de um tenant. Especializa o Motor sem criar código por cliente.

## Fonte de conhecimento

Origem aprovada que sustenta fatos usados pelo bot. Possui tenant, origem, versão/status e validade.

## Context Pack

Recorte do conhecimento e da memória relevante para decidir uma rodada de conversa sem carregar informação desnecessária.

## Solicitação de Orçamento

Pendência ligada a uma oportunidade quando o preço exige decisão humana. Guarda contexto fornecido, status e histórico de aprovação.

## Orçamento

Valor e condições autorizados para um escopo específico. Pode ser estimativa ou valor final conforme o Playbook. Nunca é reutilizado automaticamente depois de vencimento ou mudança relevante de escopo.

## Solicitação de Verificação de Pagamento

Pendência criada quando existe comprovante ou alegação de pagamento que precisa ser validada por fonte autorizada.

## `AI_ACTIVE`

Estado em que a IA controla a conversa e pode responder, desde que todas as demais regras permitam.

## `HUMAN_ACTIVE`

Estado em que uma pessoa controla a conversa. A IA permanece silenciosa. Em takeover manual com proprietário identificado, 15 minutos sem resposta humana devolvem automaticamente a conversa para `AI_ACTIVE`; cada mensagem humana reinicia a janela. Handoffs definitivos de pós-venda e estados terminais continuam fora desse retorno automático.

## Handoff

Transferência explícita do controle da conversa da IA para humano. Não é sinônimo de oportunidade perdida.

## `WON`

Resultado de oportunidade que cumpriu a condição comercial definida pelo Playbook. No piloto com Pix, exige confirmação autorizada do pagamento previsto pela Close Policy.

## `LOST`

Resultado de oportunidade encerrada como perdida por decisão humana autorizada e com motivo registrado. A IA pode sugerir, mas não confirmar `LOST` sozinha.

## Pendência acionável

Situação que bloqueia o avanço do cliente porque depende de uma ação humana, como orçamento, pagamento, pedido de humano, garantia/conflito ou knowledge gap bloqueante.

## Core Eval

Cenário de teste que valida regras globais do Motor.

## Client Eval

Cenário de teste que valida se o Motor especializado respeita o Playbook de um tenant específico.
