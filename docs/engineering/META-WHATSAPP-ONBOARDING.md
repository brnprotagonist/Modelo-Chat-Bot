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

### Falha de transcrição de áudio em 13/09/2026

Durante a janela de teste contínuo, um voice note real `audio/ogg` foi recebido normalmente pelo webhook, persistido no object storage e deixou o job comercial em `generation=8`, `processed_generation=7`. A transcrição falhou antes de qualquer nova decisão de IA com `AI Gateway transcription failed with HTTP 400: 400: Unsupported gateway protocol version`.

A primeira hipótese atribuiu a falha à rota e foi publicada na PR #93, mas o retry real após o deploy mostrou que `/v1/transcription-model` responde `404`. A causa raiz correta é que o adapter manual não reproduzia todos os headers obrigatórios enviados pelo SDK oficial atual do Vercel AI Gateway. Para a rota `/v4/ai/transcription-model`, além de `ai-transcription-model-specification-version: 4` e `ai-model-id`, o request precisa enviar `ai-gateway-protocol-version: 0.0.1` e `ai-gateway-auth-method: api-key`. O teste de regressão em `provider-readiness.test.ts` fixa a rota e esses headers para evitar nova divergência do protocolo.

### Resposta do áudio após transcrição em 13/09/2026

Depois da correção de protocolo da PR #94, o mesmo voice note foi transcrito com sucesso e `message_media.processing_status` avançou para `PROCESSED`. A geração comercial foi então bloqueada pela proteção de fontes com `AI decision cited a knowledge source outside the Context Pack`. O backend se comportou corretamente ao não enviar uma resposta cuja `knowledge_sources_used` não correspondia aos identificadores autorizados.

A causa era uma lacuna entre o schema estruturado enviado ao modelo e a validação posterior do worker: o schema permitia qualquer string em `knowledge_sources_used`, enquanto o worker aceitava apenas `playbook:<versão>` e `approved_sources` da rodada. O adapter OpenAI agora cria o schema da rodada com enum restrito exatamente a esses identificadores; a validação defensiva do worker permanece intacta.

### Reprocessamento de áudio concluído em 13/09/2026

Após o merge das correções #93, #94 e #95 e a publicação automática do `main` no Railway, o voice note real recebido às 17:36:04Z foi reprocessado com sucesso. O arquivo `audio/ogg` passou de `processing_status=PENDING` para `PROCESSED`, a transcrição persistida foi: “Às vezes eu tô na rua ou então não consigo responder na mesma hora o cliente e ele acaba optando por outro por outro estabelecimento.”

O job comercial avançou para `generation=9`, `processed_generation=9`, `send_state=SENT` e `last_error=NULL`. A resposta gerada pela IA foi persistida como mensagem outbound e a Meta Cloud API reportou os callbacks `sent` e `delivered`. Isso valida no ambiente real o caminho WhatsApp voice note -> webhook -> object storage -> transcrição -> decisão da IA -> envio de resposta.
