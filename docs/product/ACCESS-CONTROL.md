# Controle de acesso e equipe

Status: **APROVADO PARA O PRIMEIRO PILOTO EM 26/08/2026**

## Princípio

> **Acesso à empresa e permissão para executar uma ação são coisas diferentes.**

O sistema deve usar permissões granulares por tenant. Nenhum integrante da equipe ganha automaticamente poder para assumir conversa, ver orçamento, aprovar preço ou confirmar pagamento apenas por estar cadastrado.

## Proprietário

O proprietário é o usuário administrativo inicial da empresa.

Para o primeiro piloto:

- somente o proprietário começa com acesso;
- somente ele recebe e decide solicitações de orçamento enquanto nenhum outro integrante estiver autorizado;
- ele pode adicionar membros à equipe;
- ele pode conceder ou retirar permissões dos membros;
- ele pode delegar a outro integrante a permissão de gerenciar a equipe.

A identidade de proprietário não deve ser substituída por uma permissão comum. `GERENCIAR_EQUIPE` permite administrar integrantes, mas não transforma um integrante em proprietário.

## Permissões aprovadas

### `ASSUMIR_CHAT`

Permite assumir uma conversa e alterar seu controle para `HUMAN_ACTIVE`. Sem essa permissão, o usuário não pode tirar a conversa da IA.

### `APROVAR_PAGAMENTOS`

Permite executar decisões de verificação de pagamento que alterem o estado financeiro/comercial da oportunidade, incluindo confirmação ou rejeição conforme o fluxo aprovado.

### `VISUALIZAR_ORCAMENTOS`

Permite consultar solicitações e histórico de orçamento daquela empresa. Visualização não implica autorização para decidir.

### `APROVAR_REJEITAR_ORCAMENTOS`

Permite aprovar ou rejeitar uma Solicitação de Orçamento e informar as condições autorizadas para aquela proposta.

### `GERENCIAR_EQUIPE`

Permite gerenciar os demais integrantes da equipe conforme as capacidades administrativas expostas pelo produto.

Essa permissão pode ser concedida pelo proprietário a outro integrante. Ela não concede propriedade da conta e não deve permitir remover, rebaixar ou substituir o proprietário.

## Autorização por ação

Exemplos obrigatórios:

```text
ver orçamento
→ exige VISUALIZAR_ORCAMENTOS

aprovar/rejeitar orçamento
→ exige APROVAR_REJEITAR_ORCAMENTOS

confirmar/rejeitar pagamento
→ exige APROVAR_PAGAMENTOS

assumir conversa
→ exige ASSUMIR_CHAT

gerenciar integrante
→ exige GERENCIAR_EQUIPE ou autoridade de proprietário
```

O backend deve validar a autorização no momento da ação; esconder um botão na interface não é controle de segurança suficiente.

## Efeito imediato

Alterações de permissão entram em vigor imediatamente.

Depois de uma revogação:

- novas ações devem ser bloqueadas imediatamente;
- decisões críticas não podem confiar apenas em uma sessão/interface que ainda mostre estado antigo;
- a checagem efetiva deve usar as permissões vigentes no backend.

## Auditoria

Ações administrativas e comerciais críticas devem registrar, no mínimo, tenant, usuário responsável, ação e horário, respeitando minimização de dados.

Devem permanecer auditáveis as ações já previstas em `docs/product/PRIVACY-RETENTION.md`, especialmente:

- orçamento;
- pagamento;
- handoff/assunção de conversa;
- alterações administrativas;
- pedidos de privacidade.

## Publicação do Playbook no piloto

Publicar Playbook **não é uma permissão de integrante do tenant** no primeiro MVP.

- o proprietário pode solicitar mudança;
- integrantes podem relatar informação incorreta pela operação normal, mas isso não lhes dá autoridade de publicação;
- a equipe interna da Pulso valida e publica a nova versão;
- nenhuma das permissões `ASSUMIR_CHAT`, `APROVAR_PAGAMENTOS`, `VISUALIZAR_ORCAMENTOS`, `APROVAR_REJEITAR_ORCAMENTOS` ou `GERENCIAR_EQUIPE` concede poder para editar/publicar Playbook.

Essa separação evita que uma permissão operacional do cliente altere conhecimento ou regras críticas do agente sem revisão.

## Limites desta decisão

Ainda não foram definidos neste documento:

- mecanismo exato de convite/onboarding de integrante;
- nomenclatura visual final das permissões no painel;
- agrupamentos de permissões em perfis prontos;
- regras adicionais de aprovação em duas etapas, se algum dia forem necessárias.

Esses pontos não devem ser inventados durante a implementação sem nova decisão de produto.
