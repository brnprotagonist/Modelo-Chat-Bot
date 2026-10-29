# Erro de uma hora: pesquisa e sequência de testes

Pesquisa em 29/10/2026, São Paulo. Pedido explícito do proprietário inclui fóruns e YouTube. Nenhuma mudança de registro, solicitação de OTP ou mensagem foi executada nesta pesquisa.

## Hipóteses, por evidência

1. **Vínculo Cloud API sem coexistência — principal hipótese.** A consulta anterior da Pulso confirmou CONNECTED, CLOUD_API e is_on_biz_app=false. Há relatos com o mesmo erro antes do SMS após cadastrar na API. O relato não demonstra o motivo interno do timer da Pulso.
2. **Limitação de tentativas — possível.** Não há código técnico do aplicativo nem contagem de tentativas. Esperas de 24/48 horas aparecem em comentários, mas não são prazo oficial garantido.
3. **Problema de aplicativo, rede ou recepção — possível e verificável sem remover o bot.** São hipóteses secundárias diante do estado API já comprovado.

## Fontes e limites

- [WhatsApp: não consigo registrar](https://faq.whatsapp.com/1369114327051380/): orientações oficiais sobre formato do número, temporizador, versão do aplicativo, reinício e teste de recepção de SMS. Não atribui o aviso específico da Pulso a uma causa única.
- [Meta: Registration](https://www.postman.com/meta/whatsapp-business-platform/folder/zuoeksl/registration): descreve desregistro Cloud API para retorno ao aplicativo comum. Não prova elegibilidade de coexistência nem transição Business App sem interrupção.
- [Reddit: indisponível por uma hora](https://www.reddit.com/r/whatsapp/comments/1btvz3m/whatsapp_temporarily_unavailable_for_1_hour_but/): comentários relatam sucesso após remover vínculo API e outros relatam persistência após remoção. Evidência anedótica, antiga e sujeita a regras anteriores à coexistência.
- [Reddit: erro após vincular Meta Business](https://www.reddit.com/r/WhatsappBusinessAPI/comments/1gux10n/unable_to_reregister_whatsapp_business_after/): erro antes do código; um relato de chamada bem-sucedida também descreve estado inconsistente da API depois. Não usar como garantia de preservar ambos.
- [Reddit: relato de resposta do suporte](https://www.reddit.com/r/WhatsappBusinessAPI/comments/1wdga18/i_am_getting_this_error_try_after_1_hour_when/): usuário atribui a resposta do suporte ao registro prévio na Business Platform. É uma alegação do autor, não comunicado oficial verificado.
- [Reddit: erro persistente após exclusões](https://www.reddit.com/r/whatsapp/comments/1hpx9d5/): não há garantia de recuperação imediata apagando vínculos.
- [Relato brasileiro no Reclame Aqui](https://www.reclameaqui.com.br/whatsapp/erro-ao-cadastrar-numero-comercial-no-whatsapp-business-e-na-versao-padrao-tambem_K-R6vDa9zGsLtRGR/): autor informa recepção normal de SMS/chamadas e falha mesmo em outras redes/aparelhos. Não há diagnóstico resolvido.
- [YouTube: vídeo com o erro no título](https://www.youtube.com/watch?v=8tRN61SviKo) e [guia de coexistência](https://www.youtube.com/watch?v=GFqjBRVSyfw): localizados no índice. Abertura limitada pelo YouTube; transcrição e demonstração não verificadas. Nenhuma instrução é atribuída ao conteúdo não assistido.

Guias comerciais localizados também associam o sintoma à API exclusiva. Foram usados para localizar hipóteses, não como prova da política vigente. Alguns materiais antigos afirmam que app e API nunca coexistem; essa generalização não deve orientar a integração atual. Não extrapolar limites do endpoint API de registro para o temporizador do aplicativo.

## Testes em ordem

1. Sem abrir registro: enviar um SMS comum e fazer uma chamada de outra linha para a Pulso. Anotar se ambos chegam. Não é solicitação de código Meta e não altera Cloud API.
2. Conferir versão oficial atual do Business App, data/hora automáticas e reiniciar o celular. Não desinstalar, limpar armazenamento ou excluir a conta como teste inicial.
3. Se usa VPN/proxy, desativar temporariamente e comparar conectividade entre Wi-Fi e dados móveis. Trocar uma variável por vez; não prometer que mudar IP libera registro.
4. Respeitar integralmente o temporizador. Se o proprietário optar por uma nova tentativa, fazer apenas uma solicitação e registrar horário, rede e mensagem exata. Não alternar SMS/ligação repetidamente. Se o OTP chegar, interromper antes de concluir o registro: sucesso de verificação pode mudar a operação do número. Não compartilhar o código.
5. Se persistir, parar testes de OTP. Priorizar confirmação da rota API exclusiva → Business App → coexistência. Preparar Embedded Signup, permissões, cópia de segurança e recuperação antes de apresentar qualquer corte. Não desregistrar nem excluir ativos só para testar a hipótese.

Não há autorização nesta pesquisa para desregistro, exclusão de WABA/portfólio, desativação de 2FA, aplicativos modificados ou contratação de terceiros. A coexistência real continua pendente no PR #282.
