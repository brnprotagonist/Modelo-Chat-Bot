# Decisões do produto e arquitetura

## 1. Função principal do produto — DECIDIDA

O Modelo Chat Bot será um **vendedor virtual especializado por empresa**. A meta é substituir a maior parte do primeiro atendimento comercial humano, mantendo capacidade de handoff quando necessário.

Não haverá um código independente para cada cliente. Um motor único será especializado por meio de Playbook Comercial, conhecimento e configurações por empresa.

## 2. Canal — DECIDIDA

- WhatsApp Business Platform / Cloud API oficial da Meta.
- Integrações baseadas em WhatsApp Web não fazem parte da arquitetura principal.

## 3. Runtime e modelo de IA — DECIDIDOS, COM MODELO OPERACIONAL INTERCAMBIÁVEL

A Pulso usa um único Sales Brain por turno. O runtime atual é **Eve** e o modelo é acessado pelo **Vercel AI Gateway**. O modelo operacional vigente fica registrado em `docs/CURRENT-STATE.md` para evitar que este documento de decisões fique obsoleto a cada benchmark.

Não existe roteamento autônomo entre modelos no MVP. Trocar o modelo ou o runtime exige comparação no mesmo conjunto de evals e não pode alterar Meta, banco, painel, Playbooks ou guardrails. O caminho legado permanece apenas como rollback operacional enquanto o piloto valida Eve.

A escolha inicial por OpenAI/Luna permanece documentada em `docs/research/2026-08-22-ai-provider-and-infrastructure.md` como histórico, não como configuração atual.

## 4. Dados e autenticação — DECIDIDOS VIA PR #40

- PostgreSQL gerenciado pelo **Neon**.
- Um projeto compartilhado do Modelo Chat Bot, com isolamento lógico por tenant.
- Autenticação administrativa inicial por **Neon Managed Better Auth**, com e-mail, senha e recuperação.
- O provedor de autenticação prova identidade; tenant e permissões continuam sendo autorizados pelo domínio do Modelo Chat Bot.
- Dados e configurações permanecem isolados por empresa.

## 5. Hospedagem — DECIDIDA VIA PR #40, ATUALIZADA PELA #197

- Backend e webhook compartilhados na **OCI gratuita**, com serviço supervisionado e HTTPS via **Cloudflare Tunnel**.
- Infraestrutura compartilhada entre tenants no piloto; não criar VM ou backend independente por cliente.
- Railway deixou de fazer parte do caminho operacional em 25/09/2026 após o término do trial e o cutover autorizado da issue #197.
- Alta disponibilidade complexa fica fora do MVP enquanto não houver necessidade comprovada.
- O endpoint operacional vigente deve ser lido em `docs/CURRENT-STATE.md`.

## 6. Cloudflare — DECIDIDA VIA PR #40

Cloudflare continua responsável por **Pages** no frontend do painel e DNS/TLS. Mídia/backups usam object storage privado compatível com S3; Backblaze B2 é o padrão do ambiente controlado desde 01/09/2026.

Fonte operacional: `docs/SAAS-BOOTSTRAP.md`.

## 7. Painel — DECIDIDO

O Painel ADM seguirá com fidelidade máxima a referência visual aprovada em 26/08/2026. Sidebar, tela `Hoje`, lista de conversas, chat, contexto comercial, orçamento, pagamento e funil seguem a composição da imagem. `Equipe` fica dentro de `Configurações` para preservar a navegação aprovada.

Mobile e desktop terão paridade funcional. O painel oferece temas Claro, Escuro e Automático do sistema, sem mudança de estrutura entre temas. A tela `Métricas` terá o mesmo conteúdo em mobile e desktop: atendidos no mês, fechamentos, valor confirmado, orçamentos aguardando aprovação, taxa orçamento → venda, tempo até orçamento, pagamentos pendentes, handoffs e motivos de perda.

Contrato visual/funcional: `docs/product/ADMIN-PANEL.md`.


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


## 9. Motor comercial — DECIDIDO PARA O MVP

Foi aprovado o **Vendedor Consultivo Adaptativo** como método-base do motor. Também estão decididos: recomendação ativa com fundamento no Playbook, perguntas enxutas, personalidade de especialista próximo, espelhamento moderado, respostas curtas, protocolo AICRA, Next Best Action adaptativa, fechamento progressivo, uma única tentativa de recuperação após recusa e persuasão somente com fatos reais.

