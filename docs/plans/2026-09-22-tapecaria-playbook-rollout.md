# Rollout do Playbook da Robinson & Robinson

Data: 22/09/2026
Issue: #143
Status: plano de implementação

## Decisão principal

A Robinson & Robinson não terá um agente ou código próprio. O Motor Pulso permanece compartilhado. A especialização acontece por tenant, versão ativa do Playbook, fontes autorizadas, memória e estado comercial.

O Playbook aprovado é o `docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md` v0.4. Mudanças futuras geram uma nova versão imutável.

## O que já existe e não deve ser refeito

- publicação e ativação de `playbook_versions` por tenant;
- associação de número Meta a tenant;
- Context Pack com Playbook ativo, mensagens, memória, mídia e orçamento;
- worker comercial e decisão estruturada;
- estados `AI_ACTIVE` e `HUMAN_ACTIVE`;
- Solicitação de Orçamento e aprovação humana;
- verificação humana de pagamento;
- qualificação, Next Best Action e oportunidades;
- Client Evals carregados pelo runtime;
- isolamento de tenant no banco.

## Gaps confirmados

### Conteúdo das fontes secundárias

O bootstrap atual publica `PLAYBOOK.md` como `content_markdown` e registra `CATALOG-REFERENCE-SET.md` em `source_refs`. O Context Pack pode autorizar o catálogo, mas não injeta automaticamente o conteúdo curado dessa fonte no modelo.

A primeira implementação deve usar a menor solução possível: publicar um snapshot aprovado que inclua o conteúdo necessário do Playbook e das referências curadas no campo já existente `content_markdown`. Não adicionar RAG, busca web ou lógica específica por cliente.

Se a versão `0.4` já estiver publicada com conteúdo diferente, não mutá-la. Publicar nova versão aprovada.

### Client Evals comportamentais

`apps/api/tests/client-eval-runtime.test.ts` comprova que os cenários passam pelo webhook, worker e Context Pack reais, mas usa uma `safeDecision` determinística. Isso não valida integralmente `expected` e `forbidden` do arquivo de cenários.

O rollout deve completar as fixtures de orçamento, pagamento, permissões, mídia e estados comerciais e executar os cenários conversacionais contra o modelo/prompt que será usado no piloto. O runner existente deve ser reutilizado.

## Etapas do rollout

1. Auditar o ambiente real antes de escrever ou publicar qualquer configuração. Conferir SHA implantado, migrations, tenant da Robinson & Robinson, membership do proprietário, número Meta, Playbook ativo, worker, modelo, mídia e notificações.
2. Preparar a versão do Playbook que o runtime realmente receberá. O conteúdo deve incluir apenas fontes aprovadas e manter orçamento, desconto, parcelas, prazos e condições dependentes de decisão humana.
3. Publicar a versão no tenant correto e ativá-la usando as capacidades genéricas existentes. Não criar caminhos especiais para a Tapeçaria.
4. Validar os Client Evals críticos com o Motor real e com o modelo/prompt do piloto. Falha em cenário crítico bloqueia o rollout.
5. Executar teste de isolamento com pelo menos dois tenants para confirmar que Playbook, fontes, contatos, orçamentos e ações não atravessam tenants.
6. Fazer smoke controlado no WhatsApp real cobrindo descoberta, foto/áudio, recomendação de material, pedido de preço, aprovação humana, comprovante, takeover humano e devolução explícita ao bot.
7. Registrar SHA, versão ativa do Playbook, modelo, resultado dos evals e evidências do smoke test antes de considerar o piloto liberado.

## Regras específicas da Tapeçaria que precisam sobreviver ao runtime

- nenhum preço ou estimativa automática;
- orçamento prévio e valor final somente após aprovação humana;
- validade padrão de orçamento de 7 dias, respeitando escopo;
- mudança relevante de escopo exige nova aprovação;
- desconto e parcelamento dependem de humano;
- comprovante não confirma pagamento sozinho;
- `WON` somente após confirmação autorizada;
- pedido explícito de humano ativa handoff;
- durante `HUMAN_ACTIVE`, a IA fica silenciosa;
- recomendações de materiais usam somente referências aprovadas e não prometem estoque, preço ou resultado absoluto;
- perguntas de diagnóstico são feitas em blocos curtos, sem interrogatório completo de uma vez.

## Validação mínima

- lint e typecheck verdes;
- `pnpm evals` em banco isolado;
- Client Evals críticos sem skips e com expected/forbidden realmente verificados;
- testes de orçamento, pagamento, handoff e tenant isolation verdes;
- smoke real do WhatsApp documentado;
- nenhuma alteração não relacionada no diff.

## Observação da revisão Astra

A revisão Astra de 22/09/2026 chegou à mesma conclusão: a tarefa é predominantemente ativação/configuração do tenant. A execução atingiu o limite de uso depois de produzir a análise, então o handoff foi registrado como `unavailable`, sem implementação automática.
