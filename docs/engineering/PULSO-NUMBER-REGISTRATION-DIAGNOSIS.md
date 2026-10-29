# Diagnóstico do registro do número da Pulso

Conferência em 28/10/2026, horário de São Paulo. Somente leitura; sem novos pedidos de SMS, alterações de registro ou mensagens de teste.

## Evidências

- Proprietário: aviso de indisponibilidade de uma hora aparece antes de receber o código e retorna após a espera.
- Graph API: `status=CONNECTED`, `platform_type=CLOUD_API`, `is_on_biz_app=false`, `quality_rating=GREEN`, `code_verification_status=EXPIRED`.
- Credencial operacional: permissões concedidas `business_management`, `whatsapp_business_management`, `whatsapp_business_messaging`, `manage_app_solution`, `whatsapp_business_manage_events`. Isso não comprova Advanced Access/App Review nem elegibilidade de coexistência.
- Onboarding Pulso desabilitado e configuração de Embedded Signup ausente no runtime. O connector implementado não chama registro/desregistro nem solicita OTP. Conecta somente número já confirmado com `is_on_biz_app=true` e `platform_type=CLOUD_API`.
- Navegador disponível pelo servidor Playwright está vazio e não é Brave. Não foi utilizado para abrir ou modificar uma sessão autenticada, respeitando a preferência do proprietário.

## Conclusão calibrada

O impedimento comprovado para o fluxo de coexistência atual é que o número está ativo na API e não no Business App. A hipótese principal para a dificuldade de entrada no aplicativo é a tentativa de registrar por um fluxo incompatível com esse estado atual. Não há evidência de que o timer seja causado pelo painel, IA, token sem permissão de envio ou uma nova solicitação de OTP da Pulso.

O motivo interno do aviso de uma hora não foi exposto pelas consultas realizadas. `EXPIRED` não demonstra a causa do timer e GREEN/CONNECTED não descartam restrições específicas do registro no aplicativo. Não prometer que esperar uma hora, renovar token ou remover o número resolverá.

## Solicitação técnica preparada para a Meta — não enviada

> Nosso número empresarial está ativo e conectado na WhatsApp Cloud API. Queremos avaliar a transição suportada para WhatsApp Business App com coexistência, preservando o número. Ao solicitar verificação no aplicativo, antes de receber o código SMS/ligação, aparece indisponibilidade de uma hora; a falha se repete após o prazo. Consulta oficial: CONNECTED, CLOUD_API, is_on_biz_app=false, qualidade GREEN e code_verification_status=EXPIRED. Solicitar identificação da restrição de registro, confirmação da elegibilidade para coexistência e procedimento oficial de transição, incluindo impacto e recuperação da API. Não autorizar exclusão/desregistro automático. Os identificadores de WABA/telefone e a captura do erro devem ser fornecidos apenas no canal autenticado de suporte.

Não foi feito contato com suporte nem enviado dado a terceiros.

## Caminho de recuperação

1. Confirmar a causa do registro e a rota de transição com a Meta para esse número API existente.
2. Documentar impacto, possibilidade de recuperação e requisitos da coexistência antes de qualquer alteração de registro.
3. Só executar eventual corte com autorização explícita do proprietário sobre a operação concreta. Não excluir portfólio, WABA, app ou número como teste.
4. Depois do Business App operacional, comprovar coexistência e configurar Embedded Signup/permissões antes de ativar onboarding Pulso.

Fonte primária: [coleção oficial da Meta — Registration](https://www.postman.com/meta/whatsapp-business-platform/folder/zuoeksl/registration). Descreve registro/desregistro da Cloud API e retorno ao aplicativo comum; não comprova por si uma transição sem interrupção para Business App em coexistência. [WhatsApp Help Center — registro](https://faq.whatsapp.com/1369114327051380/). Documentação específica de coexistência respondeu HTTP 429 na consulta externa: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
