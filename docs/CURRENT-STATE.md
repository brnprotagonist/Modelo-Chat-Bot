# Estado atual da Pulso

Atualizado em: **24/09/2026**.

Este arquivo responde à pergunta "o que vale agora?". Atualize-o quando runtime, modelo, ambiente controlado, Playbook ativo ou prioridade de produto mudarem.

## Precedência de fontes

Para evitar que uma pesquisa ou rollout antigo volte a virar instrução atual:

1. `AGENTS.md` define como trabalhar no repositório.
2. `CONTEXT.md` define os termos do domínio.
3. **Este arquivo** define o estado operacional atual.
4. `docs/product/` define contratos atuais do Motor e do produto.
5. O Playbook ativo define fatos, linguagem, serviços, políticas e limites do tenant.
6. `docs/specs/` e `docs/engineering/` valem quando não contradizem os itens acima.
7. `docs/research/`, `docs/audits/`, `docs/plans/` e `docs/superpowers/` são evidência/histórico datado. Não são autoridade operacional atual.

A Issue atual continua sendo a autoridade para requisitos e critérios de aceitação da tarefa em execução.

## Conceito de produto vigente

A Pulso é um **vendedor virtual especializado em WhatsApp**.

O atendimento deve parecer uma conversa comercial boa de WhatsApp:

- humano, simpático e próximo;
- curto e fácil de ler;
- carismático sem exagero;
- uma pergunta principal por vez quando uma pergunta for necessária;
- reage ao que a pessoa disse antes de partir para coleta de dados;
- no começo da descoberta, prefere perguntas abertas que deixem o cliente explicar a necessidade, sem oferecer um menu de diagnóstico cedo demais;
- quando duas perguntas forem o mesmo passo de descoberta, pode usar duas perguntas curtas com `?`, como quantidade + o que será feito; não usa `;` ou `:` para emendar perguntas;
- vende e conduz, mas não parece formulário, FAQ ou central de atendimento;
- pode usar emoji de forma leve e contextual, sem colocar emoji por obrigação;
- usa uma bolha quando a fala é simples e normalmente divide reação/explicação + pergunta em duas bolhas curtas;
- não usa travessão com o cliente e evita vários pontos finais na mesma bolha ou ponto no fim de toda mensagem por hábito;
- não despeja catálogo, serviços ou apresentação institucional em uma saudação simples;
- não finge ser uma pessoa real. Transparência sobre ser assistente virtual continua válida quando a identificação for relevante.

Segurança comercial não muda com o tom: o agente nunca ganha autoridade para inventar preço, desconto, parcelamento, prazo, disponibilidade, garantia, confirmação de pagamento ou decisão de handoff.

## Runtime atual

- Canal: Meta WhatsApp Business Platform / Cloud API.
- Backend/webhook: Railway, serviço `@pulso/api`.
- Banco: PostgreSQL no Neon, multi-tenant.
- Identidade administrativa: Neon Managed Better Auth.
- Painel/landing: Cloudflare Pages.
- Painel ADM canônico: `https://pulsoadm.pages.dev`, deployment `ba92ea80-6040-46f5-9ea5-e67890dacb4d` no commit `02fac6518d08306088d8b9995168f2311efa9390`; inclui takeover junto ao composer, resumo curto de até três fatos, histórico com as 100 mensagens mais recentes e atualização contínua de conversas/pendências da issue #174.
- Mídia bruta: object storage S3 privado; Backblaze B2 é o padrão do ambiente controlado.
- Sales Brain: **runtime direto de uma geração estruturada por turno normal**, usando `responses.parse` com `SalesTurnDecision`.
- Gateway de IA: Vercel AI Gateway.
- Modelo operacional atual: **`deepseek/deepseek-v4.1-flash`**.
- Eve 0.64.0 permanece no código somente para experimento controlado/rollback técnico e exige `ALLOW_AGENTIC_SALES_RUNTIME=1`; `SALES_AGENT_RUNTIME=eve` sozinho não o ativa.
- Reparo de estilo comum é determinístico no backend e não dispara uma segunda geração paga; schema/safety inválido é rejeitado sem retry de IA.

O runtime direto recebe o Context Pack atual e devolve uma `SalesTurnDecision` estruturada. Memória, oportunidade, autorização, preço, pagamento, handoff e estado durável continuam no backend Pulso.

