# Integração de coexistência com Meu Assistente validado

**Status: STANDBY por decisão do proprietário em 29/10/2026.** Meu Assistente concluído e validado. Retomar coexistência somente após nova confirmação do proprietário, que pretende obter outro número no dia 5. Não agendar retomada automática nem continuar investigações, registros, mudanças Meta ou rollout enquanto esta pausa vigorar. Issue #267 e PRs #269/#282 preservados, sem merge ou deploy. A evidência abaixo fica como histórico para retomada.

## Aceite e continuidade

O proprietário validou o Meu Assistente após a release `20261028-assistant-publication-280` e solicitou cadastro/conexão coexistente e aplicação automática da configuração no bot. A implementação anterior é o PR #269, Issue #267. Sua árvore de trabalho contém mudanças não commitadas e foi preservada. Esta integração usa somente seu HEAD commitado `e94d219`, sobre a base validada `a715375`, em branch isolada.

## Evidência operacional somente leitura

Na consulta de 29/10/2026 UTC, Graph API retornou para o número ativo da Pulso: `platform_type=CLOUD_API`, `is_on_biz_app=false`, `code_verification_status=EXPIRED`, `quality_rating=GREEN`. O proprietário informou que entrar no Business App exibe indisponibilidade de uma hora, repetida após esperar. Os campos consultados não diagnosticam a causa desse aviso nem autorizam desregistrar o número. Nenhum código, registro, migração, webhook ou credencial de produção foi alterado.

Não existem atualmente no runtime as configurações `META_ONBOARDING_APP_ID`, `META_ONBOARDING_CONFIG_ID`, `META_ONBOARDING_GRAPH_API_VERSION`, `META_ONBOARDING_ENCRYPTION_KEY`; onboarding segue desabilitado. Não presumir App Review/permissões concluídos. A documentação oficial respondeu 429 na consulta externa; o material anterior registra conferência autenticada, que deve ser renovada contra a configuração Meta real antes da liberação.

## Compatibilidade aplicada nesta branch

Diagnóstico atualizado pelo proprietário: a indisponibilidade aparece **antes de receber o código**. A falha está na solicitação de verificação; não há evidência de código digitado incorretamente. Ainda é necessário confirmar se a linha recebe SMS e chamadas normais e qual mensagem exata aparece na solicitação. `EXPIRED` na Graph não comprova a causa do temporizador do aplicativo. A orientação geral do WhatsApp requer acesso ao canal de SMS/ligação e respeito ao temporizador exibido; não equivale a autorização para migrar um número Cloud API ao aplicativo. Referência: https://faq.whatsapp.com/1369114327051380/

- Inicialização preserva tanto a configuradora Luna já publicada quanto a configuração Meta de onboarding.
- Migrations inéditas do onboarding passam de 0025–0027 para 0028–0030, preservando integralmente os nomes e conteúdos já publicados do Meu Assistente.
- A integração é local, sem merge em branch compartilhada ou deploy.
- API e painel passaram na checagem de tipos. Os 22 testes focados de conexão, sincronização, eventos e rotas passaram. Corrigida a fronteira de sessão de onboarding ao sair do suporte. Isso é prova inicial de compatibilidade, não ensaio real da Meta nem validação integral desta integração.

## Próximas provas obrigatórias

1. Alinhar o gate de ativação ao perfil/snapshot publicado, com base neutra de atendimento para empresa nova; nunca usar Playbook ou credencial de outro tenant.
2. Testar publicação, ativação e recebimento no mesmo fluxo, incluindo permissão OWNER, falhas, desconexão e reconexão.
3. Configurar e conferir Embedded Signup/permissões no app Meta real, com segredos protegidos.
4. Resolver o acesso do número da Pulso ao Business App por procedimento oficial compatível com seu registro atual. Apresentar eventual interrupção e recuperação antes de uma alteração de registro.
5. Ensaio real autorizado: mensagem do cliente recebe o bot configurado; resposta pelo celular pausa a IA; estado de sincronização e reconexão são verdadeiros. Não anunciar coexistência concluída apenas com testes locais ou conexão Cloud API.

Referência oficial: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
