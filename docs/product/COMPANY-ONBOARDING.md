# Cadastro de empresas e WhatsApp coexistente

Limites de liberação atualizados após revisão independente: uma remoção de parceria exige revisão da reconexão e mantém a IA pausada; eventos antigos não podem concluir o novo ciclo. O canal externo de notificações legado fica limitado à empresa explicitamente configurada, com pendências das demais empresas no painel. Esses limites não representam entrega pronta para produção; consultar `docs/engineering/COMPANY-ONBOARDING-RELEASE.md`.

Issue: #267. Escopo aprovado pelo responsável em 22/10/2026, derivado de #244.

## Contrato

Criar conta → cadastrar empresa → conectar WhatsApp Business por coexistência oficial → configurar no Meu Assistente → testar no simulador → ativar explicitamente.

Login existente e convite mantêm seus vínculos; nunca criar empresa no login. Cadastro repetido da mesma identidade retorna a empresa existente. Proprietário é resolvido pela sessão e pelo backend. Operador e suporte não usam o cadastro self-service.

Coexistência é obrigatória nesta entrega, substituindo a exclusão histórica para novos cadastros. Não migrar números para API exclusiva. Conferir na Meta que o número pertence à WABA autorizada e continua no Business App. Conexão não ativa IA. Segredos ficam cifrados no backend, vinculados à empresa e ao número.

Mensagens do aplicativo entram como OUTBOUND/HUMAN, sem enfileirar resposta. Reconhecer duplicatas e preservar handoffs definitivos. Pausar a IA sob o mesmo lock da conversa; um envio já entregue à Meta não pode ser cancelado retroativamente. A regra de 15 minutos aplica-se somente ao takeover manual recuperável.

## Painel

Reaproveitar Hoje, Conversas, Oportunidades, Clientes, Métricas, equipe, Pix e retenção. Evoluir o card de WhatsApp para configuração/recuperação de conexão. Não duplicar conhecimento, editor de Playbook ou simulador. Empresas em preparação veem etapas e pendências; empresas existentes mantêm atendimento e dados.

## Execução e validação

1. Cadastro autenticado/idempotente e progresso persistido, com isolamento RLS.
2. Autorização Meta com nonce de uso único, credenciais cifradas e validação de coexistência.
3. Recepção de echoes, pausa humana, proteção de geração e credenciais por conexão.
4. Interface de onboarding e ativação controlada; integrações com Meu Assistente/simulador sem alterar seus PRs.
5. Testes de identidade, isolamento, repetição, falhas da Meta, ausência de coexistência, echoes e ativação prematura.

Sem merge/deploy nesta tarefa. Habilitação de Embedded Signup, App Review, permissões e número elegível devem ser comprovados em ambiente controlado antes de liberar a função. Histórico anterior à conexão não é prometido na primeira entrega.

## Progresso

- Preflight: main limpa em 2667a53; worktrees existentes do Meu Assistente e simulador preservados.
- Worktree exclusivo: feat/company-onboarding-coexistence.
- Ruling: configuração Meta incompleta deve bloquear conexão/ativação com mensagem clara; nunca simular conexão ou usar uma migração exclusiva como fallback.

## Liberação controlada

Por padrão `COMPANY_ONBOARDING_ENABLED=false`. Habilitar somente após aplicar migrations em ambiente de teste e configurar `META_ONBOARDING_APP_ID`, `META_ONBOARDING_CONFIG_ID`, `META_ONBOARDING_GRAPH_API_VERSION` e `META_ONBOARDING_ENCRYPTION_KEY` (AES-256, 64 caracteres hexadecimais). O segredo do aplicativo continua em `META_APP_SECRET`; nunca colocá-lo no frontend. Preservar a chave de criptografia em backup seguro: a perda impede recuperar as credenciais salvas.

A configuração de Facebook Login for Business deve habilitar o produto de coexistência na versão vigente do Embedded Signup. Conferir App Review, permissões e assinaturas `messages`, `smb_message_echoes`, `history`, `smb_app_state_sync` e `account_update`. O backend confirma WABA, número, `is_on_biz_app` e `platform_type` antes de persistir conexão; não faz registro/migração exclusiva. Referências: [onboarding coexistente](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users) e [echoes do aplicativo](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes).

A documentação oficial foi acessada diretamente e confirmou a obrigação de iniciar a sincronização de contatos e histórico em até 24 horas. A implementação reserva margem operacional com prazo interno de 23 horas. Cada solicitação é reivindicada no banco antes do envio e não é repetida quando o resultado é incerto. A ativação exige solicitações aceitas e conclusão do histórico ou recusa explícita de consentimento (2593109). Somente progresso, códigos e comprovantes técnicos são armazenados; mensagens antigas não geram atendimento nem configuram a IA. `PARTNER_REMOVED` pausa a IA e invalida a credencial.

Esta branch foi compatibilizada com `origin/main` em `8160076`, que já contém os PRs #262, #264 e #268. Nenhum worktree de outro agente foi alterado. O navegador confirmou a navegação do cadastro ao Meu Assistente e à prévia em desktop/mobile. A ativação verifica configuração publicada e exige declaração explícita do proprietário de que revisou e testou; não representa um resultado automatizado de simulação. O contrato atual de Meu Assistente ainda expõe `capabilities.publishing=false`: salvar um rascunho ou publicar catálogo não cria um Playbook ativo. Para um tenant novo, a publicação aprovada continua sendo uma pendência real; não ativar com base apenas no rascunho.

Testes locais: PGlite para regressões e PostgreSQL 18.4 descartável com conexões simultâneas e papel sem bypass de RLS para concorrência. O ensaio confirmou cadastro único, autorização/sincronização de uso único, isolamento e echo anterior ao gate de envio. Navegador isolado usa porta 5186 e respostas de API controladas. Não foi utilizado número real nem alterado o ambiente do piloto.

### Pendências para tirar o PR de rascunho

- Confirmar versão e eventos finais do Embedded Signup na configuração Meta real; a pesquisa da documentação oficial já foi concluída, incluindo callback específico de coexistência.
- Comprovar habilitação/permissões e concluir conexão coexistente real, incluindo retorno de mensagens do aplicativo.
- Validar as solicitações iniciais e os webhooks de progresso/consentimento implementados com a versão Meta habilitada; não liberar antes desse ensaio real.
- Comprovar uma configuração aprovada publicada e ativação para empresa nova; a navegação integrada já foi testada, mas o Meu Assistente atual salva apenas rascunho.
- Validar eventos reais atrasados e limite de envio já iniciado na Meta. Disputa local multi-conexão e retomada após 15 minutos já passaram.
- Revisão independente com o apoio autorizado quando disponível; até aqui, revisão do próprio autor.
