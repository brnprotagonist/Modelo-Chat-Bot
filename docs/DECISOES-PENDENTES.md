# Decisões do produto e arquitetura

## 1. Função principal do produto — DECIDIDA

O Modelo Chat Bot será um **vendedor virtual especializado por empresa**. A meta é substituir a maior parte do primeiro atendimento comercial humano, mantendo capacidade de handoff quando necessário.

Não haverá um código independente para cada cliente. Um motor único será especializado por meio de Playbook Comercial, conhecimento e configurações por empresa.

## 2. Canal — DECIDIDA

- WhatsApp Business Platform / Cloud API oficial da Meta.
- Integrações baseadas em WhatsApp Web não fazem parte da arquitetura principal.

## 3. Provedor de IA inicial — DECIDIDA PARA O MVP

- Provedor: OpenAI.
- Modelo inicial recomendado: `gpt-5.6-luna`.
- Motivo: equilíbrio atual entre capacidade, structured outputs/function calling e custo para alto volume.
- Não haverá roteamento multi-modelo no MVP.
- `openai/gpt-oss-120b` via Groq fica registrado apenas como alternativa para benchmark de custo/latência antes do piloto pago.

A decisão pode mudar somente com benchmark próprio de conversas comerciais reais.

Ver `docs/research/2026-08-22-ai-provider-and-infrastructure.md`.

## 4. Dados — DECIDIDA

- PostgreSQL via Supabase.
- Free pode ser usado em desenvolvimento.
- Produção deve usar plano pago para evitar pausa automática e possuir características adequadas de operação.
- Dados e configurações permanecem isolados por empresa.

## 5. Hospedagem — DECIDIDA

- Aplicação/backend em VPS.
- Uma VPS multiempresa inicialmente; não uma VPS por cliente.
- Alta disponibilidade fica fora do MVP enquanto não houver necessidade comprovada.

## 6. Cloudflare — DECIDIDA

Cloudflare ficará na borda da VPS para DNS/TLS/proteção e publicação segura da aplicação. Cloudflare Tunnel é a estratégia inicial recomendada para evitar exposição direta de portas de entrada da VPS.

## 7. Painel — DECIDIDA EM PRINCÍPIO

O produto terá painel próprio para o proprietário/atendente visualizar conversas e leads e assumir atendimento. O escopo exato do painel ainda precisa ser fechado no Product Definition Gate.

## 8. Decisões funcionais ainda pendentes

Antes de programar, ainda precisamos definir com precisão:

1. formato completo do Playbook Comercial;
2. personalidade e linguagem do vendedor virtual;
3. processo comercial e estágios da conversa;
4. critérios exatos de frio/morno/quente e se score 0–100 realmente é necessário;
5. regras de handoff e retorno para IA;
6. memória de curto e longo prazo;
7. fontes e atualização da base de conhecimento;
8. tratamento de áudio, imagens e documentos no MVP;
9. até onde o bot pode concluir uma venda (orçamento, link, pedido, pagamento, agendamento etc.);
10. conteúdo mínimo do painel;
11. métricas de sucesso do piloto;
12. empresa ou perfil de negócio que será usado como piloto;
13. regras de privacidade, retenção e exclusão por empresa;
14. comportamento em falhas de IA, Meta API ou indisponibilidade temporária.

## 9. Estado da implementação

A implementação permanece pausada. O PR #5 continua Draft e não deve ser mergeado até o Product Definition Gate, a spec e os tickets verticais serem revisados e aprovados.
