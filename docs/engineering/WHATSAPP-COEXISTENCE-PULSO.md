# Coexistence da Pulso — verificação do canal

Data: 15/10/2026.
Status: **EM VERIFICAÇÃO. Coexistence não confirmada nem ativada.**

## Escopo autorizado

Manter o mesmo número da Pulso e verificar o caminho oficial para bot + WhatsApp Business App. O proprietário autorizou a conferência no Meta Business e realizou pessoalmente o login. O plano está em [WhatsApp Coexistence](../superpowers/plans/2026-10-15-pulso-whatsapp-coexistence.md).

## Evidência atual no Meta Business

Consulta de leitura pela interface autenticada do Gerenciador do WhatsApp:

- Portfólio: Pulso Market, ID 1540995840598640.
- Conta Pulso, WABA 1077583034858516: interface informa nenhum telefone cadastrado.
- Conta Pulso, WABA 1099692575949944: único telefone exibido termina em 8544; status “Não verificado”, sem classificação de qualidade exibida.
- Conta Pulso, WABA 1621779802661662: interface informa nenhum telefone cadastrado.
- O seletor também contém Test WhatsApp Business Account, ID 1009524092134990; não foi usada como candidata à ativação.
- Na visão de configurações da primeira conta, a conta aparece “Aprovada” e a empresa “Não verificado”. Aprovação de conta não comprova registro de telefone nem elegibilidade de Coexistence.

Os identificadores acima são identificadores técnicos, não credenciais. Não registrar tokens, cookies, URLs de autenticação ou dados pessoais neste documento.

## Divergência que precisa ser resolvida

[CURRENT-STATE](../CURRENT-STATE.md), atualizado em 29/09/2026, registra um número Cloud API com qualidade GREEN e app pulso 1619050602921458 inscrito. A consulta atual das três contas Pulso deste portfólio não confirmou esse mesmo estado.

Não concluir que o número anterior foi excluído ou que o sistema deixou de operar: ainda faltam correspondência do número completo, Phone Number ID, WABA e app em uso. A lista observada não prova presença ou ausência no WhatsApp Business App do celular.

Foi solicitado ao proprietário confirmar o número exato que será mantido e se funciona hoje no Business App ou somente no bot. Essa resposta não deve ser substituída por tentativa de registro.

## Próximas verificações

1. Corresponder o número confirmado com WABA e Phone Number ID atuais.
2. Confirmar acesso ao Business App no dispositivo do proprietário e classificação app/API/Coexistence.
3. Verificar uma rota oficial compatível com o cadastro e a elegibilidade oferecida ao número.
4. Se exigir migração ou novo registro, documentar interrupção, pré-condições e recuperação antes de executar.
5. Conferir transporte, assinatura e eventos previstos antes de alterar webhook.
6. Confirmar ambiente controlado, identidade Pulso, allowlist e acesso de recuperação antes de código/deploy/teste real.

## Ações efetivamente realizadas

Login pelo proprietário, seleção do portfólio e leitura das três contas Pulso. Apenas avisos de interface foram fechados.

Nenhum telefone foi adicionado, excluído, desregistrado, migrado ou conectado a provedor. Nenhuma credencial foi criada, permissão ampliada, webhook alterado ou aplicação publicada. Nenhuma mensagem de teste foi enviada.

## Decisão de execução

Manter a Tarefa 0 aberta. Não habilitar flag de Coexistence nem iniciar teste autônomo com base apenas no login ou no nome “Pulso”. A próxima ação depende da identificação inequívoca do número.

Ruling: esta etapa registra a conferência operacional na branch documental existente; a branch de código isolada será criada somente quando a rota e o escopo funcional estiverem confirmados. Não houve alteração de código, runtime ou configuração do Gate.

## Atualização — número confirmado e organização Meta

O proprietário confirmou o número-alvo (final 4565): funciona no bot e ainda não está no WhatsApp Business App do celular. A correspondência técnica com WABA e Phone Number ID segue pendente.

Autorização adicional: organizar os ativos Meta da Pulso em um único portfólio e remover números antigos. Antes da limpeza, identificar dependências do número ativo e distinguir portfólio de conta WhatsApp: as três contas chamadas Pulso observadas pertencem ao mesmo portfólio Pulso Market; não são três portfólios.

Ao abrir o app histórico 1619050602921458 no Meta for Developers, a interface bloqueou o acesso e exibiu “Confirmação de conta necessária”, alegando atividade incomum. Confirmar conta abriu o fluxo oficial do Facebook, com “Precisamos de mais informações” e “Continuar”. O fluxo foi entregue ao proprietário; nenhuma verificação de identidade foi submetida pelo assistente.

Nenhuma exclusão, migração, mudança de portfólio ou alteração do número ativo foi executada. Nomes duplicados ou conta sem telefone não comprovam ausência de dependências. A limpeza e a verificação de Coexistence continuam pendentes da confirmação da conta e do mapeamento técnico do número em uso. Exclusões permanentes serão apresentadas com alvo e efeitos concretos antes da confirmação final.
