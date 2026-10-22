# Pulso: Coexistence e jornada automatizada — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement the approved phase task-by-task. Steps use checkbox syntax for tracking.

**Goal:** validar primeiro bot e atendimento humano no mesmo número da Pulso; depois transformar configuração, contratação e ativação em uma jornada executada pelo próprio cliente.

**Architecture:** preservar Motor, Meta Cloud API, PostgreSQL multi-tenant, painel e infraestrutura existentes. A primeira entrega acrescenta o suporte necessário ao WhatsApp Coexistence e reaproveita o controle AI_ACTIVE/HUMAN_ACTIVE. Configuração comercial, cadastro público e assinatura entram em fases posteriores, cada uma com entrega e validação próprias.

**Tech Stack:** TypeScript, Fastify, React, PostgreSQL/Neon, Vitest, Playwright e transporte oficial WhatsApp conforme o caminho elegível confirmado na Fase 1. Runtime/modelo de IA permanecem os do estado atual.

**Spec:** [proposta discutida e direção aprovada](../research/2026-10-15-pulso-vendas-coexistencia-configuracao-guiada.md); pedido do proprietário em 15/10/2026 para preparar o plano antes de implementar.

**Status:** PLANO PARA REVISÃO; execução não iniciada. A direção do produto e a prioridade de Coexistence foram aprovadas na conversa. Este documento não afirma elegibilidade Meta, não habilita o número e não autoriza merge, deploy ou migração.

Data: 15/10/2026. Snapshot de código inspecionado: 2667a53d67664a8ee8cb403d90a0e83d71065fd8. A branch de documentação parte desse snapshot e contém os estudos anteriores.

## Global Constraints

- Reutilizar o Motor; não criar código de vendedor independente por empresa.
- Preservar isolamento entre tenants, autorização no backend e idempotência.
- IA silenciosa durante HUMAN_ACTIVE; envio já entregue não pode ser desfeito por um evento posterior.
- Não inventar preço, desconto, prazo, estoque, disponibilidade ou condição.
- Comprovante não confirma pagamento; WON exige a condição autorizada.
- Canal oficial; sem automação de WhatsApp Web ou API não oficial.
- Sem mudança de modelo/runtime, migração de hospedagem ou alteração do Gate nesta iniciativa.
- Primeiro teste restrito à Pulso e a contatos autorizados; Robinson/Daniel não participa desta fase.
- Planejar caminho compatível com o número confirmado; não substituir número ou provedor sem decisão explícita quando isso mudar custo ou operação.
- Respeitar AGENTS.md e ler CURRENT-STATE; informações antigas de infraestrutura não substituem o estado atual.

## Review Focus

- Número identificado como “da Pulso” já pode estar na Cloud API; confirmar cadastro e rota elegível antes de prometer conexão ao Business App.
- Mensagem humana pelo aplicativo pode ser notificada depois de um envio da IA; assumir previamente no painel continua sendo o controle mais forte.
- Repetições, eventos atrasados e lotes mistos não podem reativar o bot ou provocar respostas duplicadas.
- Alterar configuração da empresa não pode conferir autoridade para preço, pagamento ou execução de ações sem validação.
- Falha em conexão, cobrança ou etapa externa não pode aparecer para o cliente como serviço ativado.

Cada classe acima possui verificação na fase responsável. O [plano técnico de Coexistence](../superpowers/plans/2026-10-15-pulso-whatsapp-coexistence.md) detalha os testes das três primeiras.

## 1. Sequência e dependências

| Fase | Entrega | Condição para avançar |
| --- | --- | --- |
| 1. Número e viabilidade | Número, conta, caminho oficial e acesso operacional confirmados | Rota elegível documentada, sem mudança silenciosa de número |
| 2. Preparação técnica | Mensagens do app no histórico e controle humano coordenado | Testes locais de segurança, duplicidade e concorrência passando |
| 3. Teste real Pulso | App + painel + bot no número autorizado | Cenários reais aprovados e recuperação demonstrada |
| 4. Configuração pelo cliente | Manual comercial em formulário, teste e publicação | Dono configura uma empresa sem edição manual de prompt pela Pulso |
| 5. Cadastro e canal automáticos | Conta, empresa, proprietário e conexão guiada | Duas empresas independentes ativadas com isolamento comprovado |
| 6. Assinatura e consumo | Contratação, uso, renovação e cancelamento | Cobrança e direitos de uso coerentes, sem surpresa de consumo |
| 7. Aquisição e operação | Site/Instagram levando ao fluxo real | Clientes do perfil contratado conseguem chegar ao atendimento funcionando |

