# Pulso — desregistro do número e bloqueio no Business App

Data: 03/11/2026. Issue #267. O proprietário autorizou desvincular o número atual do bot para tentar registrá-lo no WhatsApp Business App, interrompendo o bot nesse número. Também pediu priorizar Meu Assistente, coexistência e Kanban, com meta de validação até 10/11/2026 e outras funções depois.

## Identificação confirmada

O banco de produção retornou um único vínculo de WhatsApp: tenant `pulso-homolog`, Phone Number ID `1290327164166427`. A consulta autenticada à Meta confirmou nome Pulso, número de final **4656**, plataforma `CLOUD_API` e status inicial `CONNECTED`.

A WABA configurada `1640575967533187` confirmou esse mesmo Phone Number ID como único telefone e informou o proprietário **Pulso app**, Business ID `1085679524169775`. A anotação antiga do final 4565 não foi usada como autoridade: o alvo foi identificado pelo vínculo real, número retornado pela Meta e conta proprietária.

No Brave, a sessão disponível apresentou Pulso Market e Raquetada Aut. O portfólio Pulso Market (`1540995840598640`) contém outras contas chamadas Pulso: duas sem telefone e uma com número antigo final **8544**, não verificado. A conta de teste também aparece. Esses ativos não são o vínculo atual do bot. Nenhum deles foi excluído nesta etapa.

## Ação e resultado

Foi executado **um** `POST /1290327164166427/deregister` pela API oficial, usando a credencial já existente no servidor, sem expô-la ou copiá-la ao repositório. A Meta respondeu `{"success":true}`. Uma nova consulta confirmou:

```json
{"id":"1290327164166427","status":"DISCONNECTED","platform_type":"CLOUD_API","code_verification_status":"EXPIRED"}
```

O número está desregistrado da Cloud API, impedindo o uso desse registro pelo bot. Isso **não é exclusão do telefone da WABA**. O vínculo e as configurações locais foram preservados para recuperação; não houve alteração de perfil, catálogo, Kanban, credencial, conta Meta, webhook ou dados comerciais. Nenhuma chamada de IA ou mensagem de teste foi feita.

Intenção, resposta e estado posterior estão em arquivos privados, modo 600, no servidor em `/home/ubuntu/pulso/validation/meta-unlink-20261103/`. A operação possui registro prévio de tentativa e não deve ser repetida cegamente. Nenhuma requisição de registro, código SMS ou PIN foi enviada pelo assistente.

## Teste do proprietário e impedimento restante

### Orientação oficial enviada posteriormente pelo suporte

O proprietário apresentou [Como apagar seu número de telefone da Plataforma do WhatsApp Business](https://faq.whatsapp.com/209248051996804/?locale=pt_BR). O conteúdo foi lido integralmente no Brave em 03/11/2026, após a ferramenta de leitura web retornar apenas o título.

O artigo associa o bloqueio de uma hora ao cadastro do número na Plataforma do WhatsApp Business e orienta selecionar a conta correta, abrir Configurações → Gerenciador do WhatsApp → Números de telefone e excluir o telefone. Portanto, o procedimento que ainda falta é a exclusão do vínculo na plataforma, não repetir o `deregister` já aprovado. A leitura confirma a pertinência dessa hipótese, mas não comprova a liberação desta conta.

A orientação exige acesso administrativo, pode solicitar autenticação da conta Facebook e informa restrição caso haja mensagens pagas nos últimos 30 dias. Também informa perda dos dados da plataforma e restrição ao uso do número em outra conta da plataforma após exclusão. Não prometer reconexão em outra WABA; preservar a conta original e revisar o caminho de coexistência antes de recriar vínculos. Nenhum desses requisitos foi contornado ou declarado atendido sem conferência.

Quando a exclusão não está disponível, o artigo direciona ao suporte dentro do Meta Business Suite. Ele também descreve solicitação assistida com prova de titularidade e consentimento para a exclusão. Nenhum comprovante privado, senha ou OTP foi solicitado no chat, e nenhuma mensagem foi enviada ao suporte pelo assistente.

Após o desregistro, o proprietário tentou o WhatsApp Business App e informou que o bloqueio de uma hora continua. Portanto, não foi comprovada a causa do bloqueio nem a liberação para o aplicativo.

A sessão do Brave não apresentou o portfólio Pulso app. Ao tentar abri-lo, a interface do Business Suite informou que a conta atual não consegue acessá-lo; a rota de configurações retornou ao seletor com apenas Pulso Market/Raquetada Aut. Foi solicitado acesso com a conta administradora correta, sem pedir senha ou código no chat. Isso bloqueia a remoção do vínculo restante pelo gerenciador, não o desregistro já concluído.

Não foi tentado endpoint de exclusão não documentado, mudança de permissões ou troca silenciosa de conta. O número antigo final 8544 também permanece, sem interferência demonstrada com o número final 4656. O resultado não deve ser descrito como “todos os números removidos”.

## Continuação e recuperação

1. Acessar o portfólio Pulso app no WhatsApp Manager com a identidade administradora e conferir o número final 4656.
2. Concluir a remoção/liberação solicitada, se permitida pela Meta, distinguindo telefone, WABA, aplicativo e portfólio. Preservar evidências de qualquer restrição real; não apagar contas inteiras por tentativa.
3. Conferir o cadastro no Business App pelo proprietário, respeitando o estado e a espera que o aplicativo apresentar. O assistente não afirma um prazo de liberação.
4. Só depois revisar a rota oficial de coexistência e integrar o trabalho existente ao perfil/catálogo publicados. Não registrar novamente API exclusiva enquanto o objetivo for manter o aplicativo.
5. Testar app → pausa da IA → devolução → nova mensagem, idempotência, mídia e configuração comercial. Meu Assistente e Kanban mantêm seu aceite, com regressão após a reconexão.

Recuperação da API exclusiva exigiria novo registro oficial do mesmo número e poderia impedir o teste do app. Não foi executada, para não desfazer a intenção do proprietário. Caso a Meta exija recriar o telefone ou gere novo Phone Number ID, o vínculo local deverá ser atualizado de forma controlada antes de ativar respostas.

## Fontes

- [Meta — coleção oficial, Deregister Phone](https://www.postman.com/meta/whatsapp-business-platform/request/u5q4lqs/deregister-phone): operação usada e resposta esperada.
- [WhatsApp — excluir número da Plataforma](https://faq.whatsapp.com/209248051996804/?locale=pt_BR): procedimento oficial enviado pelo proprietário após consultar o suporte, lido no Brave.
- [Manychat — remoção de integração e telefone no Business Manager](https://help.manychat.com/en/articles/17742180-how-to-remove-whatsapp-integration-from-manychat): referência operacional de um provedor que distingue desconectar integração e excluir o vínculo; não prova a causa do erro desta conta nem fixa prazo para ela.
- Consultas autenticadas ao banco/Graph API e interface do Brave nesta operação. A documentação Meta direta retornou HTTP 429; essa limitação não foi contornada.

Meta de 10/11 registrada como objetivo do proprietário, não garantia de elegibilidade, aprovação ou prazo da Meta. Coexistência ainda não validada. Sem merge ou publicação de código nesta operação.
