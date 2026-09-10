# Número virtual para o primeiro smoke real do WhatsApp

Data: 2026-09-10

## Pergunta

A Pulso pode usar um número virtual, sem SIM físico, para registrar um número controlado na WhatsApp Business Platform / Cloud API e executar os primeiros testes reais?

## Resposta curta

Sim, desde que seja um número dedicado e controlado pela Pulso, capaz de receber o código de verificação por SMS ou chamada de voz. A Meta não exige um SIM físico no fluxo documentado. O requisito operacional é provar controle do número e conseguir receber a verificação.

Um serviço de SMS descartável, número compartilhado ou aluguel curto não deve ser usado. Ele pode ser reciclado, já ter histórico no WhatsApp, deixar de receber OTP ou ser perdido depois do cadastro.

## Fonte primária

A documentação oficial da Meta na coleção WhatsApp Business Platform do Postman informa que o número precisa ser verificado e que o código pode ser solicitado por `SMS` ou `VOICE`.

Fonte: https://www.postman.com/meta/whatsapp-business-platform/request/lr3hsxr/request-verification-code

O guia oficial de onboarding do WhatsApp Business Platform diz que o negócio deve usar um número dedicado capaz de receber chamada ou SMS para verificação, em formato internacional, não previamente usado na WhatsApp Business Platform e que não seja toll-free nem short code. Se o número já estiver ligado a uma conta WhatsApp, ele deve ser removido antes do registro convencional na Platform.

Fonte: https://whatsappbusiness.com/wp-content/uploads/2026/04/Onboarding-to-the-WhatsApp-Business-Platform.pdf

O mesmo guia inclui a verificação da empresa como etapa do onboarding e exige que o display name represente corretamente a empresa e seja coerente com a marca pública.

## Regra para o Pulso

Para o smoke controlado, aceitar um número sem SIM físico somente quando todos estes pontos forem verdadeiros:

- número exclusivo, não compartilhado com outros clientes;
- posse de médio/longo prazo, sem expiração imediata após receber um único SMS;
- recebe SMS ou chamada de voz de verificação;
- o fornecedor confirma suporte a OTP do WhatsApp/Meta;
- número não está ativo em outra conta WhatsApp e não possui bloqueio conhecido;
- não é short code nem número toll-free;
- a Pulso consegue recuperar o acesso ao número se a Meta solicitar nova verificação no futuro.

Preferência operacional:

1. eSIM móvel novo de operadora/MVNO, quando disponível;
2. número virtual dedicado de longo prazo que suporte SMS ou voz;
3. nunca usar serviço de SMS temporário/descartável como número do bot.

## Fluxo recomendado para o primeiro teste

1. adquirir o número controlado;
2. não ativá-lo primeiro no app WhatsApp Business;
3. adicioná-lo como business phone number na WABA controlada;
4. solicitar OTP por SMS ou voz e verificar o número;
5. definir o PIN de two-step verification durante o registro na Cloud API;
6. obter e guardar de forma segura `Phone Number ID`, WABA ID e token válido;
7. apontar o webhook da Meta para o backend Railway do Pulso;
8. manter `SALES_WORKER_ENABLED=false` até o preflight;
9. configurar a allowlist de teste somente com o contato autorizado;
10. habilitar o worker apenas durante o smoke e validar mensagem de entrada, decisão do Motor e resposta no WhatsApp;
11. desligar o worker novamente e revisar logs/evals antes de ampliar o teste.

## O que não é necessário para começar

Não é necessário instalar o WhatsApp Business App nesse número para o MVP Pulso. O canal oficial do projeto é a WhatsApp Business Platform / Cloud API. Coexistence com o app é um caminho separado e continua fora das dependências do MVP.

## Migração posterior para SIM/eSIM definitivo

Se o número virtual for apenas de teste, tratá-lo como ativo descartável do ambiente controlado. O número de produção deve ser controlado de forma duradoura. Trocar o número depois exige novo onboarding/verificação e atualização das credenciais/identificadores associados ao número no ambiente seguro.


## Opção prática pesquisada em 10/09/2026: Correios Celular eSIM

A página oficial da Correios Celular oferece contratação de eSIM sem chip físico. O fluxo é feito online e o QR Code de ativação é enviado por e-mail; a página informa ativação em até 24 horas.

Fonte: https://www.correioscelular.com.br/e-sim/

O eSIM é uma linha móvel, não um número descartável de OTP. A própria página descreve que ele funciona como um chip tradicional e a operadora oferece planos com ligações e SMS.

A FAQ oficial também explica a regra de manutenção da linha pré-paga. Sem recarga/renovação, a linha passa por estágios até desativação; enquanto estiver ativa e mantida pelo titular, não funciona como um pool público de números temporários. A FAQ informa que, após falta de créditos, a linha pode permanecer ativa por até 75 dias após a notificação de insuficiência, conforme o processo descrito pela operadora.

Fonte: https://www.correioscelular.com.br/sobre-e-faq/

### Recomendação para o smoke Pulso

Entre comprar um número temporário em bot do Telegram e contratar um eSIM móvel brasileiro, preferir o eSIM. Para o smoke atual, a Correios Celular é candidata forte porque:

- contratação e ativação podem ser feitas sem SIM físico;
- o QR Code chega por e-mail;
- é uma linha móvel brasileira real;
- possui voz e SMS;
- pode ser mantida sob controle do titular por recargas/renovações;
- evita o risco estrutural de serviços de OTP que reciclam o número entre usuários.

Antes de registrar na Meta, validar na prática se a linha recebe o OTP do WhatsApp/Meta por SMS. Se o SMS não chegar, testar o método de chamada de voz permitido no onboarding da Meta. Não ativar primeiro no WhatsApp Business App.

- 2026-09-10: eSIM Correios Celular adquirido para o smoke controlado; aguardando confirmação do pagamento e envio do QR Code por e-mail antes da ativação.