As fases 1–3 formam a primeira implementação. Fases 4–7 são o roteiro completo do produto; terão planos técnicos próprios e escopo limitado quando iniciadas. Elas não são pré-requisito para testar Coexistence na Pulso.

Não há prazo fechado neste plano. Aprovação/elegibilidade Meta e estado real do número podem mudar o esforço.

## 2. Fase 1 — confirmar o número e o caminho de conexão

**Objetivo:** saber exatamente o que pode ser feito com o número solicitado, antes de mudar seu registro.

- [ ] Conferir número comercial pretendido, Phone Number ID, WABA, app e tenant associados, usando fontes protegidas; não copiar segredos ao GitHub.
- [ ] Confirmar se o número está atualmente no WhatsApp Business App, apenas na API ou em outro estado.
- [ ] Confirmar acesso do proprietário ao telefone, ao aplicativo e aos ativos Meta necessários.
- [ ] Conferir elegibilidade e caminho oficial de Coexistence para essa conta.
- [ ] Preferir integração direta já disponível quando elegível; avaliar provedor oficial somente se necessário, com custo e diferenças de transporte explícitos.
- [ ] Conferir acesso a runtime, banco de teste, release e rollback sem depender de recuperar o Gate.
- [ ] Registrar o resultado e o recorte autorizado de Coexistence nos documentos de produto antes de código funcional.
- [ ] Registrar os bloqueios reais dos checks atuais; não confundir issue aberta com falha ainda presente.

**Saída:** relatório curto de viabilidade e roteiro da conexão escolhida.

**Critério de aceite:** existe um único número-alvo confirmado, um tenant correspondente, uma rota oficial executável e um procedimento de recuperação.

**Caso a rota não permita o número atual:** apresentar o procedimento suportado e os efeitos concretos para decisão do proprietário. Não desregistrar a API, excluir conta do aplicativo ou contratar outro número como tentativa automática.

## 3. Fase 2 — preparar o backend para Coexistence

**Objetivo:** receber a intervenção do dono sem o bot responder por cima.

- [ ] Introduzir ativação de Coexistence por integração, inicialmente desligada.
- [ ] Interpretar mensagens enviadas pelo Business App, validando a autenticidade do transporte.
- [ ] Associar a mensagem ao contato destinatário correto e ao tenant correto.
- [ ] Salvar mensagem como saída humana do aplicativo, sem atribuir uma identidade administrativa que não foi autenticada.
- [ ] Pausar IA naquela conversa na mesma transação que registra o evento novo.
- [ ] Preservar tratamento de envios já em andamento e resultados incertos.
- [ ] Reutilizar os botões atuais de assumir/devolver.
- [ ] Em integração Coexistence, exigir devolução explícita; não deixar o retorno automático de 15 minutos retomar a conversa do dono.
- [ ] Manter o comportamento anterior das integrações que não foram habilitadas.
- [ ] Não enfileirar histórico ou mensagem humana como se fosse uma pergunta do consumidor.
- [ ] Rodar testes de integração, autorização, isolamento, duplicidade e concorrência.

**Saída:** implementação local testada, ainda sem ligação ou mudança do número real.

**Critério de aceite:** um evento humano válido pausa apenas a conversa correta, uma repetição não produz novo efeito e nenhuma resposta automática nova começa enquanto o controle é humano.

Arquivos, interfaces, testes e commits estão no plano técnico vinculado.

## 4. Fase 3 — conectar e testar o número da Pulso

**Objetivo:** provar o fluxo em um cenário real controlado antes de ampliar o produto.

