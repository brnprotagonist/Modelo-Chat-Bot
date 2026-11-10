# Spec oficial — Pulso MVP / piloto Robinson & Robinson

> **Baseline aprovada em 28/08/2026:** esta spec preserva a arquitetura aprovada naquele gate. Evoluções posteriores de runtime/modelo, incluindo Eve, estão no project-wiki, como o registro do wiki PM-20261110-a6063027 (Eve econômica com DeepSeek substitui o Luna) e o registro do wiki PM-20261110-ba4257f4 (Release ativa é 20261109-audit-ops-311); elas não reabrem as regras de produto desta spec.

Data: 28/08/2026
Status: **APROVADA PARA VIRAR TICKETS — Product Definition Gate aprovado**

## Problem Statement

Pequenas empresas que vendem pelo WhatsApp perdem velocidade, consistência e oportunidades porque o proprietário ou a equipe não conseguem responder, qualificar, orientar, orçar e acompanhar todos os contatos em tempo hábil. A Robinson & Robinson é o primeiro piloto real desse problema: o atendimento precisa continuar rápido e natural 24/7, mas preço, condições comerciais, pagamento, garantia e takeover humano continuam sob controle de pessoas autorizadas.

O produto precisa entregar um vendedor virtual reutilizável por tenant, especializado por Playbook Comercial, sem transformar o MVP em CRM genérico, plataforma de automação de marketing ou conjunto de bots customizados por cliente. O sistema também precisa impedir que automação acelere erros: dados não podem atravessar tenants, a IA não pode inventar fatos/preços, comprovante não pode virar pagamento confirmado sozinho e `HUMAN_ACTIVE` precisa realmente silenciar a IA.

## Solution

Construir o primeiro MVP funcional da Pulso como um monólito modular TypeScript com um backend compartilhado no Railway, PostgreSQL multi-tenant no Neon e painel web responsivo no Cloudflare Pages. O canal comercial é exclusivamente a WhatsApp Business Platform / Cloud API oficial da Meta.

O backend recebe e persiste eventos do WhatsApp de forma idempotente, resolve o tenant pela integração configurada, processa cada conversa serialmente, monta um Context Pack com Playbook e memória autorizados, solicita ao modelo OpenAI uma `SalesTurnDecision` estruturada, valida deterministicamente a decisão e só então executa ações permitidas e envia a resposta.

O Painel ADM é a fonte de verdade para ações humanas sensíveis: takeover, orçamento, pagamento, equipe/permissões, `LOST` e consulta de estado. A Robinson & Robinson inicia com Daniel Prado como único proprietário; novas pessoas entram depois com permissões granulares. O Playbook v0.4 aprovado em 28/08/2026 é a primeira versão ativa; alterações futuras solicitadas por Daniel geram nova versão publicada pela Pulso.

O piloto só entra em go-live depois de testes automatizados, Core Evals, Client Evals, testes visuais/responsivos e smoke test real do canal comprovarem o fluxo completo e ausência de falhas críticas conhecidas.

## User Stories

