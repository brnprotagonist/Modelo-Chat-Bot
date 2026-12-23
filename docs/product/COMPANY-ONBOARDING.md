# Cadastro, assinatura e conexão do WhatsApp

Status: **DECIDIDO EM 14/11/2026**
Fonte: decisões do Brian na issue #347.
Substitui a regra "convite é a única entrada de OWNER".
Caminho futuro: PR #282.

## Contrato

O cadastro público cria a conta e a empresa, e o usuário passa a ser o `OWNER` dessa empresa. A empresa nova começa só com o nome.

Convites continuam funcionando para `MEMBER`. Login e convite existentes mantêm seus vínculos, e o login nunca cria empresa.

Operador e suporte da Pulso não usam o cadastro self-service.

## Jornada

1. O cliente cria a conta no cadastro público.
2. A empresa nasce só com o nome, editável no Perfil da empresa.
3. Os Primeiros passos conduzem a empresa até a primeira conversa real.
4. Depois de conectar o WhatsApp, o proprietário liga a IA.

O passo 1 abre o Meu Assistente. O passo 2 acontece no simulador, não no WhatsApp real. O passo 4 abre a conexão do WhatsApp. A assinatura só é cobrada depois do teste grátis.

Ao voltar ao painel, o cliente cai no passo em que parou.

## Primeiros passos dentro do painel

Arquivo: `apps/web/src/first-steps.tsx`.

A lista fica no menu lateral no computador e em um cartão na página `Hoje` no celular. A ordem é:

1. `Explicar o negócio`;
2. `Testar a IA com 3 perguntas`;
3. `Publicar o assistente`;
4. `Conectar o WhatsApp`;
5. `Ligar a IA`;
6. `Primeira conversa real`.

Com cobrança ligada, o passo `Conectar o WhatsApp` vira `Assinar e conectar`.

Cada passo abre a página real do painel. A lista tem barra de progresso e comemora ao publicar e na primeira conversa real. O progresso é derivado dos fatos do banco, nunca de um estado de tour (`packages/database/src/setup-assistant.ts`). A lista some quando tudo termina e pode ser reaberta pelo menu da conta.

Conectar o WhatsApp nunca liga a IA.

Empresa criada fora do cadastro público, como o piloto e o convite, não tem a lista.

## Tour guiado

Arquivo: `apps/web/src/tour.tsx`.

O tour abre na primeira visita de cada tela e tem de dois a quatro destaques. Ele mostra `Pular`, `Próximo` e `Concluir`, e fecha com `Esc`. O menu da conta tem `Rever o tour`. O estado fica no backend, por usuário. As animações respeitam `prefers-reduced-motion`.

## Estudar o site

Arquivos: `apps/web/src/assistant-configurator.tsx` e `apps/api/src/site-reader.ts`.

No Meu Assistente, o dono informa o site da empresa e usa `Estudar site`. O assistente lê até cinco páginas públicas em http(s), dentro do limite de tamanho.

O rascunho recebe os campos encontrados com a marca `Vindo do site`. Preços e prazos do site aparecem como `Confirme este preço` até o dono aprovar. A IA continua usando só o Playbook ou o catálogo publicado.

## Meu Assistente obrigatório e portão de ativação

Arquivos: `apps/api/src/assistant-configurator.ts`, `apps/api/src/assistant-company.ts`, `packages/database/src/setup-assistant.ts`, `apps/web/src/assistant-configurator.tsx`, `apps/web/src/assistant-publish-review.tsx` e `apps/web/src/setup-assistant.tsx`.

O Meu Assistente tem três perguntas obrigatórias de política comercial:

- `Você dá desconto?` — não, ou sim até X% à vista no Pix;
- `Parcela?` — não, ou sim até N vezes no cartão, com ou sem juros;
- `Pede sinal ou entrada?` — não, ou sim, X%.

As respostas ficam na configuração da empresa (`company_configuration`, jsonb), no bloco `commercialPolicy`: `discount { offered, maxPercentPix }`, `installments { offered, maxInstallments, withInterest }` e `deposit { required, percent }`. Cada bloco começa `null` (pergunta em aberto). Desconto e sinal aceitam percentual inteiro de 1 a 100; parcelamento aceita de 2 a 24 vezes. A conversa do Meu Assistente preenche a política com a mesma chamada de IA que já configura a empresa, inclusive numa frase como “dou 5% no Pix e parcelo em 3x”.

A IA só liga e o perfil só publica com **todas** as perguntas obrigatórias respondidas: identidade, negócio, objetivo, preços, dados do cliente, encaminhamento humano e as três da política. O portão vale para todas as empresas. A API recusa ligar a IA e publicar com `409 assistant_incomplete` e a lista `missing` das perguntas abertas (`missingMandatoryAssistantQuestions`, em `packages/database/src/setup-assistant.ts`). O painel mostra a lista onde ficam os botões de ligar e publicar, e cada item leva à pergunta no Meu Assistente. A publicação só é recusada para o perfil novo; restaurar uma versão anterior continua permitido.

O portão não pausa a IA em operação sozinho: a pausa no worker é uma tarefa separada. A política comercial também ainda não entra no Context Pack; isso é tarefa separada.


## Estados

### Jornada

- _Em preparação_: a empresa existe, mas os Primeiros passos ainda não terminaram.
- _Pronta para ligar a IA_: os Primeiros passos terminaram e a conexão está ativa. A IA continua desligada.
- _Em operação_: o proprietário ligou a IA.

