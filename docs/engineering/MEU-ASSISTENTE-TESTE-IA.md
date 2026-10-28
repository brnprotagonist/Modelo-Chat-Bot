# Meu Assistente — teste real e conversa contextual

Pedido de 28/10/2026, continuação da Issue #280 / PR #281: remover o teste fictício, disponibilizar somente a IA real e perguntar apenas o que ainda falta na configuração base, economizando chamadas sem reduzir as regras do atendimento.

## Comportamento

- O painel apresenta apenas **Teste com IA**, inicialmente sem respostas prontas. Cada envio explícito faz uma consulta; abrir, digitar, salvar ou iniciar nova conversa não chama a IA.
- Um botão no próprio teste salva o rascunho quando necessário. Salvar não inicia inferência nem publica o perfil. A resposta usa a revisão salva e o modelo de vendas existente; Luna permanece somente na configuradora.
- Erros preservam a mensagem e não provocam retry ou fallback fictício. Há bloqueio síncrono contra envio duplo, controle de revisão, limite de histórico e quota/lease do backend. A troca de revisão limpa o histórico antigo e preserva o texto ainda não enviado.
- A configuradora conserva o estado acumulado. `updatedFields` identifica os dados alterados pela mensagem atual; somente esses dados são mesclados, com validação completa antes e depois. Remoções explícitas continuam possíveis. Empresa é normalizada pelo tenant, não pelo modelo.
- `nextRequirement` associa a pergunta a uma pendência válida. A empresa vem antes da personalização; perguntas sobre requisitos já completos são descartadas. Resposta parcial permite pergunta específica, como perguntar **quando chamar humano** após o proprietário já explicar os limites de promessas. A pergunta específica é preservada ao retomar a sessão, sem outra inferência.
- Nome da empresa selecionada e nome do assistente já informado não são solicitados novamente. Ao concluir os requisitos, a conversa encaminha à revisão, sem inventar mais perguntas obrigatórias.

## Economia e limites

Uma chamada por envio explícito, nenhuma geração em background, nenhum retry automático, seis mensagens recentes sem UUIDs/horários e a configuração acumulada completa. As instruções fixas foram compactadas preservando as regras do Motor. O orçamento de saída permanece adaptativo para evitar truncamento e chamadas desperdiçadas.

Medição estática final das instruções: 3.019 → 2.594 bytes UTF-8 (14,1% menos). Isso não mede tokens totais nem faturamento; o schema inclui os novos metadados de progressão e alterações explícitas.

O teste real mantém o Context Pack, fontes comerciais aprovadas, validador e modelo existentes da Eve. Não altera o atendimento em produção, não envia WhatsApp, não aprova preços, não agenda e não publica Playbook. Não foram adicionados cache entre empresas, troca de modelo ou cortes no contexto de segurança.

A interpretação de quais detalhes uma resposta natural contém continua sendo do modelo. O fallback para proposta de pergunta inválida é conservador; metadados não conferem autoridade comercial. Não se promete ausência absoluta de erros semânticos nem economia percentual de faturamento.

## Evidências

- Regressão antes da correção: após responder os limites, a pergunta específica proposta era substituída por “quando chamar uma pessoa **e o que não pode prometer**”. Teste falhou pelo texto repetido e passou após a correção.
- 37 testes focados de backend aprovados, incluindo retomada sem inferência, preservação de campos não alterados, remoções explícitas, OWNER/RLS, quota e rejeição de revisão antiga.
- 30 cenários E2E focados aprovados sem retry: mensagem parcial, ausência de respostas fictícias, uma consulta por envio, envio duplo, falhas, revisão nova, salvar sem chamar IA e mobile.
- Revisão independente concluída; o chamador usa geração de sessão e remount para isolamento entre empresas, além das verificações do backend.
- Smoke real aprovado na candidata: duas chamadas de Luna para resposta parcial/conclusão (2.560 tokens de entrada e 551 de saída, custo real não informado) e uma chamada isolada ao modelo de vendas DeepSeek/Eve, com resposta validada e sem envio externo. Não utilizou banco nem dados de clientes.
- Capturas com o provedor da fixture E2E: [desktop](images/assistant-real-ai-desktop.png) e [mobile](images/assistant-real-ai-mobile.png). A fixture existe somente nos testes; o servidor de produção mantém os adapters reais.

Publicação concluída: [registro operacional](../audits/2026-10-28-assistant-real-ai-production.md).