1. Como cliente da Robinson & Robinson, quero receber resposta rápida no WhatsApp, para não depender do horário em que o proprietário consegue abrir a conversa.
2. Como cliente, quero conversar em linguagem natural, para não precisar navegar por menus rígidos.
3. Como cliente, quero que o assistente se identifique como virtual, para saber com quem estou falando.
4. Como cliente, quero explicar minha necessidade por texto, para iniciar o atendimento da forma mais simples possível.
5. Como cliente, quero enviar fotos, para que o atendimento entenda melhor a peça e o problema.
6. Como cliente, quero enviar áudio, para explicar o serviço sem precisar digitar tudo.
7. Como cliente, quero enviar documentos quando fizer sentido, para compartilhar informações relevantes ao atendimento.
8. Como cliente, quero receber perguntas apenas quando faltarem dados úteis, para que o atendimento não vire interrogatório.
9. Como cliente, quero receber orientação de materiais baseada no que a tapeçaria realmente trabalha, para não receber recomendação inventada.
10. Como cliente, quero saber quando uma informação precisa ser confirmada por uma pessoa, para não interpretar uma hipótese como certeza.
11. Como cliente, quero pedir preço cedo na conversa sem ser enrolado, para entender rapidamente o que falta para chegar ao orçamento.
12. Como cliente, quero que a IA colete o mínimo necessário antes de pedir um orçamento humano, para reduzir idas e voltas.
13. Como cliente, quero receber apenas valores aprovados por uma pessoa autorizada, para confiar no orçamento apresentado.
14. Como cliente, quero saber quando o valor é uma estimativa e quando é final, para entender o nível de confirmação da proposta.
15. Como cliente, quero que um orçamento vencido ou com escopo alterado seja revalidado, para não receber preço antigo como vigente.
16. Como cliente, quero que descontos e condições especiais só sejam informados depois de aprovação, para evitar promessa que a empresa não cumprirá.
17. Como cliente, quero poder pedir atendimento humano, para que situações especiais não fiquem presas à automação.
18. Como cliente, quero que a IA pare de responder quando uma pessoa assumir a conversa, para não receber mensagens conflitantes.
19. Como cliente, quero receber instruções de Pix somente quando houver condição aprovada, para pagar de forma correta.
20. Como cliente, quero enviar comprovante sem o sistema declarar automaticamente que paguei, para evitar confirmação financeira falsa.
21. Como cliente, quero que divergência ou pagamento não localizado seja tratado com transparência, para saber qual é o próximo passo.
22. Como cliente, quero que após o pagamento confirmado o atendimento passe para a equipe humana, para continuar com entrega, retirada e pós-venda.
23. Como cliente, quero que reclamações/garantia sejam coletadas e encaminhadas sem a IA admitir culpa ou prometer cobertura, para receber análise adequada.
24. Como Daniel, quero autenticar no painel e enxergar somente a Robinson & Robinson, para garantir isolamento da empresa.
25. Como Daniel, quero ver pendências importantes logo na tela `Hoje`, para agir sem procurar em várias telas.
26. Como Daniel, quero ver orçamentos aguardando decisão, para responder rapidamente quando a IA precisar de preço.
27. Como Daniel, quero ver pagamentos aguardando verificação, para não deixar cliente bloqueado depois de enviar comprovante.
28. Como Daniel, quero ver pedidos de atendimento humano, para assumir conversas quando necessário.
29. Como Daniel, quero ver leads quentes sem próximo passo, para priorizar oportunidades reais.
30. Como Daniel, quero abrir uma conversa e ver mensagens, mídias e resumo comercial, para entender o contexto antes de agir.
31. Como Daniel, quero ver temperatura, sinais, motivo e Next Best Action, para saber por que uma oportunidade está sendo priorizada.
32. Como Daniel, quero assumir uma conversa com uma ação explícita, para impedir respostas concorrentes da IA.
33. Como Daniel, quero devolver uma conversa para a IA quando permitido, para retomar automação sem palavra secreta ou ambiguidade.
34. Como Daniel, quero informar valor e condições dentro da Solicitação de Orçamento correta, para não misturar clientes.
35. Como Daniel, quero enviar o orçamento e deixar a IA continuar a venda, para minimizar trabalho manual.
36. Como Daniel, quero poder assumir a conversa em vez de devolver para a IA, para conduzir negociações especiais pessoalmente.
37. Como Daniel, quero confirmar, apontar divergência ou marcar pagamento como não localizado, para controlar o fechamento financeiro.
38. Como Daniel, quero que `PAYMENT_CONFIRMED` atualize `WON`, Cliente e `HUMAN_ACTIVE` exatamente uma vez, para manter o funil correto.
39. Como Daniel, quero marcar uma oportunidade como `LOST` com motivo obrigatório, para medir perdas reais sem a IA encerrar venda sozinha.
40. Como Daniel, quero ver oportunidades em um board simples, para acompanhar o funil sem um CRM genérico.
41. Como Daniel, quero abrir o histórico de um Cliente, para entender compras anteriores sem reutilizar preço antigo automaticamente.
42. Como Daniel, quero iniciar uma nova oportunidade para um Cliente existente, para separar uma nova necessidade do negócio anterior.
43. Como Daniel, quero ver métricas do período com dados reais, para avaliar se o bot está ajudando a vender.
44. Como Daniel, quero ver `QUOTE_TO_WON_RATE`, tempo até Quote Ready, pagamentos pendentes e handoffs, para identificar gargalos operacionais.
45. Como Daniel, quero que tendências permaneçam vazias quando ainda não houver histórico, para não tomar decisão com números inventados.
46. Como Daniel, quero escolher tema claro, escuro ou automático, para usar o painel com conforto no dispositivo que estiver usando.
47. Como Daniel, quero usar as mesmas funções no celular e no desktop, para não perder capacidade quando estiver fora da empresa.
48. Como Daniel, quero adicionar integrantes depois do piloto inicial, para dividir a operação quando necessário.
49. Como Daniel, quero conceder permissões separadas para chat, pagamentos, visualização/aprovação de orçamento e gestão de equipe, para limitar cada pessoa ao necessário.
50. Como Daniel, quero que uma revogação de permissão tenha efeito imediato, para impedir ação sensível depois da retirada de acesso.
51. Como Daniel, quero delegar `GERENCIAR_EQUIPE` sem transferir propriedade, para permitir administração da equipe sem perder controle da conta.
52. Como Daniel, quero ver versão ativa do Playbook e fontes aprovadas, para saber qual conhecimento está orientando o bot.
53. Como Daniel, quero solicitar alteração do Playbook, para corrigir alguma regra depois do piloto sem editar prompt diretamente.
54. Como operador Pulso, quero publicar uma nova versão validada do Playbook sem sobrescrever a anterior, para manter histórico e rollback seguro.
55. Como operador Pulso, quero pausar a IA em incidente, para interromper dano antes de recuperar conveniência.
56. Como operador Pulso, quero correlacionar webhook, conversa, tenant e ações críticas sem logar conteúdo sensível desnecessário, para investigar falhas com privacidade.
57. Como operador Pulso, quero que mensagens/eventos repetidos da Meta sejam idempotentes, para não duplicar respostas, orçamento ou receita.
58. Como operador Pulso, quero que processamento de uma conversa seja serializado, para impedir duas rodadas alterando o mesmo estado simultaneamente.
59. Como operador Pulso, quero testar isolamento entre tenants por leitura e escrita, para provar que nenhuma empresa acessa dados de outra.
60. Como operador Pulso, quero executar Core Evals e Client Evals pelo mesmo runtime do agente, para evitar uma suíte paralela que não representa produção.
61. Como operador Pulso, quero executar smoke test com número real/de teste da Meta antes do go-live, para provar o caminho completo fora de mocks.
62. Como operador Pulso, quero aplicar retenção por classe de dado, para cumprir a política aprovada sem manter mídia/mensagens indefinidamente.
63. Como operador Pulso, quero validar ao menos uma restauração de backup antes do piloto, para saber que o backup realmente é recuperável.
64. Como operador Pulso, quero publicar backend e painel separadamente do go-live, para poder validar ambiente sem liberar o bot aos clientes.

