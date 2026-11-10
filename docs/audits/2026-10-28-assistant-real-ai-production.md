# Meu Assistente — somente IA real e perguntas contextuais

Continuação autorizada da função publicada, conforme feedback de 28/10/2026. Issue #280 / PR #281; sem merge.

## Versão ativa

- Release: `20261028-assistant-real-ai-280`.
- Artefato: `98a81b0a605bcb8b628513cf944bdca0d24587fc`.
- Corte após CI aprovada, verificado às 00h48 de Brasília em 28/10/2026 (03:48 UTC).
- Anterior: `20261027-assistant-studio-theme-280`, preservada para rollback.
- Sem nova migration. Sessões e conversa existentes preservadas; a nova progressão usa metadados no JSON já persistido.

## Validação

37 testes focados de backend e 30 cenários E2E focados aprovados sem retry. CI integral aprovada nos runs `40627742306` e `40627746602`: 321 testes de unidade, 37 evals e 69 cenários E2E (68 direto e um retry no teste preexistente de rolagem `panel.spec.ts:217`). Tipos, lint, formatação e preflight aprovados.

Revisão independente conferiu preservação de dados não alterados e remoções explícitas, uma consulta por envio, ausência de retry automático e isolamento por geração de sessão. Respostas parciais foram reproduzidas antes da correção; pergunta específica e retomada sem inferência foram verificadas depois.

Smoke real limitado, antes da ativação:

- Luna `openai/gpt-6-luna`: duas chamadas. Recebeu limites de promessas, perguntou somente quando chamar humano e encerrou as perguntas ao completar a base. 2.560 tokens de entrada, 551 de saída; custo real não fornecido pelo gateway.
- Simulador: uma chamada ao modelo existente `deepseek/deepseek-v4.1-flash`, runtime Eve, resposta validada pelo Motor e nenhum envio externo.
- Dados sintéticos, sem banco, alterações comerciais ou uso de conteúdo de clientes. Não houve transcrição adicional nem retries dos testes reais.

Novo backup privado e restauração conferidos às 03:42 UTC: 33 tabelas, 28 migrations; candidata na cópia aprovada. Configuração privada e release anteriores preservadas pelo roteiro de rollback.

## Pós-publicação

API `/health`, `/readiness` e painel internos em HTTP 200; API, painel e tunnel ativos. Configuradora e simulador habilitados. Luna permaneceu somente na configuradora; modelo, runtime e worker de atendimento permaneceram os existentes.

No Brave autenticado, o painel mostrou somente **Teste com IA**, sem prévia gratuita ou respostas prontas. O botão **Salvar rascunho para testar** ficou disponível para o proprietário. A verificação não salvou o rascunho, não reenviou a conversa e não publicou perfil, preço, catálogo ou Playbook.

Economia: envio explícito, nenhum processamento ao digitar/salvar/abrir, bloqueio contra duplo envio, quotas mantidas e contexto administrativo compactado. As instruções fixas reduziram de 3.019 para 2.594 bytes UTF-8; isso não é percentual de faturamento. O Context Pack e as regras de segurança do atendimento foram preservados.

[Contrato e limites da interpretação semântica](../engineering/MEU-ASSISTENTE-TESTE-IA.md).