- [ ] Preparar release candidata e recuperação; registrar checks e pendências.
- [ ] Usar ambiente/tenant controlado, informações da própria Pulso e contatos autorizados.
- [ ] Confirmar que o Playbook de teste não faz o vendedor se apresentar como Robinson & Robinson.
- [ ] Após revisão do efeito concreto e autorização de publicação/conexão, publicar o candidato e executar o caminho oficial com worker pausado.
- [ ] Confirmar recebimento de eventos, envio, mídia de entrada e sincronização da mensagem manual.
- [ ] Habilitar respostas da IA somente para a janela e os contatos autorizados.
- [ ] Testar cliente → bot → dono pelo app → pausa → devolução pelo painel → próxima mensagem → bot.
- [ ] Testar também assumir antes de responder pelo painel, atraso de evento, reconexão e retomada sem replay indevido.
- [ ] Registrar resultado por cenário, versão, modelo, custos observados e dispositivos usados.
- [ ] Desabilitar a janela de teste de forma controlada e preservar as evidências sem dados pessoais desnecessários.

**Saída:** relatório de homologação do número da Pulso.

**Critério de aceite:** app e bot usam o número autorizado; mensagem do dono aparece; pausa e devolução funcionam; falhas ficam visíveis; não há interferência entre tenants nem disparos para contatos fora do teste.

**Fora desta fase:** importação integral de histórico, cadastro público, billing, editor de fluxos e redesenho do painel.

## 5. Fase 4 — permitir que o dono configure o vendedor

**Objetivo:** substituir entrevistas e edição manual de conteúdo por uma experiência guiada.

- [ ] Escolher um perfil inicial e um modo comercial, começando pelo processo próximo ao Motor atual.
- [ ] Criar campos para identidade, oferta, diferenciais, perguntas, preços/orçamento, condições e handoff.
- [ ] Separar fatos comerciais de permissões de execução.
- [ ] Reaproveitar publicação imutável de Playbook, gerando seu conteúdo a partir dos campos.
- [ ] Mostrar rascunho e exigir confirmação do dono.
- [ ] Adicionar simulação isolada com cenários de recomendação, objeção, preço, informação ausente e pedido de humano.
- [ ] Permitir corrigir e publicar uma nova versão sem PR por cliente.
- [ ] Adicionar importação de site/documento somente como acelerador do preenchimento; informação extraída exige confirmação.
- [ ] Deixar entrevista conversacional para depois, se houver evidência de que simplifica o preenchimento.

**Arquivos/pontos de partida:** apps/web/src/settings.tsx, apps/api/src/app.ts, packages/database/src/settings.ts e packages/database/src/sales.ts; docs/product/PLAYBOOK-SPECIALIZATION.md e ADMIN-PANEL.md precisam refletir o novo contrato aprovado.

**Critério de aceite:** um dono monta, testa, corrige e publica a configuração do próprio vendedor; outro tenant não consegue vê-la ou alterá-la; preço ausente continua ausente; publicação não exige um operador da Pulso no caminho comum.

## 6. Fase 5 — automatizar cadastro e conexão do canal

**Objetivo:** o cliente entrar sem criação interna de empresa.

- [ ] Reutilizar identidade, empresa e OWNER já existentes, criando uma entrada pública autorizada e idempotente.
- [ ] Mostrar etapas de ativação separadas: conta, informações, canal, teste real e IA habilitada.
- [ ] Incorporar o caminho oficial Meta já comprovado na Fase 3.
- [ ] Gerir credenciais, ativos, revogação e recuperação conforme o caminho escolhido.
- [ ] Comprovar o cenário de empresas externas com contas/autorizações independentes; número diferente não é prova suficiente.
- [ ] Apresentar incompatibilidade ou pendência de revisão como uma etapa pendente, sem prometer ativação.
- [ ] Oferecer pausa e encerramento da integração preservando a propriedade do número.

**Pontos de partida:** rotas internas de tenants/convites em apps/api/src/app.ts, apps/web/src/platform.tsx, apps/web/src/invite.tsx, packages/database/src/platform.ts e invitations.ts. Cadastro público e conexão exigem fronteiras próprias de segurança.

