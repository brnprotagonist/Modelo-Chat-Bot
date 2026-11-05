# Contexto comercial no teste com IA — Issue #280 / PR #281

## Pedido do proprietário em 28/10/2026

O interessado já explicou que presta consultoria de segurança do trabalho, recebe pedidos de treinamentos nas empresas e perde tempo conversando com interessados que não fecham. Pediu preço e respondeu que atende cerca de 50 clientes por mês. O atendimento deve aproveitar esses fatos para a proposta, sem voltar a perguntar como ele imagina a solução ou o que precisa resolver.

## Correção

- Histórico completo recebido continua no Context Pack, sem chamada de IA para resumo ou classificação adicional.
- Quando a mensagem atual contém apenas número ou termos comuns sem assunto próprio, a seleção também considera até seis mensagens recentes do cliente. Isso preserva segmento, necessidade e pedido de proposta em respostas curtas, inclusive “50” e “cerca de 50 clientes por mês”, sem resumo pago. Mensagens com assunto próprio, perguntas comerciais explícitas e troca de Playbook priorizam o assunto atual. Dentro do teto existente, a seção correspondente à intenção comercial tem prioridade sobre coincidências genéricas de palavras.
- As instruções da Eve e do adapter direto pedem que uma resposta curta complemente o histórico, que fatos declarados alimentem `facts_learned`/`opportunity_updates` e que solução sugerida não seja registrada como fato confirmado.
- Perguntar somente um dado ainda ausente exigido pelo Playbook. Com o mínimo completo, propor `REQUEST_QUOTE` ou `HANDOFF` conforme as regras aprovadas. Não há fechamento automático nem preço inventado.
- Teste isolado continua sem criar orçamento, mensagem externa ou alteração comercial real. O atendimento normal aproveita os campos estruturados no fluxo existente.

## Economia

Uma chamada por envio explícito. Sem segunda IA, loops de ferramentas, sumarização paga ou retry automático. Eve mantém ferramentas desativadas e limite de uma inferência bem-sucedida por sessão efêmera. O adapter direto agora usa `maxRetries: 0`, comprovado contra um endpoint local que retorna HTTP 503.

O teto existente de cinco seções relevantes, além dos fundamentos, permanece. Nenhuma seção de preço/orçamento foi adicionada aos fundamentos permanentes após a revisão independente. O recorte pode mudar de tamanho conforme o assunto; não se promete um percentual de economia sem medição de cobrança.

## Provas

A regressão com o Playbook de demonstração falhou antes da correção porque a seção de preço/proposta desaparecia após “cerca de 50 clientes por mês”. As variantes numérica e textual devem preservar a regra de proposta, enquanto uma nova pergunta sobre garantia continua sem carregar o orçamento antigo. Os testes também cobrem fontes autorizadas, isolamento de contexto, Eve e requisição única em falha do adapter direto.

O smoke `scripts/smoke-sales-context.ts` reproduz o histórico sintético em uma única chamada explícita. Exige encaminhamento para proposta/humano, ausência de nova pergunta e fatos estruturados sobre segmento, dor e volume. Não usa banco nem sender externo.

Versão final: 32 testes focados, typecheck, lint, preflight, formatação e sintaxe Python aprovados. Smoke real do comportamento executado na Eve candidata isolada em `127.0.0.1:3003`: DeepSeek vigente, uma chamada, `HANDOFF`, fatos de segmento/dor/50 preservados, nenhuma pergunta nova e nenhum envio externo. A candidata inicial também consumiu uma chamada real antes do refinamento do seletor; até este registro: duas chamadas pagas, sem Luna ou transcrição. Tokens/custo faturado não foram medidos. Revisão independente levou à remoção da proposta inicial de carregar toda política de orçamento permanentemente e acrescentou a regressão de troca de assunto depois de várias perguntas comerciais. A versão final limita a recuperação histórica a mensagens sem assunto próprio.

A execução local integral inicial teve 322 testes aprovados e um timeout de logging. O teste de logging passou isoladamente depois. Evals dessa execução cruzaram a edição do seletor e não contam como evidência da versão final.

Conclusão: CI integral do artefato `758e6d0` aprovada com 325 testes, 37 evals e 69 E2E, revisão independente sem achados novos e último smoke real aprovado com uma chamada no artefato final. Total da tarefa: três chamadas pagas, sem retries de validação automáticos. Publicado às 14h13 de Brasília, com backup restaurado e serviços/endpoints internos saudáveis. [Evidências operacionais](../audits/2026-10-28-sales-context-production.md).
