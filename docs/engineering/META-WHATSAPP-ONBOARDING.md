# Onboarding Meta / WhatsApp — Robinson & Robinson

Data: 28/08/2026
Status: **PRODUCT DEFINITION GATE APROVADO; ativos reais continuam bloqueados até ambiente controlado funcional e smoke test preparado**.

Antes deste checklist do piloto real, concluir o ambiente e o número de teste conforme `PROVIDER-ACCOUNT-ONBOARDING.md`.

## Objetivo

Evitar que a integração real da Robinson & Robinson vire uma nova rodada de arquitetura. Quando o runtime estiver aprovado, este checklist guia apenas a vinculação dos ativos Meta e a validação do canal.

Os nomes exatos de telas/campos do painel da Meta devem ser conferidos no momento do onboarding, pois a interface do provedor pode mudar. As invariantes abaixo são do produto.

## 1. Pré-requisitos da empresa

Confirmar antes de iniciar:

- Business Portfolio que será usado pela empresa;
- acesso administrativo autorizado;
- número comercial que será conectado;
- disponibilidade para receber códigos/chamadas de verificação quando o onboarding exigir;
- nome público e informações empresariais exigidas pela Meta;
- política/aviso de privacidade e canal de contato aplicável;
- proprietário treinado sobre `AI_ACTIVE`, `HUMAN_ACTIVE`, orçamento e pagamento.

O WhatsApp comercial registrado no Playbook é a referência do piloto, mas nenhuma migração/vinculação deve ser iniciada sem confirmar que o número está pronto para o procedimento real.

## 2. Ativos Meta necessários

No onboarding real, registrar no cofre de configuração operacional — nunca no GitHub — os identificadores/segredos necessários para:

- aplicação Meta;
- WhatsApp Business Account;
- número/Phone Number ID;
- token de acesso usado pelo backend;
- App Secret para validações aplicáveis;
- verify token escolhido pela Pulso para o handshake do webhook.

O backend deve resolver o tenant pela integração/número configurado; não por `tenant_id` enviado pelo cliente.

## 3. Webhook

Antes de apontar o número real:

- backend Railway publicado e saudável;
- callback HTTPS público definido;
- verify token configurado no ambiente;
- endpoint de verificação testado;
- autenticação/validação do webhook implementada;
- idempotência por evento/mensagem externa testada;
- persistência ocorre antes de qualquer processamento que possa responder ao cliente;
- retries não geram resposta duplicada.

Só depois disso habilitar as assinaturas/eventos necessários no app Meta.

## 4. Envio

Validar primeiro em ambiente controlado:

- texto simples;
- status de envio/erro;
- imagem;
- áudio/voice note de entrada;
- documento quando fizer parte do cenário de teste;
- resposta humana pelo Painel ADM;
- bloqueio da IA durante `HUMAN_ACTIVE`;
- comportamento fora da janela de atendimento quando template for exigido.

Templates só devem ser criados para casos realmente necessários pelo MVP. Reativação outbound está fora do escopo.

## 5. Número real da Robinson & Robinson

Sequência operacional desejada:

```text
ambiente controlado aprovado
→ confirmar ativos e responsáveis Meta
→ vincular/configurar número real
→ salvar IDs/segredos apenas no ambiente
→ validar webhook sem resposta comercial automática
→ testar envio/recebimento com responsáveis
→ carregar Playbook aprovado
→ executar Client Evals aplicáveis
→ smoke test completo
→ autorização explícita de go-live
```

Durante a configuração, manter uma forma operacional de impedir resposta automática até o smoke test estar concluído.

## 6. Smoke test final do canal

O teste real precisa provar, no mínimo:

```text
cliente envia mensagem
→ webhook recebe uma vez de forma idempotente
→ mensagem persiste no tenant correto
→ IA responde usando Playbook vigente
→ resposta chega ao WhatsApp
→ conversa aparece no painel
→ cliente envia mídia
→ contexto é interpretado sem inventar fato
→ pedido de orçamento cria pendência
→ usuário autorizado aprova no painel
→ IA apresenta o valor aprovado
→ cliente envia comprovante
→ pagamento permanece PENDING_VERIFICATION
→ usuário autorizado confirma
→ oportunidade vira WON
→ conversa vira HUMAN_ACTIVE
→ nova mensagem do cliente NÃO recebe resposta da IA
```

Qualquer falha crítica interrompe a autorização do piloto.

## 7. Coexistence

Coexistence com o WhatsApp Business App está fora das dependências do MVP. Não atrasar o piloto para implementar esse caminho. Se for avaliado no futuro, precisa preservar autorização do backend e Conversation Lock.

## 8. O que não pode ficar para descobrir no dia do go-live

- URL do backend;
- segredo/verify token do webhook;
- como pausar a IA;
- como assumir conversa;
- como confirmar pagamento;
- como identificar falha de webhook;
- como reverter versão da aplicação;
- como restaurar dados;
- quem possui acesso aos provedores.

Esses itens pertencem à estrutura Pulso, não ao Playbook da tapeçaria.

## 9. Número real dedicado para testes antes do piloto

Decisão registrada em 09/09/2026: para substituir a experiência limitada do número de teste da Meta, a Pulso pode usar um número móvel real separado, inclusive eSIM, desde que consiga receber o código de verificação exigido pela Meta.

Caminho preferido para o ambiente controlado:

- usar um número novo e dedicado ao Cloud API;
- não ativar esse mesmo número primeiro no WhatsApp Business App, evitando depender de Coexistence;
- cadastrar o número no Business Portfolio/WABA controlado legítimo;
- validar SMS ou chamada de verificação;
- gerar credencial estável adequada para o backend;
- manter `SALES_WORKER_ENABLED=false` durante configuração;
- testar a partir de outro WhatsApp como cliente comum.

O WhatsApp Business App e a Cloud API podem operar no mesmo número apenas pelo fluxo de Coexistence quando a conta for elegível e o onboarding suportar esse modo. Coexistence não é necessário para validar o Pulso e continua fora das dependências do MVP. Para o smoke controlado, um número real dedicado ao Cloud API reduz variáveis e se aproxima mais da operação final do que o test phone number da Meta.

### Verificação do número dedicado

Confirmação em 09/09/2026 pela documentação oficial atual da Meta: o número usado na Cloud API deve conseguir receber **SMS ou chamada de voz**. O código de verificação é entregue pela linha telefônica, não por uma conversa no WhatsApp.

Para o caminho padrão de registro na Cloud API, um número já em uso no WhatsApp precisa ser removido do WhatsApp antes do registro. Por isso, para o eSIM dedicado ao smoke do Pulso, não ativar primeiro o WhatsApp Business App. Manter o número disponível para SMS/chamada e registrá-lo diretamente na WABA/Cloud API.