A Rodada 3 fechou os tratamentos para preço alto, concorrente mais barato, outro decisor, falta de condição financeira, confiança, desconto, urgência, pedido de preço imediato e saudação simples. A qualificação do MVP será **frio/morno/quente + sinais + motivo + Next Best Action**, sem score `0–100`. A temperatura é dinâmica.

A Rodada 4 fechou a **memória comercial**: fatos separados de inferências, contato separado de oportunidade, resumo comercial vivo, histórico de orçamento sem reutilização automática de preço e isolamento absoluto por empresa. A decisão mais recente retirou também a reativação manual do MVP: o bot não inicia contato com leads antigos. Se o próprio cliente voltar, a memória permitida ajuda a retomar o contexto. Campanhas outbound ficam para uma fase futura.

A Next Best Action não pode pular informações mínimas exigidas pelo Playbook para orçamento.

Para o primeiro MVP, o comportamento comercial necessário está fechado. Adaptação específica de empresa permanece no Playbook; novas regras globais só entram com evidência dos pilotos e evals.

Ver `docs/product/SALES-ENGINE.md`.


## 10. Esqueleto padrão + especialização por Playbook — DECIDIDA

Todo bot nasce a partir do mesmo **Esqueleto Padrão do Motor**, que concentra comportamento comercial reutilizável: Vendedor Consultivo Adaptativo, AICRA, Next Best Action, qualificação, memória, orçamento, fechamento e handoff. Reativação outbound não faz parte do primeiro MVP.

A empresa contratante não recebe um código/bot redesenhado do zero. Suas respostas, materiais e regras alimentam um **Playbook Comercial**, que especializa o esqueleto com conhecimento e operação reais daquela empresa.

Regra de produto: característica específica de um cliente permanece no Playbook; só vira capacidade do esqueleto quando for reutilizável de forma justificável.

Ver `docs/product/BOT-SKELETON.md`, `docs/product/PLAYBOOK-SPECIALIZATION.md` e `docs/templates/PLAYBOOK-COMERCIAL.md`.


## 11. Evolução do agente por evals — DECIDIDA

A estratégia oficial será **Sales Brain Eval-Driven**. O produto utilizará Core Sales Evals para o esqueleto e Client Evals derivados do Playbook de cada empresa. Conversas reais, takeovers humanos e motivos de ganho/perda alimentam sugestões de melhoria, mas nenhuma alteração entra automaticamente em produção.

Também foram aprovados como comportamentos do vendedor: **Value Mirror, Friction Killer, Trust Stack, Buyer Control Check, Curiosity Signal e No Price Dodging**. Context Pack é a direção de design para fornecer somente conhecimento relevante a cada resposta.

Em 22/09/2026 foi aprovado o uso do **Eve** como runtime single-agent do Sales Brain. A decisão não transforma a Pulso em uma arquitetura multiagente e não desloca a autoridade do Motor: cada turno Eve recebe somente o Context Pack atual, devolve uma `SalesTurnDecision` estruturada e é descartado. Estado, memória, aprovações e ações continuam no backend Pulso. O runtime anterior fica disponível apenas como rollback operacional.

Fine-tuning fica fora do MVP e só será reconsiderado com volume real, falha recorrente e eval que prove ganho. A otimização deve buscar **vendas boas e cumpríveis**, não conversão bruta a qualquer custo.

Ver `docs/product/BOT-SKELETON.md` e `docs/research/2026-08-22-sales-ai-training-and-conversion.md`.


## 12. Base de conhecimento + Multimodal Sales Core — DECIDIDA

Foi aprovada a abordagem **Multimodal Sales Core** para o esqueleto do MVP. Texto, áudio, imagem e documentos entram no mesmo pipeline comercial, passando por interpretação estruturada, conhecimento autorizado, SalesTurnDecision e validações antes de qualquer ação.

Também estão decididos: Knowledge Source Registry, versionamento/validade, hierarquia de autoridade, Knowledge Gap/Conflict, web search livre desativada para fatos específicos da empresa, Message Burst Collector, transcrição de voice notes, visão com separação fato/inferência, documentos do cliente como untrusted input, assets aprovados, botões/listas como Friction Killer, actions por risco, Conversation Lock, guardrails em camadas, fallbacks explícitos, suporte técnico a retenção/exclusão e Core Evals multimodais.

Ficam fora do primeiro MVP: resposta em áudio padrão, clonagem de voz, geração de imagens, vídeo como fluxo comercial principal, fine-tuning, multiagentes complexos e autonomia financeira irrestrita.