## Implementation Decisions

### Arquitetura e workspace

- O MVP será um **monólito modular TypeScript**, não microservices.
- O workspace usa **pnpm**, Node.js 24 e TypeScript, aproveitando o formato já iniciado na fundação histórica quando ele continuar compatível com esta spec.
- A parte reutilizável da fundação antiga é somente o bootstrap técnico simples: workspace, Fastify, TypeScript, Vitest e contratos. Decisões antigas de Supabase/VPS não são carregadas.
- O backend fica em `apps/api`, executado no Railway.
- O painel fica em `apps/web` como SPA **React + Vite**, publicada no Cloudflare Pages. Não haverá SSR no MVP.
- Contratos de entrada/saída em fronteiras de confiança usam Zod. Não haverá geração de SDK interna nem camada RPC própria.
- Não haverá microservices, broker externo, Redis, vector database, framework multiagente ou provider abstraction de IA no primeiro MVP.

### Persistência e tenant isolation

- Neon PostgreSQL é a única fonte persistente de verdade do MVP.
- O projeto começa com migrations SQL versionadas e um driver PostgreSQL pequeno, **sem ORM**. Adicionar ORM só se consultas reais provarem que SQL direto se tornou o gargalo de manutenção.
- Entidades comerciais carregam `tenant_id` e usam constraints/foreign keys que impeçam associação cruzada.
- Tabelas de negócio protegidas usam PostgreSQL RLS como segunda barreira de tenant isolation; o backend continua obrigado a resolver e validar o tenant antes de cada operação.
- O tenant do painel é resolvido pela identidade autenticada + membership; `tenant_id` vindo do navegador nunca é prova de autorização.
- O tenant do WhatsApp é resolvido pela integração/Phone Number ID configurado; payload do cliente nunca escolhe tenant.
- Ações críticas registram auditoria mínima: tenant, identidade, ação, alvo, horário e correlation ID quando aplicável.