## Ambiente controlado atual

O número controlado da Pulso está sendo usado para testar a experiência da Robinson & Robinson antes de conectar o número real do cliente.

- tenant: `pulso-controlled-test`;
- estado: `ACTIVE` no último smoke registrado;
- worker: ativo no teste controlado;
- Playbook ativo: `0.4-robinson-test-20260922`;
- allowlist controlada permanece obrigatória para os testes;
- durante a validação de primeiro atendimento da issue #159, `SALES_TEST_FIRST_CONTACT_SINCE=2026-09-23T13:00:54.000Z` está ligado temporariamente: somente contatos allowlisted deixam de receber nome, memória, resumo, quote e histórico anteriores ao timestamp no Context Pack; desde a issue #184, o mesmo recorte também reinicia o escopo persistido da oportunidade (fatos, updates, sinais e objeção derivada) quando a oportunidade aberta começou antes do corte, sem apagar o histórico bruto ou a memória comercial preservada;
- o guard da issue #165 está ativo: se uma mensagem ou mídia nova avança a geração enquanto a IA ainda decide, a decisão antiga não pode mais ser salva nem iniciar envio;
- deployment backend validado em produção: `6463f60c-c77b-432e-afcb-5567d39327b1` no commit `a2de70364fd30bbdaa34e2cda96f7440b134870c`; status `SUCCESS`, `/health` e `/readiness` em HTTP 200, sem HTTP 5xx observado no smoke pós-deploy. A issue #174 removeu a dependência de `commercial_stage === QUOTE_READY`, e a issue #184 impede que fatos de oportunidades anteriores ao recorte ativo voltem a contaminar o resumo e o snapshot do orçamento.
- o ambiente ainda carrega `SALES_AGENT_RUNTIME=eve` historicamente, mas `ALLOW_AGENTIC_SALES_RUNTIME` não está habilitado; o log de startup confirma fallback para `direct one-call sales runtime`.
- a Solicitação de Orçamento recuperada na issue #174 foi limpa retroativamente após a issue #184, sem chamada de IA: o snapshot pendente `eb5cb2a8-df3e-45a2-af3c-8757de235fe1` agora contém apenas fatos do atendimento atual da tapeçaria (`peca`, `servico_desejado`, `localizacao`, `foto_enviada`, `etapa_atual`) e mantém a pendência acionável aberta.

Isso **não** significa que o número real da Robinson & Robinson já entrou no piloto. A ativação do tenant/número real continua acompanhada pelas issues de rollout e pelo checklist de go-live.

## O que já não é verdade

As afirmações abaixo aparecem em documentos históricos, mas não descrevem o sistema atual:

- "Eve é o Sales Brain atual de produção";
- "GPT-5.6 Luna é o modelo atual de produção";
- "os provedores de IA ainda não foram ativados";
- "o worker controlado permanece desligado em todos os testes";
- "Cloudflare R2 é o storage atual de mídia".

Quando essas frases aparecerem em pesquisa, audit, plano, PR antigo ou registro de smoke, leia-as como estado da data daquele documento.

## Prioridades atuais

1. **#143 — Robinson real:** concluir o rollout no tenant/número corretos quando a qualidade e o custo da conversa estiverem aprovados no teste controlado.
2. Manter o perfil de custo da issue #180: uma geração comercial por turno normal, sem reativar Eve sem experimento explicitamente aprovado.
3. Dívidas de engenharia abertas (#134–#138) continuam no backlog e não devem se misturar ao ajuste de personalidade sem necessidade.
4. #80 continua como checklist humano para o piloto real; partes de preparação que descrevem worker desligado são etapas datadas/procedurais, não o estado do ambiente controlado de hoje.

## Regra para futuras mudanças

Antes de adicionar nova regra ao prompt, pergunte:

1. É um comportamento global do vendedor ou um fato do tenant?
2. Já existe uma regra equivalente no Motor, Eve ou Playbook?
3. O problema é realmente falta de instrução ou é contexto antigo/conflitante?
4. Existe um eval real que falha hoje e passará com a mudança?

Evite corrigir uma resposta ruim empilhando exceções. Prefira remover conflito, encurtar contexto e testar o comportamento observável.