Ver `docs/superpowers/specs/2026-08-22-multimodal-sales-core-design.md`.


## 13. Close Engine — cobrança Pix e verificação — DECIDIDA

O primeiro MVP usará **Pix como caminho padrão de cobrança quando o Playbook da empresa autorizar**. O bot envia valor/sinal e dados Pix aprovados, pede comprovante e cria uma Solicitação de Verificação de Pagamento com contexto de cliente, oportunidade e orçamento.
O Playbook permanece responsável por autorizar Pix e definir a condição comercial. A chave Pix e o favorecido atuais são administrados pelo proprietário em `Configurações > Pagamento`; somente a chave padrão ativa é exposta ao Sales Brain. Isso permite trocar dados de recebimento sem republicar o Playbook.

O comprovante nunca confirma pagamento automaticamente. O ADM autorizado recebe o comprovante com resumo do pedido e pode confirmar, apontar valor divergente, marcar como não localizado ou assumir a conversa. Cartão, boleto e outros meios seguem para `HANDOFF_PAYMENT` e são conduzidos pelo ADM.

Uma integração bancária/PSP futura poderá substituir a confirmação manual por webhook confiável sem alterar o restante do fluxo.

Ver `docs/product/CLOSE-ENGINE.md`.


## 14. Pós-pagamento e handoff definitivo — DECIDIDO

No primeiro MVP, quando o pagamento exigido for confirmado, a oportunidade passa a `WON`, o contato passa a ter relação comercial `CLIENTE` e o painel pode exibi-lo como **Cliente — Nome**. O ADM recebe notificação com resumo da venda e a conversa muda para `HUMAN_ACTIVE`.

A partir desse ponto a IA fica silenciosa para aquela oportunidade. O dono/ADM conduz dúvidas, retirada, entrega, fotos, vídeos e demais interações pós-venda. Não existe retorno automático para a IA nessa oportunidade fechada. Uma nova necessidade futura do mesmo contato pode criar nova oportunidade e voltar ao fluxo comercial do bot.

Ver `docs/product/CLOSE-ENGINE.md`.

A regra de `WON` também está aprovada: no fluxo do primeiro MVP, pagamento confirmado por fonte autorizada encerra a etapa comercial. A oportunidade vira `WON`, o contato passa a `CLIENTE`, o ADM é notificado e a conversa fica `HUMAN_ACTIVE` sem retorno automático da IA naquela oportunidade.


## 15. Privacidade, retenção e métricas do piloto — DECIDIDAS

Foi aprovada a estratégia **Lean Privacy + Outcome Metrics**.

Defaults do primeiro MVP:

- fotos, áudios e documentos brutos: 30 dias após encerramento da oportunidade;
- mensagens e transcrições: 90 dias após encerramento;
- memória comercial estruturada: 12 meses desde a última atividade;
- logs técnicos comuns: 30 dias;
- auditoria comercial crítica: 12 meses;
- registros de incidentes: prazo regulatório aplicável.

Também estão aprovados: minimização de dados, dados sensíveis fora da memória por padrão, aviso de privacidade simples, fluxo `PRIVACY_REQUEST` com decisão do ADM/controlador, isolamento por tenant e auditoria de ações críticas.

A métrica principal do piloto será `QUOTE_TO_WON_RATE`. O scorecard inclui Conversation → Quote, tempo até Quote Ready, intervenções humanas antes de WON, motivos de perda, falhas críticas, knowledge gaps, handoffs inesperados, perguntas repetidas e custo por WON. Falhas críticas têm alvo zero e não podem ser compensadas por aumento de conversão.

Não haverá meta percentual de crescimento inventada antes de baseline real. As primeiras 50–100 saídas/conversas relevantes do piloto terão revisão manual intensiva para alimentar os evals.

Ver `docs/product/PRIVACY-RETENTION.md`, `docs/product/PILOT-METRICS.md` e `docs/superpowers/specs/2026-08-22-privacy-retention-pilot-metrics-design.md`.

## 16. Controle de acesso do piloto — DECIDIDO

O primeiro piloto começa com somente o proprietário como usuário administrativo. O proprietário pode adicionar integrantes e conceder permissões granulares para assumir chat, aprovar pagamentos, visualizar orçamentos, aprovar/rejeitar orçamentos e gerenciar equipe.

A permissão de gerenciar equipe pode ser delegada a outro integrante para administrar os demais membros, sem transferir a propriedade da conta. Mudanças de permissão têm efeito imediato.