**Critério de aceite:** duas empresas independentes concluem a ativação usando o produto, sem copiar tokens por chat nem configurar env global por cliente; uma conexão revogada não afeta a outra.

## 7. Fase 6 — implementar assinatura e limites de uso

**Objetivo:** transformar ativação em contratação recorrente sustentável.

- [ ] Definir plano principal, franquia, excedente, usuários e suporte, usando custo observado.
- [ ] Escolher o provedor de cobrança e documentar o início do período pago.
- [ ] Vincular assinatura e direitos de uso ao tenant.
- [ ] Tratar confirmação, renovação, falha de pagamento e cancelamento por eventos idempotentes.
- [ ] Manter suspensão administrativa e restrição de cobrança com motivos distintos.
- [ ] Registrar consumo de IA, mensagens faturáveis e mídia por empresa/período.
- [ ] Mostrar consumo, alertas e o comportamento do limite antes da contratação.
- [ ] Testar eventos de cobrança repetidos, atrasados e fora de ordem, sem duplicar assinatura ou suspender um cliente pago indevidamente.
- [ ] Preservar acesso ao procedimento humano e aos dados permitidos na pausa/saída conforme o contrato.

**Critério de aceite:** o cliente entende o que paga; pagamento e acesso correspondem ao estado confirmado; cancelamento é executável; não há cobrança indevida por uma conta que nunca concluiu a ativação acordada.

Pix recebido pelo negócio de seus consumidores não substitui essa implementação.

## 8. Fase 7 — ligar site e Instagram à jornada completa

**Objetivo:** permitir descobrir, experimentar, contratar e ativar sem reunião individual no caso comum.

- [ ] Ajustar a landing à oferta efetivamente pronta e ao público inicial.
- [ ] Exibir demonstração, condições, limites e pré-requisitos.
- [ ] Direcionar Instagram e site para o mesmo fluxo real.
- [ ] Oferecer ajuda contextual nos pontos de abandono.
- [ ] Separar contato para projeto especial da contratação padrão.
- [ ] Validar um pequeno lote de clientes no mesmo pacote, sem desenvolver exceções para cada venda.
- [ ] Medir contratação, ativação, tempo até primeiro atendimento útil, suporte por conta, custo e renovação.

**Critério de aceite:** clientes elegíveis chegam do anúncio/site ao atendimento funcionando usando o caminho publicado, e os casos que exigem ajuda são identificados e mensurados.

Atendimento nativo em Instagram DM, campanhas, estoque/agenda em tempo real e integrações particulares continuam fora do primeiro pacote, salvo uma decisão posterior com escopo e receita.

## 9. Decisões já preservadas e decisões da primeira fase

**Já definido para este plano:** vendedor consultivo especializado, configuração pelo dono, Coexistence como prioridade, teste inicial na Pulso, painel amplo depois, customização especial cobrada à parte.

**A confirmar na Fase 1:** número exato e seu cadastro atual; elegibilidade; caminho direto ou provedor; acesso operacional; estado dos checks; dispositivos suportados.

Esses itens são tarefas de investigação com saída verificável, não autorização para escolher silenciosamente uma alternativa que altere número, custo ou operação.

## 10. Estado desta entrega e referências

Foi criado somente o plano e seu detalhamento técnico. Nenhuma etapa funcional foi marcada como executada; não houve deploy, envio de WhatsApp, migração, contratação de provedor ou alteração do Gate.

Fontes internas: [regras](../../AGENTS.md), [glossário](../../CONTEXT.md), [estado atual](../CURRENT-STATE.md), [gate atual](../PRODUCT-DEFINITION-GATE.md), [proposta do vendedor e Coexistence](../research/2026-10-15-pulso-vendas-coexistencia-configuracao-guiada.md).

Fonte externa para a verificação do caminho: [onboarding de Coexistence](https://docs.360dialog.com/docs/hub/embedded-signup/coexistence-onboarding). Consulta em 15/10/2026; a elegibilidade da Pulso não foi verificada no provedor.