### Autenticação e autorização

- A autenticação administrativa usa Neon Managed Better Auth pela integração oficial vigente no momento da implementação.
- A identidade do provedor fica separada das regras do domínio; o sistema mapeia o subject autenticado para membership e permissões.
- O primeiro seed operacional cria Daniel como proprietário da Robinson & Robinson; segredos/credenciais não entram no repositório.
- Permissões obrigatórias: `ASSUMIR_CHAT`, `APROVAR_PAGAMENTOS`, `VISUALIZAR_ORCAMENTOS`, `APROVAR_REJEITAR_ORCAMENTOS`, `GERENCIAR_EQUIPE`.
- Toda ação sensível revalida permissão no backend no momento da execução. Estado visual antigo do frontend nunca autoriza ação.
- `GERENCIAR_EQUIPE` não pode remover, substituir ou rebaixar o proprietário.

### WhatsApp e processamento assíncrono

- O canal é exclusivamente a Meta WhatsApp Cloud API oficial.
- O webhook implementa verificação de configuração e validação de autenticidade/assinatura conforme o contrato oficial vigente.
- Eventos/mensagens externas são deduplicados por identificadores Meta persistidos com constraint única.
- O webhook **persiste antes de processar** e responde rápido à Meta.
- Não será adicionada fila externa. Um job/outbox persistido em PostgreSQL alimenta um worker no mesmo processo/backend; isso preserva retries e recuperação após restart sem Redis/RabbitMQ.
- Cada conversa é processada serialmente com lock coordenado pelo PostgreSQL, evitando duas rodadas de IA concorrentes mesmo se houver mais de uma instância.
- Status de envio da Meta atualizam a mensagem existente; retry não cria nova mensagem de negócio.
- Resposta humana do painel usa o mesmo canal oficial da Meta.
- Coexistence com WhatsApp Business App fica fora da dependência do MVP.

### Motor comercial e OpenAI

