# Pesquisa — arquitetura e custo do painel ADM

Data: 2026-08-24
Status: pesquisa para decisão de produto; ainda não aprovada como design final.

## Objetivo

Responder duas dúvidas antes de fechar o design do painel:

1. Como o ADM consegue ver e responder conversas do WhatsApp dentro de um painel próprio?
2. Qual é o custo incremental de manter esse painel ativo sem criar prejuízo para o produto?

## Como o painel enxerga o WhatsApp

O bot não "roda dentro" da interface do WhatsApp. Na arquitetura oficial da Meta, as mensagens entram pela WhatsApp Business Platform / Cloud API e são entregues ao nosso backend por webhook.

Fluxo proposto:

```text
Cliente no WhatsApp
→ Meta Cloud API
→ webhook do Modelo Chat Bot
→ backend grava mensagem/conversa no Supabase
→ motor de IA decide/responde
→ backend envia resposta pela Meta Cloud API
→ cliente recebe no mesmo WhatsApp
```

O painel ADM é outra interface para o mesmo backend:

```text
Painel web
→ autenticação do ADM
→ backend / Supabase
→ lista conversas e oportunidades já armazenadas
→ atualizações em tempo real ou polling
```

Quando o ADM responde pelo painel:

```text
ADM escreve no painel
→ backend valida tenant e permissão
→ conversa muda para HUMAN_ACTIVE antes do envio
→ backend envia a mensagem pela Meta Cloud API
→ cliente recebe no mesmo chat do WhatsApp
→ mensagem também fica registrada no histórico
```

O painel não depende de WhatsApp Web, scraping ou leitura da tela do aplicativo. Ele usa a mesma API oficial já necessária para o bot.

## SaaS separado ou parte do produto?

Recomendação para o MVP: não contratar um SaaS de atendimento separado.

O painel será um frontend web do próprio Modelo Chat Bot, compartilhando:

- o mesmo backend;
- o mesmo banco Supabase;
- a mesma integração Meta;
- a mesma autenticação/tenant;
- as mesmas regras de handoff e auditoria.

O produto continua sendo um único sistema. O painel apenas oferece uma interface humana para dados e ações que o backend já possui.

## Multiempresa

O painel deve ser multiempresa desde o primeiro MVP porque o motor já é multi-tenant.

Uma implantação atende várias empresas. Cada ADM enxerga somente o tenant autorizado.

Não criar:

- uma VPS por cliente;
- um Supabase por cliente;
- um painel separado por cliente;
- uma aplicação diferente por empresa.

Isso preserva margem conforme novos clientes entram.

## Hospedagem do frontend

Cloudflare Pages possui plano gratuito de US$ 0 e requisições de assets estáticos gratuitas e ilimitadas. O frontend do painel pode ser hospedado ali sem custo fixo adicional para o piloto.

O backend continua na VPS. Cloudflare Tunnel pode publicar a aplicação sem exigir um plano pago de Access apenas para exposição pública.

Fontes consultadas:

- https://www.cloudflare.com/pt-br/developer-platform/products/pages/
- https://developers.cloudflare.com/pages/functions/pricing/
- https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/

## Custos fixos de referência

Câmbio consultado em 2026-08-24: 1 USD ≈ R$ 5,1466.

### Supabase

O repositório já define Supabase Pro para produção. O plano Pro custa US$ 25/mês e inclui o primeiro projeto Micro dentro dos créditos de compute.

Referência aproximada em BRL no câmbio consultado: R$ 128,67/mês antes de impostos/variação de cartão.

Fonte:

- https://supabase.com/pricing

### VPS

O provedor ainda não precisa ser fechado nesta pesquisa. Como referência de mercado, após o reajuste de junho de 2026 da Hetzner:

- CX23 em Alemanha/Finlândia: US$ 6,49/mês, aproximadamente R$ 33,40;
- CPX11 nos EUA: US$ 20,49/mês, aproximadamente R$ 105,45.

Os preços oficiais da Hetzner são informados sem VAT e não incluem possíveis efeitos de câmbio/tributação.

