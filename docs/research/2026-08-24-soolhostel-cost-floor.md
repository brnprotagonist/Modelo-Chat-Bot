# Pesquisa — piso de custo para honrar o orçamento SOOLHOSTEL

Data: 2026-08-24
Status: pesquisa para decisão; não altera ainda a arquitetura aprovada do produto.

## Restrição comercial já criada

O orçamento enviado ao SOOLHOSTEL em 19 de agosto de 2026 considera:

- 300 contatos de WhatsApp por mês;
- webhook/hospedagem em tier gratuito;
- banco de dados em tier gratuito;
- mensagens de serviço do WhatsApp sem custo no fluxo iniciado pelo cliente;
- LLM estimado em R$ 31,50/mês, variável;
- manutenção de R$ 50/mês a partir do segundo mês;
- recorrência estimada total de R$ 81,50/mês a partir do segundo mês.

Isso significa que, usando a estimativa de LLM já repassada ao cliente, restam apenas R$ 50/mês para suporte, infraestrutura fixa não prevista e margem operacional. Portanto, Supabase Pro isolado, hoje em US$ 25/mês, não cabe economicamente se o SOOLHOSTEL tiver que sustentá-lo sozinho.

## Constatação importante sobre Vercel

O orçamento cita Vercel ou Railway em tier gratuito para o webhook. A página oficial atual da Vercel informa que o plano Hobby é para uso pessoal e não comercial. Portanto, não devemos depender do Vercel Hobby para um serviço vendido a cliente.

Fonte:

- https://vercel.com/pricing

## Supabase Free e Pro

Supabase Free atualmente inclui:

- PostgreSQL dedicado;
- 500 MB de banco por projeto;
- 1 GB de armazenamento de arquivos;
- 5 GB de egress;
- até dois projetos ativos;
- possibilidade de pausa após uma semana de baixa atividade;
- sem backups automáticos.

Supabase Pro custa US$ 25/mês e inclui, entre outros itens:

- projeto que não sofre pausa automática;
- 8 GB de disco;
- 100 GB de armazenamento de arquivos;
- backups diários mantidos por 7 dias.

Fontes:

- https://supabase.com/pricing
- https://supabase.com/docs/guides/platform/free-project-pausing

## Neon como alternativa ao Supabase

Neon mantém PostgreSQL e atualmente oferece no Free:

- US$ 0/mês;
- 100 CU-hours por projeto/mês;
- 0,5 GB de armazenamento por projeto;
- scale-to-zero automático após inatividade;
- até 6 horas de restore/time travel;
- Neon Auth incluído;
- storage multi-AZ em todos os planos.

O comportamento de scale-to-zero é diferente da pausa de projeto do Supabase: o compute acorda sob demanda, em vez de exigir restauração manual de um projeto pausado.

No Launch, a cobrança é por uso, sem mensalidade fixa mínima conforme a política publicada pela Neon. Preços atuais de referência:

- US$ 0,106 por CU-hour;
- US$ 0,35 por GB-mês;
- restore configurável até 7 dias;
- scale-to-zero disponível.

A própria Neon estima aproximadamente US$ 15/mês para um workload intermitente de 140 CU-hours + 1 GB. O workload real dos dois primeiros pilotos pode ser muito menor, mas o custo não deve ser prometido antes de medição real.

Fontes:

- https://neon.com/pricing
- https://neon.com/blog/new-usage-based-pricing

## Railway como backend pago de entrada

Railway cobra:

- Free: US$ 0/mês, com US$ 1 de recursos;
- Hobby: US$ 5/mês;
- Pro: US$ 20/mês.

No Hobby, os US$ 5 contam para o próprio consumo: se o uso ficar em US$ 3, paga-se US$ 5; se ficar em US$ 8, paga-se US$ 8.

O Railway pode hospedar o backend Node do bot e, tecnicamente, também PostgreSQL. Banco no Railway é um serviço normal com volume persistente e cobrança por recursos, não um banco gerenciado equivalente ao Supabase/Neon em todos os recursos.

Fonte:

- https://docs.railway.com/pricing

## Cloudflare R2 para mídias e backups

R2 Free inclui atualmente:

- 10 GB-mês de armazenamento Standard;
- 1 milhão de operações Class A por mês;
- 10 milhões de operações Class B por mês;
- egress gratuito.

Isso é adequado para manter fotos, áudios/documentos temporários e backups do piloto fora do banco relacional, respeitando a política de retenção de mídia de 30 dias.

Fonte:

- https://developers.cloudflare.com/r2/pricing/

## Arquiteturas comparadas

### A. Supabase Pro + backend

Custo do banco sozinho:

- US$ 25/mês ≈ R$ 128,76 no câmbio de 24/08/2026.