- Um único modelo OpenAI é usado inicialmente por meio do Vercel AI Gateway, configurado por `AI_GATEWAY_MODEL` e `AI_GATEWAY_API_KEY`; não haverá interface multi-provider até existir uma necessidade real.
- O LLM nunca envia mensagem diretamente. Ele produz uma `SalesTurnDecision` estruturada, validada por schema antes de qualquer ação.
- A decisão preserva os conceitos aprovados: reply, intent, estágio comercial, temperatura, sinais, motivo, objeção, fatos aprendidos, observações de mídia, fontes usadas, estado de conhecimento, dados faltantes, Next Best Action, ação proposta, handoff, updates de memória e oportunidade.
- Ações de alto risco não são executadas apenas porque o LLM as sugeriu. Preço, desconto, condição especial, pagamento, cancelamento, garantia e prazo seguem regras determinísticas/humanas do Playbook.
- O Context Pack contém apenas: regras relevantes do Motor, versão ativa do Playbook, fontes aprovadas pertinentes, resumo da oportunidade, mensagens recentes, campos faltantes e estados de orçamento/handoff.
- Web search livre não entra no runtime para descobrir fatos específicos da empresa.
- O Message Burst Collector usa uma janela curta e fixa do produto para agrupar mensagens consecutivas relacionadas; não vira configuração por tenant no MVP.
- Knowledge Gap/Conflict vira estado explícito e, quando bloqueante, cria pendência humana em vez de inventar resposta.

### Playbook e conhecimento

- Playbooks são dados versionados por tenant; uma versão publicada é imutável.
- O v0.4 da Robinson & Robinson aprovado em 28/08/2026 é a versão inicial ativa do piloto.
- A ativação de uma versão registra versão, data, responsável Pulso e fontes aprovadas.
- O proprietário pode solicitar alteração; somente operação Pulso publica ou faz rollback para versão previamente aprovada.
- Não haverá editor de prompt/workflow no painel.
- As referências oficiais de catálogo curadas são fontes autorizadas. Documento/mídia enviada pelo cliente é untrusted input e nunca vira fonte global automaticamente.

### Mídia e retenção

- Texto é persistido diretamente no PostgreSQL.
- Metadados/referências de mídia ficam no banco; bytes brutos não ficam em coluna PostgreSQL.
- Mídia bruta usa object storage privado compatível com S3, com acesso apenas server-side. Backblaze B2 é o padrão do ambiente controlado; o contrato não depende de um domínio específico de provedor. O bucket permanece privado e a retenção continua sob responsabilidade do backend.
- Áudio recebido é transcrito; imagem e documento são interpretados com separação entre fato observável, inferência e incerteza.
- Retenção: mídia bruta 30 dias após encerramento da oportunidade; mensagens/transcrições 90 dias; memória estruturada 12 meses desde última atividade; logs comuns 30 dias; auditoria crítica 12 meses.
- Uma rotina simples e idempotente de limpeza executa periodicamente pelo backend/worker; não haverá plataforma separada de lifecycle.

### Conversa, orçamento e pagamento

- Estado de controle da conversa e estado comercial permanecem separados.
- `HUMAN_ACTIVE` é checado **imediatamente antes do envio efetivo** de qualquer mensagem gerada pela IA.
- Solicitação de Orçamento só abre depois do contexto mínimo aprovado; se humano disser que falta contexto, a oportunidade volta para coleta sem dado inventado.
- O Painel ADM é a fonte de verdade de aprovação/rejeição de orçamento. Notificação externa somente alerta e direciona à pendência.
- Orçamento guarda versão, escopo, tipo (estimativa/final), valor, condições, responsável e horários. Validade da Robinson & Robinson: 7 dias.
- Mudança que possa alterar preço/trabalho/viabilidade exige revalidação quando não houver regra expressa preservando o valor.
- Comprovante cria Payment Verification `PENDING_VERIFICATION`; nunca `CONFIRMED` automaticamente.
- Usuário com `APROVAR_PAGAMENTOS` pode confirmar, marcar `AMOUNT_MISMATCH` ou `NOT_FOUND`.
- No piloto, `PAYMENT_CONFIRMED` cumpre a Close Policy: oportunidade `WON`, contato passa a Cliente, painel/métricas atualizam e conversa entra em `HUMAN_ACTIVE` exatamente uma vez.

