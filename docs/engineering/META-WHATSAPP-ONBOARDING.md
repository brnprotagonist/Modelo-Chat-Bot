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

### Número móvel ou eSIM para testes controlados

Para substituir o número de teste gerado pela Meta, preferir um número móvel ou eSIM novo, controlado pela Pulso, capaz de receber SMS ou ligação de verificação. Registrar esse número diretamente como business phone number da WhatsApp Business Platform / Cloud API.

Não ativar primeiro esse número no app WhatsApp Business como caminho padrão do Pulso. A documentação oficial da Meta atualizada em 21/05/2026 informa que números já em uso no WhatsApp precisam ser removidos do WhatsApp antes do registro convencional na Cloud API. O caminho de coexistência é separado e continua fora do MVP.

O eSIM pode permanecer ativo no aparelho para receber SMS e chamadas de OTP. Depois do registro na Cloud API, o envio e recebimento das conversas do bot passam pela plataforma e pelo backend Pulso, não por uma sessão comum do app WhatsApp Business.

Um número virtual dedicado também pode ser usado no smoke se permanecer sob controle da Pulso e conseguir receber o OTP por SMS ou voz. Não usar números temporários, compartilhados ou vendidos apenas para uma ativação. O fornecedor deve manter o número acessível para uma eventual nova verificação da Meta. Detalhes e fontes: `docs/research/2026-09-10-whatsapp-virtual-number-testing.md`.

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