Conclusão: inviável para o SOOLHOSTEL sozinho com recorrência de R$ 81,50. Mesmo dividindo entre dois clientes, consome margem demais nesta fase.

### B. Railway Hobby + Neon Free + Cloudflare Pages/R2 Free

Base fixa inicial:

- Railway Hobby: US$ 5/mês ≈ R$ 25,75;
- Neon Free: R$ 0;
- Cloudflare Pages: R$ 0 para assets estáticos;
- R2: R$ 0 dentro da franquia;
- WhatsApp: custo zero para mensagens de serviço dentro da janela aplicável, conforme política atual.

Custo fixo aproximado: R$ 25,75/mês para a plataforma, compartilhável entre os dois pilotos.

Vantagens:

- backend deixa de depender de hospedagem free;
- banco continua PostgreSQL;
- Neon não sofre o mesmo modelo de pausa por baixa atividade do Supabase Free; usa scale-to-zero;
- mídia não consome os 0,5 GB do banco;
- upgrade para Neon Launch pode ocorrer somente quando o uso real exigir;
- com dois clientes, o custo fixo de R$ 25,75 representa cerca de R$ 12,88 por cliente antes dos custos variáveis.

Riscos/limites:

- Neon Free não oferece SLA contratual;
- restore nativo é menor que no plano pago;
- precisa de monitoramento de CU-hours e storage;
- convém implementar backup externo periódico antes de considerar o piloto produção estável.

### C. Railway Hobby + PostgreSQL no próprio Railway + R2

Base teórica: a partir de US$ 5/mês, desde que backend + PostgreSQL permaneçam dentro do consumo coberto.

Vantagem: uma só conta paga e nenhuma mensalidade separada de banco.

Desvantagem: maior responsabilidade operacional sobre o PostgreSQL, backup e recuperação. Não é a recomendação principal quando a prioridade é reduzir dor de cabeça com dados.

### D. Railway Hobby + Neon Launch

É a evolução natural da opção B quando o Free atingir limites ou quando desejarmos restore maior.

A Neon Launch é usage-based. Isso evita saltar diretamente para uma mensalidade fixa de US$ 25 do Supabase Pro, mas o custo final depende do workload. Para preservar margem, upgrade deve ocorrer com alerta de custo e medição real do piloto.

## Recomendação para os primeiros dois clientes

Usar inicialmente:

```text
Painel web          → Cloudflare Pages Free
Backend/webhook     → Railway Hobby (~US$ 5/mês)
PostgreSQL          → Neon Free
Mídia/backups       → Cloudflare R2 Free
WhatsApp            → Meta Cloud API
IA                  → custo variável medido por tenant
```

Essa combinação reduz o custo fixo pago da plataforma para aproximadamente R$ 26/mês no câmbio atual, em vez de aproximadamente R$ 129/mês apenas de Supabase Pro.

A infraestrutura é multiempresa e compartilhada. Não criar uma implantação por cliente.

## Proteções contra prejuízo

1. Tratar os R$ 31,50 do orçamento como orçamento variável de IA, conforme já descrito no documento do cliente. Se o uso real subir, o próprio orçamento já informa que o valor pode subir ou descer conforme o consumo.
2. Não comprometer os R$ 50 de manutenção integralmente com infraestrutura. O custo fixo compartilhado precisa ficar abaixo desse valor enquanto houver somente um cliente pagando recorrência semelhante.
3. Com dois clientes ativos, dividir internamente o custo fixo da plataforma entre os tenants, sem apresentar fornecedor por fornecedor ao cliente.
4. Criar alertas de consumo antes de migrar Neon para Launch ou aumentar Railway.
5. Não armazenar mídia bruta no PostgreSQL. Usar R2 e apagar conforme política de retenção.
6. Medir custo por tenant desde o primeiro piloto.
7. Reprecificar novos clientes com base no custo real medido. O preço promocional dos dois apoiadores iniciais não vira tabela definitiva do produto.

## Limite econômico do SOOLHOSTEL

Com recorrência prevista de R$ 81,50 e LLM estimado em R$ 31,50, sobram R$ 50 antes de considerar suporte e margem.

Por isso, enquanto esse for o único pagante, o custo fixo externo adicional ideal deve permanecer em torno de R$ 25–30/mês no máximo. Com dois clientes sustentando a mesma infraestrutura, a pressão por cliente cai pela metade.

## Decisão a validar

Reabrir apenas a decisão de fornecedor de PostgreSQL para o piloto, mantendo PostgreSQL como requisito arquitetural. Proposta: trocar `Supabase/PostgreSQL` por `PostgreSQL gerenciado, Neon como primeira opção de baixo custo para o piloto`, preservando a possibilidade de retornar ao Supabase quando recursos específicos justificarem o custo.