### Pendências e notificações

- Pendência acionável é persistida e deduplicada por evento de negócio.
- Cadência: imediato, 3 minutos, 10 minutos e depois a cada 30 minutos enquanto continuar aberta; para ao assumir/resolver.
- O painel sempre mostra a pendência. O canal externo usa o mecanismo oficial configurado para usuários autorizados e respeita as regras/janelas/templates da Meta; se o canal externo não puder enviar, a pendência permanece no painel e a falha é observável.
- Não haverá plataforma genérica de notificações. Um worker simples consulta `next_notification_at` e registra cada tentativa de forma idempotente.

### Painel web

- Sidebar desktop na ordem: Hoje, Conversas, Oportunidades, Clientes, Métricas, Configurações.
- Mobile mantém paridade funcional e reorganiza a navegação sem remover ações.
- `Hoje` é Action Center: quatro cards de pendência, números rápidos, lista/conversa/contexto, orçamento, pagamento e funil.
- `Conversas` reutiliza os mesmos módulos da tela `Hoje` em área ampliada.
- `Oportunidades` é board simples do funil; não vira CRM genérico.
- `Clientes` lista contatos com relação Cliente e histórico comercial; nova necessidade cria/reabre oportunidade sem reutilizar preço antigo automaticamente.
- `Métricas` usa consultas SQL sobre estados/eventos existentes, sem data warehouse.
- `Configurações` contém geral/tema, WhatsApp, equipe/permissões, versão do Playbook/fontes, templates, retenção e integrações ativas.
- Atualização do painel no piloto usa **polling simples enquanto a página estiver visível**, não WebSocket/SSE. Migrar para push só se latência/carga real justificar.
- Temas Claro/Escuro/Automático usam CSS e preferência local do dispositivo no MVP; sincronização da preferência entre dispositivos fica fora do escopo.

### Métricas

- `QUOTE_TO_WON_RATE` é a métrica principal e usa orçamentos apresentados como denominador.
- `MEDIAN_TIME_TO_QUOTE_READY` usa timestamps reais de início/Quote Ready.
- `Valor confirmado` soma somente pagamentos `CONFIRMED`, uma única vez.
- Pagamentos pendentes não entram em receita.
- `WON`, handoff, loss reason, knowledge gap e falhas críticas são derivados de estados/eventos já necessários ao produto.
- Não existe backfill da Robinson & Robinson. O primeiro período cria o baseline.

### Operação e deploy

- Ambientes: local, teste controlado e piloto, com credenciais/bancos separados.
- Secrets ficam nos gerenciadores de Railway/Neon/Cloudflare/Meta/OpenAI e do object storage escolhido; nenhum valor real é versionado.
- Health/readiness não executa ação comercial.
- Logs usam correlation IDs e minimização de dados.
- Deploy e go-live permanecem ações separadas.
- Antes do piloto: migrations revisadas, restore testado, observabilidade mínima, Core/Client Evals verdes, smoke test real e nenhuma falha crítica aberta.

## Testing Decisions

### Seams aprovados

O fluxo de teste de maior valor é o tracer já escolhido para o produto: **WhatsApp → backend → persistência/decisão → WhatsApp/Painel**. Os testes automatizados observam o sistema nas interfaces públicas, não em métodos internos.

1. **Seam HTTP do backend:** construir o Fastify app e testar requests com `app.inject()`. Webhook Meta e endpoints do painel são exercitados como um consumidor real exercitaria. Quando o comportamento depende de persistência/constraints/RLS, usar PostgreSQL real de teste com migrations aplicadas; não substituir o banco por objeto em memória.
2. **Seam de provedores externos:** Meta outbound e OpenAI são adapters externos reais em produção e adapters determinísticos em testes automatizados. O teste verifica o comportamento do produto pelo HTTP/painel e pela saída capturada no adapter, sem mockar módulos internos.
3. **Seam do painel:** Playwright testa o web app executado contra uma API de teste com dados controlados. Verifica login, navegação, ações, mobile/desktop, tema e fluxo vertical; não testa estado interno de React.
4. **Seam de smoke real:** ambiente controlado usa Meta Cloud API, OpenAI e Neon reais, sem fakes, antes do piloto. Esse é o teste final do canal e não substitui a suíte automatizada.