### Assinatura

Os estados são `ativa`, `pendente`, `pausada` e `cancelada`. A definição de cada um está em `CONTEXT.md`.

O plano é mensal e único, com preço configurável ainda em aberto.

### Teste grátis

A empresa do cadastro público tem 7 dias de teste grátis, contados da primeira vez que liga a IA.

Durante o teste, conectar o WhatsApp e ligar a IA não exigem assinatura.

Desligar e religar a IA não reinicia o teste.

Depois do teste, sem assinatura válida, a IA pausa e o WhatsApp continua conectado. Ligar a IA de novo exige assinatura válida.

Empresa fora do cadastro, como piloto e convite, não tem teste grátis.

O pagamento fica atrás de `BILLING_ENABLED`, desligado por padrão.

Desligado, a API sobe sem variáveis `STRIPE_*`. Criar checkout, abrir o Portal e cancelar respondem `billing_disabled`. A leitura da assinatura continua funcionando.

Ligado, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID` e `PLATFORM_ALERT_EMAIL` são obrigatórias. Sem elas, a API não sobe. `STRIPE_PLAN_PRICE_CENTS` tem 19700 como padrão. O pagamento (cartão e Pix Automático) acontece no Checkout hospedado da Stripe, numa página só, e a gestão fica no Customer Portal; a Pulso nunca recebe número de cartão.

### Conta Kapso

Os estados são `Disponível` e `Em uso`, definidos em `CONTEXT.md`.

### IA

A IA começa desligada. Conectar o WhatsApp nunca liga a IA.

Depois de ligada, a IA responde apenas mensagens novas. A pausa de 15 minutos por mensagem do proprietário pelo app continua valendo (#334).

## Conexão do WhatsApp

A Pulso usa a Kapso como ponte de coexistência até a Meta aprovar a Pulso como Tech Provider.

A conexão é só de coexistência, com `meta_billing_mode=customer_managed`. Não há migração para API exclusiva.

A página é hospedada pela Kapso, aberta na mesma aba, em português e com as cores da Pulso. Ao terminar, o cliente volta ao painel.

A tela orienta o cliente a não compartilhar conversas. Se o histórico vier, a Pulso guarda só os contatos.

A palavra "Kapso" não aparece na interface do cliente. O produto fala em "WhatsApp" e "conectar o WhatsApp".

Várias contas gratuitas são um risco aceito pelo Brian. A reserva também aceita chaves de projetos pagos.

## Assinatura

A cobrança usa a Stripe, num plano mensal único de R$ 197,00. No preço de inauguração, o 1º mês sai por R$ 79,90 para a empresa que nunca assinou. O preço fica no Perfil da empresa.

### Pix Automático e cartão

Os dois são cobrados no Checkout hospedado da Stripe, numa sessão só de assinatura: o pagador escolhe cartão ou Pix. No Pix Automático, ele autoriza uma vez no aplicativo do banco e os ciclos seguintes são debitados sem QR code novo; o mandato tem valor fixo mensal. O número do cartão nunca passa pelo servidor da Pulso.

A gestão da assinatura (trocar cartão, ver faturas, cancelar ao fim do período) fica no Customer Portal da Stripe, aberto pelo painel.

Não existe débito. O teste grátis com WhatsApp real vale por 7 dias para a empresa do cadastro público; depois dele, a assinatura libera a IA.

### Cancelamento

O botão de cancelar fica no Perfil da empresa e vale até o fim do mês pago.

A Pulso cancela a assinatura na Stripe pela API (ao fim do período pago). O Brian recebe o alerta de cancelamento para conferir o caso no painel da Stripe.

## Falhas

### Reserva vazia

Sem Conta Kapso `Disponível`, a conexão não começa. O painel explica a indisponibilidade e o Brian recebe o alerta para cadastrar outra conta.

### Conexão cancelada ou falhou

A Conta Kapso continua vinculada à empresa. A próxima tentativa reutiliza a mesma conta, e a reserva não perde a conta.

### Pagamento pendente

A assinatura fica `pendente` e o painel mostra uma faixa com o vencimento. A IA continua respondendo dentro da tolerância.

### Atraso de 5 dias

Depois de 5 dias de atraso, a assinatura fica `pausada`. A IA pausa e o WhatsApp continua conectado.

### Atraso de 30 dias

Com 30 dias sem pagar, a assinatura é `cancelada`. A Conta Kapso volta para a reserva.

### Conexão caída

O painel e o e-mail avisam o proprietário. O botão **Reconectar** abre a página da Kapso de novo.

## Alertas

- 800 mensagens do bot no mês em um número: o proprietário recebe o aviso para cadastrar cartão na Meta.
- 1.600 mensagens no mês em uma conta Kapso: o Brian recebe o aviso.
- Reserva com uma conta ou vazia: o Brian recebe o aviso.

## Caminho direto futuro

O PR #282 descreve o caminho direto pela Meta e continua como referência. Ele permanece em standby e não é removido.

Quando a Meta aprovar a Pulso como Tech Provider, o caminho direto substitui a Kapso. O vocabulário deste documento continua o mesmo.

## Fora desta decisão

- O preço da assinatura é R$ 197,00 por mês, configurado no produto/preço da Stripe e no mandato do Pix Automático.
- Reativação outbound continua fora do MVP.
- O modo escuro do painel fica para depois.