Ver `docs/product/ACCESS-CONTROL.md` e `docs/PILOT.md`.

### Validade do orçamento da Robinson & Robinson — DECIDIDA

Estimativas e valores finais têm validade de **7 dias corridos**. Dentro do prazo, o bot pode continuar usando o orçamento somente sem mudança de escopo. Após o vencimento, o valor é histórico e exige revalidação/atualização humana antes de voltar a ser apresentado como vigente. Mudança relevante de escopo invalida antes do prazo.

### Cancelamento após sinal — DECIDIDO

Qualquer pedido de cancelamento depois do pagamento do sinal exige análise humana. O bot não decide nem promete devolução, retenção parcial/total ou percentual. A decisão autorizada deve considerar o estágio real do serviço, compra de materiais e demais circunstâncias do pedido.

### Desconto da Robinson & Robinson — DECIDIDO

No primeiro piloto não existe percentual, faixa ou teto de desconto pré-autorizado para a IA. Todo desconto é decidido caso a caso pelo proprietário ou por integrante com `APROVAR_REJEITAR_ORCAMENTOS`. A IA pode trabalhar a objeção e o valor percebido, mas só apresenta redução de preço depois de aprovação humana explícita.

### Parcelamento e juros da Robinson & Robinson — DECIDIDOS

No primeiro piloto a IA não define quantidade de parcelas, não calcula juros e não promete parcelamento sem juros. A condição exata é informada por humano para cada orçamento e a IA apenas repassa o que foi aprovado. Condições anteriores não viram regra automática. A condição padrão continua 50% de sinal e 50% na entrega, salvo aprovação humana diferente no caso concreto.

### Garantia e retrabalho da Robinson & Robinson — DECIDIDOS

A IA pode informar a garantia de serviço de 90 dias. Em uma reclamação, coleta identificação, descrição e fotos/vídeo quando úteis, mas não admite culpa, não confirma cobertura e não promete reparo/retrabalho automaticamente. O responsável humano decide causa e cobertura; quando aprovado como garantia, define avaliação e eventual retrabalho. Casos fora dos 90 dias e garantias de materiais também exigem análise humana.

### Horário humano do piloto — DECIDIDO

A disponibilidade humana padrão para aprovações, pagamentos, garantia e takeover é **segunda a sábado, 08:00–18:00**. Aos domingos o atendimento humano fica sob disponibilidade, sem promessa de resposta imediata. O bot continua atendendo 24/7 e, fora do horário humano, coleta contexto e encaminha as pendências necessárias. A agenda operacional de visitas/retiradas/entregas permanece flexível e separada dessa janela administrativa.

### Identidade e canais do piloto — DECIDIDOS

O proprietário inicial é **Daniel Prado** e o WhatsApp comercial para clientes é **+55 13 99732-4724**. O contato pessoal do proprietário é exclusivamente interno e está separado da base cliente-facing. O endereço textual oficial foi confirmado como **Rua Ayrton Senna da Silva, 278, Bertioga, SP**; o link de Google Maps permanece como referência de localização.

### CNPJ da Robinson & Robinson — ADIADO

O CNPJ não está disponível nesta etapa e será cadastrado posteriormente. Ele não deve ser preenchido por inferência ou por pesquisa pública. Até confirmação direta, a IA não informa CNPJ ao cliente. Para o Product Definition Gate, isso deixa de ser bloqueio funcional do Playbook; eventuais requisitos de verificação de provedores serão tratados no onboarding técnico.

### Referências de catálogo da Robinson & Robinson — DECIDIDAS

Foi aprovado o uso como referência de uma curadoria baseada exclusivamente nas páginas oficiais citadas pelo proprietário: Antuarte, Wiler-K, Karsten/Acquablock, Cipatex e Nobeltex. O conjunto controlado está em `docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md`. O MVP usa nomes, características verificadas e links oficiais; não espelha automaticamente imagens externas nem usa preço/estoque do fornecedor como informação comercial da tapeçaria.

### Identidade pública do assistente — DECIDIDA

O bot se identifica de forma transparente como **Assistente virtual da Robinson & Robinson**. Não usa nome humano e nunca finge ser Daniel Prado ou outro integrante da empresa. Depois da apresentação inicial, conversa naturalmente sem repetir a identidade a cada mensagem.

### Exemplos finais e Client Evals — DEFINIDOS

