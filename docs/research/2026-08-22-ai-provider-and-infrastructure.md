# Pesquisa — provedor de IA e infraestrutura

> **Nota de atualização (26/08/2026):** esta pesquisa registra a decisão anterior de Supabase/VPS. A infraestrutura oficial foi substituída pela arquitetura da PR #40: Railway + Neon + Cloudflare. Consulte `docs/SAAS-BOOTSTRAP.md`.


Data: 22/08/2026
Status: decisão inicial para o MVP; deve ser reavaliada com benchmark próprio antes do piloto pago.

## Objetivo

Escolher uma base de IA que consiga atuar como vendedor especializado por empresa com boa naturalidade, entendimento de contexto, saída estruturada e custo baixo o suficiente para operar vários clientes via WhatsApp.

## Provedor inicial recomendado

### OpenAI — GPT-5.6 Luna

Recomendação inicial: `gpt-5.6-luna`.

Motivos:

- foi posicionado pela OpenAI para workloads de alto volume e sensíveis a custo;
- custo oficial atual informado na página do modelo: US$ 0,20 por 1 milhão de tokens de entrada e US$ 1,20 por 1 milhão de tokens de saída;
- suporta function calling e structured outputs, úteis para separar a mensagem enviada ao cliente de dados internos como intenção, sinais de compra e classificação do lead;
- contexto de até 1,05 milhão de tokens, muito acima da necessidade normal de uma conversa de WhatsApp;
- pertence à mesma família GPT-5.6, permitindo benchmark posterior com modelos mais fortes sem mudar de provedor.

Fontes oficiais:

- https://developers.openai.com/api/docs/models/gpt-5.6-luna
- https://developers.openai.com/api/docs/models
- https://openai.com/pt-BR/index/advancing-the-price-performance-frontier-with-gpt-5-6/

## Alternativa de custo

### Groq — GPT-OSS 120B

O `openai/gpt-oss-120b` hospedado pela Groq é um candidato muito forte para benchmark de custo/latência.

Características oficiais atuais:

- US$ 0,15 por 1 milhão de tokens de entrada;
- US$ 0,60 por 1 milhão de tokens de saída;
- aproximadamente 500 tokens por segundo;
- tool use;
- JSON Object Mode e JSON Schema Mode;
- janela de contexto de 131.072 tokens.

Fontes oficiais:

- https://console.groq.com/docs/model/openai/gpt-oss-120b
- https://console.groq.com/docs/models

### Decisão

Não criar roteamento multi-modelo no MVP.

Começar com GPT-5.6 Luna e avaliar GPT-OSS 120B somente em um benchmark real de conversas de venda. Só trocar ou criar fallback quando houver evidência mensurável de vantagem em qualidade, latência ou custo.

## Outros provedores avaliados

### Google Gemini 3.7 Flash

Preço promocional oficial até 31/12/2026:

- US$ 0,75 por 1 milhão de tokens de entrada;
- US$ 3,75 por 1 milhão de tokens de saída.

A partir de 01/01/2027, a tabela oficial indica aumento para US$ 1,50 / US$ 7,50.

Fonte:

- https://ai.google.dev/gemini-api/docs/pricing

### Anthropic Claude Haiku 4.5

Preço oficial:

- US$ 1,00 por 1 milhão de tokens de entrada;
- US$ 5,00 por 1 milhão de tokens de saída.

Fontes:

- https://www.anthropic.com/news/claude-haiku-4-5
- tabela oficial Anthropic List Prices publicada em 27/05/2026.

## Banco de dados

Decisão: Supabase / PostgreSQL.

- desenvolvimento pode usar Free;
- produção deve usar plano pago;
- Supabase informa que projetos Free com baixa atividade por 7 dias podem ser pausados;
- projetos pagos não sofrem pausa automática por inatividade;
- plano Pro parte de US$ 25/mês e inclui o primeiro projeto.

Fontes oficiais:

- https://supabase.com/docs/guides/platform/free-project-pausing
- https://supabase.com/pricing
- https://supabase.com/docs/guides/deployment/going-into-prod

## WhatsApp

Decisão: WhatsApp Business Platform / Cloud API oficial da Meta.

A integração baseada em WhatsApp Web não faz parte do caminho principal do produto.

## Hospedagem

Decisão: uma VPS inicialmente hospeda o backend/serviços do Modelo Chat Bot para múltiplas empresas.

Não criar uma VPS por cliente no MVP. O isolamento é lógico por empresa dentro da aplicação e do banco.

## Cloudflare

Cloudflare fica na frente da VPS; não substitui a VPS.

Uso inicial recomendado:

- DNS;
- TLS;
- proteção DDoS;
- WAF quando necessário;
- Cloudflare Tunnel para publicar a API/webhook sem abrir portas de entrada na VPS.

A documentação oficial do Cloudflare Tunnel informa que:

- está disponível em todos os planos;
- usa conexão somente de saída entre o `cloudflared` e a rede Cloudflare;
- pode publicar serviços sem IP público exposto nem portas de entrada abertas.

Fontes oficiais:

- https://developers.cloudflare.com/tunnel/
- https://developers.cloudflare.com/tunnel/setup/
- https://developers.cloudflare.com/ssl/

## Disponibilidade

A arquitetura inicial opera 24/7, mas uma VPS única continua sendo um ponto único de falha.

Não implementar alta disponibilidade no MVP. Primeiro validar o produto. Quando receita, número de clientes ou requisito contratual justificarem, avaliar redundância, múltiplas instâncias, health checks e failover.
