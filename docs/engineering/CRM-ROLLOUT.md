# CRM — aplicação e reversão

Implementação na Issue #283 / PR #284, sobre a branch de Meu Assistente validada. A branch de coexistência não participa desta entrega.

## Antes da autorização de produção

A candidata de 30/10 está registrada no wiki em PM-20261110-ea6240f7 (CRM com funil padrão, automação opcional e movimento imediato). Exige também a migração expansiva 0032 para exemplos isolados. A inicialização do funil padrão pelo proprietário habilita somente a automação de etapas quando ainda não existe funil; a configuração existente não é substituída. Demais automações continuam optativas. Não publicar até a autorização solicitada pelo proprietário.

1. Conferir testes, evals, revisão e CI do commit final. Testar contatos, etiquetas, campos, Kanban e responsáveis com API real e banco descartável.
2. Conferir que os modelos de vendas e da configuradora continuam os mesmos. O CRM reutiliza `facts_learned`, estágio e temperatura da decisão comercial aceita; não gera inferência ou mensagem adicional.
3. Registrar a versão ativa, as flags e o backup verificado do banco. Preparar o novo release e a prévia sem apontar tráfego de clientes para ele.

## Após autorização explícita

1. Aplicar a migração expansiva 0031 com o procedimento existente de release. Ela complementa contatos/oportunidades; não transforma resultados financeiros nem configura o WhatsApp.
2. Subir API e painel do mesmo commit. Habilitar `CRM_ENABLED=true` apenas no release aprovado. As quatro categorias de automação continuam desligadas até o proprietário configurar e salvar suas regras.
3. Conferir readiness e autenticação de proprietário/integrante. Testar cadastro e edição sintéticos sem envio externo, isolamento e revisão concorrente; remover os dados de teste pelo procedimento de privacidade.
4. Conferir aplicação da decisão comercial numa conversa de teste somente após autorização para esse envio. Confirmar ausência de resposta duplicada, respeito a HUMAN_ACTIVE e ausência de alteração de preço/pagamento.

## Reversão

Desabilitar `CRM_ENABLED` e retornar API/painel ao release anterior preservado. Não remover tabelas nem restaurar backup sobre dados recentes apenas para reverter a interface. As tabelas novas são compatíveis com o código anterior; nenhuma migração destrutiva reversa é necessária. Eventos pendentes permanecem preservados para inspeção. Mudanças de configuração invalidam a aplicação de eventos antigos; edições manuais permanecem protegidas.

## Limite de confiança

O backend é a única camada com credenciais PostgreSQL; usuários do painel não recebem conexão SQL. As políticas seguem o principal transacional já adotado pelo projeto (`app.auth_subject`, `app.tenant_id` e worker interno). As rotas usam SQL parametrizado e derivam o tenant da sessão. Comprometimento das credenciais do servidor é um incidente de infraestrutura, não uma permissão concedida ao cliente pela UI. Eventos com fatos pendentes são legíveis apenas por worker ou integrante autorizado a editar CRM; a API expõe contagens e não devolve a decisão bruta. Após conclusão ou descarte, a decisão temporária é apagada. A exclusão do contato remove seus eventos por FK composta.