Os exemplos finais estão em `docs/clients/tapecaria-robinson-robinson/CONVERSATION-EXAMPLES.md` e os cenários machine-readable em `docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json`. O runner já está conectado ao runtime do Motor e roda junto dos Core Evals usando os seams aprovados na spec.

### Notificações operacionais críticas — DECIDIDAS

Toda ação que depende de humano para o cliente continuar, e toda verificação/decisão de pagamento, gera notificação imediata. O sistema direciona a pendência ao proprietário e aos integrantes com permissão compatível com a ação. A notificação permanece acionável até resolução e não é encerrada só porque foi lida. A cadência aprovada é: imediato, 3 minutos, 10 minutos e depois a cada 30 minutos enquanto a pendência continuar aberta. A repetição para quando alguém assumir ou resolver.

Não transformar cada mensagem recebida em alerta. A regra de urgência vale para bloqueios reais do fluxo: orçamento/condição comercial, pagamento, pedido de humano, garantia/reclamação/conflito, knowledge gap técnico bloqueante e falha crítica de envio/IA.

### Regra de `LOST` — DECIDIDA

A IA nunca marca uma oportunidade como `LOST` sozinha. Ela pode sugerir encerramento e motivo, mas a decisão final é humana. O painel exige motivo entre preço, timing/adiou, concorrente, confiança, sem orçamento/condição financeira, sem fit, sem resposta ou outro com nota curta.

Não marcar `LOST` apenas por `vou pensar`, silêncio curto, pedido de desconto, pagamento não localizado ou orçamento vencido. Se o cliente retornar, o histórico continua disponível e o sistema decide pelo contexto se reabre ou cria nova oportunidade, sem reaproveitar automaticamente preço antigo.

### Baseline do piloto da Robinson & Robinson — DECIDIDO

As métricas históricas ficarão em branco. Não haverá backfill, estimativa ou tentativa de reconstruir conversão, volume ou ticket anteriores. A coleta começa na ativação do bot e o primeiro período observado cria o baseline real para as métricas oficiais do piloto.

## 17. Publicação e versionamento do Playbook — DECIDIDOS

No primeiro piloto, o proprietário solicita alterações, mas não edita nem publica o Playbook diretamente. A equipe interna da Pulso valida a mudança e publica uma nova versão. Versões publicadas são imutáveis; correções geram nova versão. O painel mostra versão ativa e fontes aprovadas. Rollback é operação interna da Pulso para uma versão previamente aprovada e não possui botão self-service no tenant.

Publicação de Playbook não é concedida por `GERENCIAR_EQUIPE` nem por outra permissão operacional do tenant.

## 18. Bloqueios reais antes do smoke e do piloto

As decisões de produto, o Playbook v0.4, o Product Definition Gate, a spec e os tickets verticais já foram concluídos. Os tickets #51 a #61 estão implementados em PRs empilhadas. O #62 concentra a preparação do ambiente controlado.

Os bloqueios restantes são operacionais, não novas decisões de produto:

1. **OpenAI real** — saldo e credencial do projeto `pulso-controlled`, adiados até o gate final de provedores.
2. **Object storage real** — criar o bucket privado S3 compatível e validar upload/delete/lifecycle no smoke multimodal. Backblaze B2 é o padrão controlado; não exige cartão no cadastro atual.
3. **Meta real apta ao Brasil** — usar entidade comercial legítima, sem inventar dados para passar verificação.
4. **Smoke real** — validar OpenAI, WhatsApp e mídia com providers reais, sem fakes.
5. **Piloto Robinson & Robinson** — conexão do número real e go-live exigem autorização explícita separada.

Até esse gate, continuar somente com validações sem custo e adapters determinísticos.

## 19. Fluxo final até o piloto — CONFIRMADO

```text
implementação + testes determinísticos
→ Core Evals + Client Evals
→ ambiente controlado pronto com worker pausado
→ ativar provedores no último gate
→ onboarding:check smoke
→ smoke real ponta a ponta
→ revisar custo e falhas críticas
→ autorização explícita do piloto
→ conectar Robinson & Robinson
→ piloto real
```

O smoke controlado não autoriza piloto automaticamente.

## 20. Estado da implementação

A implementação funcional do MVP já avançou pelos tickets #51 a #61, todos em PRs empilhadas. O ticket #62 está na fase de prontidão operacional. O estado detalhado fica em `docs/GO-LIVE-CHECKLIST.md`.

A cadeia de PRs não deve ser mergeada, publicada como piloto ou conectada ao número real da Robinson & Robinson sem a autorização correspondente.