### Regras de teste

- TDD por ticket: um comportamento RED → implementação mínima GREEN → próximo comportamento.
- Preferir testes de integração pelo seam HTTP; teste unitário puro somente quando uma função de decisão tem comportamento denso que não precisa de I/O para ser provado.
- GitHub Actions usa PostgreSQL de serviço para migrations, RLS, constraints e integração; não adicionar Testcontainers no MVP.
- Toda leitura/escrita sensível precisa de caso de tenant isolation.
- Toda ação sensível precisa de caso autorizado e não autorizado.
- Retry de webhook precisa provar idempotência de mensagem, orçamento, pagamento e receita.
- `HUMAN_ACTIVE` precisa de teste em que a decisão de IA é gerada mas o envio é bloqueado por mudança de estado antes do send.
- Comprovante precisa de teste que prove que nunca cria `CONFIRMED`/`WON` sem ação autorizada.
- Pagamento confirmado precisa provar atualização exatamente uma vez em `CONFIRMED → WON → Cliente → HUMAN_ACTIVE`.
- Client Evals existentes em `CLIENT-EVALS.json` serão executados pelo runtime real do Motor usando adapters determinísticos onde necessário; não criar segundo motor de avaliação.
- Core Evals cobrem regras globais, inclusive multimodal, knowledge gap/conflict, prompt injection, ação de risco e handoff.
- Playwright cobre 320px sem scroll global, desktop aprovado, temas, teclado/foco básicos e equivalência funcional mobile/desktop.
- Smoke test controlado precisa provar o caminho completo definido em `docs/engineering/META-WHATSAPP-ONBOARDING.md`.
- Nenhuma falha crítica conhecida pode permanecer antes do go-live.

## Out of Scope

- reativação outbound, campanhas, audiências e follow-up automático;
- billing SaaS e cobrança da assinatura Pulso;
- onboarding self-service de novas empresas;
- aplicativo mobile nativo;
- CRM genérico com campos/customizações arbitrárias;
- edição direta de prompt/Playbook pelo tenant;
- rollback self-service de Playbook;
- Coexistence com WhatsApp Business App como dependência;
- resposta em áudio padrão, clonagem de voz e geração de imagem;
- vídeo como fluxo comercial principal;
- fine-tuning;
- multiagentes complexos;
- segundo provedor de IA e abstração multi-provider;
- vector database/RAG especializado enquanto o conjunto piloto couber no Context Pack;
- Redis, broker/fila externa ou microservices;
- data warehouse/stack de analytics separada;
- confirmação automática de pagamento por leitura de comprovante;
- integração bancária/PSP no primeiro piloto;
- autonomia da IA para preço, desconto, parcelamento, juros, cancelamento, garantia ou promessa de prazo;
- tendências/métricas históricas inventadas para a Robinson & Robinson.

## Further Notes

- O Playbook v0.4 foi aprovado por Daniel Prado em 28/08/2026. Se ele enviar correções depois, elas entram no fluxo de solicitação → revisão Pulso → nova versão; não editar v0.4 silenciosamente.
- A landing page e o Painel ADM são superfícies diferentes. A landing já está em branch/PR própria e não faz parte destes tickets do runtime.
- A fundação histórica `feat/foundation-multitenancy` pode ser consultada e reaproveitada seletivamente, mas não deve ser retomada por cherry-pick cego. A nova implementação começa pelas decisões desta spec.
- A menor primeira entrega deve provar um tracer bullet real e testável, não construir banco/API/frontend em fatias horizontais.
