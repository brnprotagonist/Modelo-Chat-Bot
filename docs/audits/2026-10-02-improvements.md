# Melhorias após a auditoria de 02/10/2026

Atualizado em **03/10/2026**. Pacote concluído e validado na branch `fix/audit-hardening`, sobre `2667a53`, publicado com autorização explícita na release `20261003-c9a7d42`. [Registro da publicação e verificações externas](2026-10-03-production-deploy.md). A alteração anterior de continuidade em `AGENTS.md` foi preservada.

Referências: [auditoria original](2026-10-02-project-review.md), [plano de execução](../superpowers/plans/2026-10-02-audit-hardening.md), [estado operacional](../CURRENT-STATE.md).

## Mudanças implementadas

| Área                | Resultado esperado e coberto por regressão                                                                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Privacidade         | Exclusão aguarda transporte humano ativo; contato anonimizado não permite novo envio; confirmação tardia conserva apenas metadados, sem recolocar o texto apagado.                                                                                 |
| Permissões          | Desativação/reativação funciona com RLS sem bypass; MEMBER não altera os próprios privilégios; OWNER e fronteiras entre tenants permanecem protegidos. Migration `0020`.                                                                           |
| Decisões comerciais | Oportunidade, pendência e orçamento são aplicados na mesma transação, condicionada à geração/claim vigente e ao controle da conversa. Uma decisão vencida não modifica esses dados.                                                                |
| Notificações        | Tentativa `SENDING` abandonada torna-se `UNCERTAIN`; não há reenvio automático da mesma sequência. Lembretes regulares seguem a cadência existente. Migration `0021`.                                                                              |
| Painel              | Menu de conta e saída, busca de conversas, navegação pelo sino, rótulos claros e remoção do botão de anexo sem função. Requisições periódicas evitam sobreposição e respostas antigas não substituem dados mais recentes.                          |
| Testes              | Fixtures respeitam os filtros atuais de linguagem e o fallback determinístico; aplicações de teste encerram workers mesmo em falha. Identidades e fila de notificações possuem isolamento entre suítes.                                            |
| Ferramentas         | Runner de evals invoca Node diretamente e normaliza caminhos no Windows; comando Eve aceita argumento portátil. pnpm fixado no contrato existente `11.22.0`; LF definido em `.gitattributes`.                                                      |
| Operação            | Proxy do painel aponta por padrão para OCI; exemplo de ambiente alinhado ao runtime atual, com worker desligado por padrão. Runbook separa release, rollback de aplicação e restore de banco. Checklist distingue teste controlado de aceite real. |

## Verificação

Resultados já obtidos em PostgreSQL 18 descartável, sem chamadas pagas de IA:

- **255 testes passaram**, 39 arquivos, zero falhas e zero skips; execução final de `pnpm test` em 03/10/2026, após a correção de lock.
- Verificação de release: **23 migrations** aplicadas e banco pronto.
- Backup/restore local: **25 tabelas** verificadas; destino vazio e separado da origem.
- **10 Core Evals e 27 Client Evals passaram**, sem falhas, pelo runner corrigido no Windows. São probes determinísticos, sem inferência paga.
- **45 testes E2E passaram**, incluindo desktop/mobile, rolagem, polling, busca, menu, pendências e fluxo de saída. Build do painel executado pelo Playwright.
- Lint, formatação e preflight passaram; checagem de tipos incluindo build Eve passou.
- Audit com pnpm 11.22.0: **zero alertas críticos, altos ou moderados; um alerta baixo** após atualização do lockfile.

Fastify foi atualizado para 5.12.5 e dependências transitivas vulneráveis receberam versões corrigidas de fast-uri, undici e brace-expansion. O alerta baixo restante é o [servidor de desenvolvimento do esbuild no Windows](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr), em esbuild 0.27.7 trazido pelo Vite. A correção é 0.28.1; a troca fica pendente de atualização compatível do consumidor ou validação dedicada do salto de versão. Não declarar a árvore livre de vulnerabilidades. O app usa Vite, e não foi demonstrada exploração desse caminho de servidor esbuild na aplicação.

O roteiro [LOCAL-VALIDATION.md](../engineering/LOCAL-VALIDATION.md) permite repetir os checks com bancos locais separados. O [runbook](../../ops/RUNBOOK.md) descreve os procedimentos do ambiente operacional.

Limite do E2E de logout: o provedor de autenticação falso não implementa `sign-out`; o teste intercepta esse endpoint e confirma o POST e a limpeza da UI. A invalidação real da sessão no Neon deve ser confirmada no smoke controlado, inclusive após recarregar a página. Isso não foi validado contra o serviço externo nesta execução.

## Revisão independente e fechamento

A revisão do backend confirmou a consistência dos caminhos de privacidade, RLS e recuperação de notificações e apontou dois casos adicionais:

- **Ordem dos locks:** reproduzida a retenção do lock da oportunidade enquanto `markOpportunityLost` aguardava a conversa, formando inversão com o worker. Corrigido para bloquear a conversa primeiro. Regressão PostgreSQL falhou antes da correção e passou depois; testa disputa real por lock, sem mock.
- **Decisão já aplicada versus resposta ainda não enviada:** a transação valida geração/claim ao persistir os efeitos; `beginSalesSend` faz nova validação antes do transporte. Se uma mensagem nova chega entre esses pontos, a resposta antiga é bloqueada. Não se apagam retroativamente os fatos e a solicitação interna que foram registrados quando a geração era válida. Isso preserva o resumo comercial previsto em `SALES-ENGINE.md` §13.9; uma solicitação `PENDING` não é um orçamento apresentado. Teste adicional confirma zero envio e zero orçamento apresentado nesse interleaving. A sugestão de acoplar reserva de envio à qualificação não foi adotada: mudaria essa fronteira e reduziria a oportunidade de bloquear uma resposta superada.

Os testes desses dois casos e a suíte completa final passaram em 03/10 após a correção de lock. Os 37 evals e 45 E2E foram executados em 02/10; a última mudança de backend foi coberta novamente pela suíte completa em 03/10.

## Trabalho que continua pendente

1. **Smoke após publicação:** release e migrations publicadas em 03/10 com autorização; integração da branch na linha principal continua separada. Validar a jornada real WhatsApp/painel na release registrada em `CURRENT-STATE.md`.
2. **Cliente real:** confirmar Playbook e regras comerciais com o proprietário, convite/login, número/WABA corretos, política de privacidade, treinamento e aceite datado. Checklist e issues #80/#143/#201 continuam sendo a referência.
3. **Operação externa:** exercício atualizado de recuperação no Neon; alertas com limiar, destinatário e teste real; verificação de rollback compatível com as migrations da candidata. Restore local não comprova esses itens.
4. **Qualidade e custo:** completar medição por versão de Playbook/modelo, rejeições/fallbacks, tokens/custo e amostra de qualidade. Fazer evals autorizados no runtime real antes de trocar modelo ou comportamento; probes determinísticos não substituem isso.
5. **Volume e manutenção:** medir carga, paginar listas/histórico e separar módulos grandes onde o benefício estiver demonstrado. A correção de concorrência do polling não elimina todas as consultas de telas inativas nem resolve paginação.

Nenhum aceite de cliente, mensagem real ou resultado de modelo pago foi presumido a partir dos testes locais. A publicação posterior possui evidência separada no registro de deploy.
