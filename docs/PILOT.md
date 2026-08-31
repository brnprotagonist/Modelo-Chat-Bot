# Piloto oficial — Modelo Chat Bot

Status: **EM PREPARAÇÃO / AINDA NÃO AUTORIZADO PARA PRODUÇÃO**

Última consolidação: **26/08/2026**

## 1. Empresa piloto

A **Robinson & Robinson Tapeçaria** é o primeiro Playbook real e a primeira empresa usada para validar o Modelo Chat Bot em operação.

O objetivo do piloto é provar o ciclo comercial completo em uma empresa real sem transformar o primeiro MVP em um SaaS completo. A arquitetura continua preparada para múltiplos tenants, sem `business_id` fixo.

Fonte operacional da empresa: `docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md`.

## 2. Estado atual

O conteúdo comercial dos áudios 1–7 do proprietário e o perfil de voz foram consolidados no Playbook v0.4. O piloto ainda não está autorizado para produção.

A definição funcional conhecida está fechada. O único bloqueio externo restante antes do Product Definition Gate é a validação formal do proprietário sobre o Playbook v0.4. Os exemplos finais e a definição dos Client Evals já foram criados; a execução automatizada será conectada ao runtime quando implementado. As referências de catálogo já estão curadas/aprovadas em `docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md`; o CNPJ foi adiado para cadastro posterior e não é bloqueio funcional do Playbook. O estado exato do gate está em `docs/PRODUCT-DEFINITION-GATE.md`.

## 3. Governança de acesso do piloto

### Identidade inicial

O proprietário inicial do piloto é **Daniel Prado** e o WhatsApp comercial confirmado para clientes é **+55 13 99732-4724**. O contato pessoal usado para acesso/notificações internas fica isolado em `docs/clients/tapecaria-robinson-robinson/OWNER-ACCESS.md` e nunca deve ser exposto pela IA.

### Bootstrap

No início do piloto, **somente o proprietário terá acesso administrativo**.

Ele será o único usuário inicial autorizado a receber e decidir solicitações de orçamento. Como não haverá outro membro cadastrado nesse primeiro momento, as demais ações administrativas também permanecem concentradas nele até que ele adicione alguém à equipe.

### Equipe

O proprietário poderá adicionar pessoas à equipe da empresa e habilitar permissões de forma granular para cada integrante.

Permissões explicitamente aprovadas até aqui:

- `ASSUMIR_CHAT`;
- `APROVAR_PAGAMENTOS`;
- `VISUALIZAR_ORCAMENTOS`;
- `APROVAR_REJEITAR_ORCAMENTOS`;
- `GERENCIAR_EQUIPE`.

Estar cadastrado na empresa **não é suficiente** para executar uma ação sensível. O backend deve verificar a permissão correspondente à ação.

### Delegação de gestão

O proprietário pode conceder `GERENCIAR_EQUIPE` a outro integrante. Esse integrante poderá gerenciar os demais membros da equipe de acordo com as capacidades autorizadas pelo produto, sem transformar-se no proprietário da conta.

A autoridade do proprietário permanece distinta da permissão delegada de gerenciamento de equipe.

### Efeito das mudanças

Concessões e revogações de permissão têm **efeito imediato**. Uma ação iniciada depois da alteração deve usar o conjunto de permissões vigente naquele momento.

As ações críticas continuam sujeitas a auditoria conforme `docs/product/PRIVACY-RETENTION.md`.

Detalhamento: `docs/product/ACCESS-CONTROL.md`.

## 3.1 Disponibilidade humana

O bot atende clientes 24/7. A disponibilidade humana padrão do piloto para decisões administrativas/comerciais é **segunda a sábado, das 08:00 às 18:00**. Aos domingos, o humano responde conforme disponibilidade, sem promessa de resposta imediata. Fora dessa janela, a IA continua o que puder resolver com segurança e encaminha pendências que dependam de humano.

## 4. Fluxo comercial que o piloto deve provar

```text
cliente chama no WhatsApp
→ IA atende, entende e qualifica
→ coleta os dados mínimos do serviço
→ cria Solicitação de Orçamento
→ usuário com permissão aprova/rejeita e informa valor/condições
→ IA apresenta o orçamento e continua a venda
→ cliente aceita
→ bot conduz cobrança conforme Playbook
→ comprovante/recebimento exige verificação autorizada
→ pagamento confirmado por fonte autorizada
→ oportunidade vira WON
→ contato vira CLIENTE
→ conversa passa para HUMAN_ACTIVE
→ IA não retorna automaticamente nessa oportunidade
```

Para a Robinson & Robinson, todo preço final continua sendo orçamento humano; o bot não calcula nem inventa valor.

## 5. Métricas do piloto

A métrica principal é `QUOTE_TO_WON_RATE`.

O scorecard completo permanece em `docs/product/PILOT-METRICS.md` e mede separadamente:

- resultado comercial;
- qualidade/falhas;
- custo.

Falhas críticas têm alvo zero. Não existe promessa ou meta percentual artificial de aumento de vendas antes de existir baseline real.

### Baseline da Robinson & Robinson

Não serão importadas nem estimadas métricas históricas da tapeçaria. Os campos anteriores ao piloto ficam em branco. A coleta começa na ativação do bot, e o primeiro período observado forma o baseline real para comparar o desempenho das novas métricas.

As primeiras 50–100 saídas/conversas relevantes devem receber revisão manual intensiva para alimentar os evals.

## 6. Privacidade e retenção

O piloto segue `docs/product/PRIVACY-RETENTION.md`.

Defaults aprovados do primeiro MVP:

- fotos, áudios e documentos brutos: 30 dias após encerramento da oportunidade;
- mensagens e transcrições: 90 dias após encerramento;
- memória comercial estruturada: 12 meses desde a última atividade;
- logs técnicos comuns: 30 dias;
- auditoria comercial crítica: 12 meses;
- registro de incidente: prazo regulatório aplicável.

## 7. Critério de entrada no piloto real

A fase de definição já terminou. O caminho atual é:

```text
implementação e Evals verdes
→ ambiente controlado pronto
→ ativar provedores no último gate
→ smoke real ponta a ponta
→ nenhuma falha crítica conhecida
→ autorização explícita do piloto
→ conectar o número real da Robinson & Robinson
→ piloto real
→ aprendizado do piloto
→ expansão
```

Este documento é o índice operacional do piloto. Regras detalhadas continuam nos documentos especializados referenciados acima.

## 8. Checklist de entrada em funcionamento

O estado detalhado dos bloqueios funcionais, técnicos e operacionais está em `docs/GO-LIVE-CHECKLIST.md`.
