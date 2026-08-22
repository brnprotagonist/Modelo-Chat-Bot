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


## 8. Orçamento com aprovação humana — DECIDIDA

O motor terá uma capacidade padrão reutilizável para serviços que não possuem preço determinístico.

- o bot coleta o contexto necessário antes de envolver humano;
- cada solicitação possui identificação própria;
- o ADM pode apenas informar valor/condições e deixar a IA continuar a venda;
- alternativamente, o ADM pode assumir a conversa e silenciar a IA;
- o retorno da conversa à IA é explícito;
- cada Playbook define quais serviços usam preço fixo ou aprovação humana e quais dados são necessários antes de orçar.

O caminho preferencial é **aprovar preço e devolver imediatamente a venda à IA**, para minimizar trabalho manual do proprietário.

Ver `docs/product/QUOTE-APPROVAL.md`.


## 9. Motor comercial — PARCIALMENTE DECIDIDO

Foi aprovado o **Vendedor Consultivo Adaptativo** como método-base do motor. Também estão decididos: recomendação ativa com fundamento no Playbook, perguntas enxutas, personalidade de especialista próximo, espelhamento moderado, respostas curtas, protocolo AICRA para objeções, Next Best Action adaptativa, fechamento progressivo, uma única tentativa de recuperação após recusa e persuasão somente com fatos reais.

A Next Best Action não pode pular informações mínimas exigidas pelo Playbook para orçamento. Cliente que, após tentativa leve de recuperação, confirma que vai pensar/parar sem próximo passo deve cair para lead frio.

O design ainda está em andamento para catálogo específico de objeções, follow-up, memória comercial e demais regras comportamentais.

Ver `docs/product/SALES-ENGINE.md`.

## 10. Decisões funcionais ainda pendentes

Antes de programar, ainda precisamos definir com precisão:

1. formato completo do Playbook Comercial;
2. personalidade e linguagem do vendedor virtual;
3. processo comercial e estágios da conversa;
4. critérios exatos de frio/morno/quente e se score 0–100 realmente é necessário;
5. gatilhos adicionais de handoff além do fluxo de orçamento já definido;
6. memória de curto e longo prazo;
7. fontes e atualização da base de conhecimento;
8. tratamento de áudio, imagens e documentos no MVP;
9. até onde o bot pode concluir a venda após o orçamento (link, pedido, pagamento, agendamento etc.);
10. conteúdo mínimo do painel;
11. métricas de sucesso do piloto;
12. empresa ou perfil de negócio que será usado como piloto;
13. regras de privacidade, retenção e exclusão por empresa;
14. comportamento em falhas de IA, Meta API ou indisponibilidade temporária.

## 11. Estado da implementação

A implementação permanece pausada. O PR #5 continua Draft e não deve ser mergeado até o Product Definition Gate, a spec e os tickets verticais serem revisados e aprovados.