Fonte:

- https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/

### Domínio

Um domínio .br comum custa aproximadamente R$ 40/ano na tabela normal de manutenção do Registro.br, cerca de R$ 3,33/mês quando diluído.

Fonte:

- https://registro.br/dominio/processo-de-liberacao/resultado/

### Cloudflare Pages / Tunnel

Custo incremental esperado no MVP: R$ 0 para o frontend estático no Pages e sem necessidade de plano pago de Access apenas para publicar a aplicação via Tunnel.

## Faixa fixa mensal estimada

Exemplo enxuto com Supabase Pro + domínio + uma VPS de entrada:

```text
Supabase Pro              ~ R$ 129/mês
VPS                        ~ R$ 33 a R$ 105/mês
Cloudflare Pages           R$ 0
Cloudflare Tunnel          R$ 0 no uso proposto
Domínio                    ~ R$ 3/mês diluído
------------------------------------------------
Base fixa aproximada       ~ R$ 165 a R$ 237/mês
```

Para orçamento comercial, usar uma margem de segurança maior, aproximadamente R$ 180 a R$ 260/mês de infraestrutura fixa, pois câmbio, impostos e escolha final da VPS podem variar.

O painel não exige uma segunda VPS nem outro banco. Portanto, seu custo incremental fixo pode ficar próximo de zero sobre a infraestrutura já necessária para o bot.

## Custos variáveis: WhatsApp

A página oficial da WhatsApp Business Platform informa que:

- a cobrança ocorre por mensagem entregue;
- mensagens de serviço são gratuitas;
- mensagens utility enviadas em resposta ao usuário também são gratuitas;
- quando o usuário envia mensagem, abre uma janela de atendimento de 24 horas para respostas de serviço sem cobrança;
- marketing, utility fora das condições gratuitas e authentication podem ser cobrados conforme mercado/categoria.

Fonte oficial:

- https://whatsappbusiness.com/products/platform-pricing/

Consequência para o Modelo Chat Bot: grande parte do atendimento iniciado pelo próprio cliente pode ter custo Meta igual a zero durante a janela de serviço. Campanhas e reativações manuais devem ser tratadas como custo variável e nunca como custo fixo ilimitado embutido sem controle.

## Custos variáveis: IA

Em 30 de julho de 2026, a OpenAI reduziu o preço do GPT-5.6 Luna para:

- US$ 0,20 por milhão de tokens de entrada;
- US$ 1,20 por milhão de tokens de saída.

Fonte:

- https://openai.com/pt-BR/index/advancing-the-price-performance-frontier-with-gpt-5-6/

Exemplo conservador apenas para texto:

```text
1 conversa = 20 mil tokens de entrada + 4 mil de saída
1.000 conversas ≈ US$ 8,80
no câmbio consultado ≈ R$ 45,29
```

Esse exemplo não inclui transcrição de áudio, ferramentas adicionais ou outros modelos. O custo real deve ser medido no piloto por oportunidade e por WON.

## Recomendação para evitar prejuízo

Separar a precificação comercial em dois blocos:

1. mensalidade base, que cobre infraestrutura fixa, operação e margem;
2. uso variável acima de uma franquia, principalmente campanhas Meta, IA fora da faixa prevista e mídia pesada se o piloto provar impacto relevante.

Não criar uma infraestrutura exclusiva por cliente no MVP.

Com uma única implantação multiempresa, o custo fixo tende a ser diluído conforme a base cresce. Exemplo conceitual: uma infraestrutura de R$ 220/mês representa R$ 220 por cliente com 1 cliente, R$ 44 por cliente com 5 clientes e R$ 22 por cliente com 10 clientes, antes dos custos variáveis.

## Decisão ainda necessária

Antes do design final do painel, confirmar se o ADM responderá diretamente dentro da inbox do painel. Esta pesquisa recomenda que sim, pois isso permite controlar `IA_ACTIVE` / `HUMAN_ACTIVE`, autorização, histórico e auditoria de forma determinística.
