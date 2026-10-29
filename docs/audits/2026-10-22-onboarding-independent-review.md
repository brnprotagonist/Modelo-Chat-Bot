# Revisão independente do cadastro coexistente

Issue #267 / PR #269. Revisão estática do codexwebgpt sobre `221b555`, contra `8160076`, recebida em 22/10/2026. O revisor não executou os testes locais. Nenhuma produção foi alterada.

## Tratamento dos achados

1. **Histórico atrasado após reconexão:** confirmado o risco. A documentação oficial de coexistência não define request ID ou geração no webhook de histórico. O recibo `request_id` da chamada inicial é indicado para suporte. Uma geração criada localmente não identifica eventos remotos. A reautorização após `PARTNER_REMOVED` agora mantém `RECONNECTION_REVIEW_REQUIRED`, sem solicitar novamente dados de uso único, sem concluir sincronização por eventos atrasados e sem ativar a IA. É uma proteção, não uma recuperação automática concluída. O procedimento real com a Meta continua pendente e bloqueia a liberação dessa recuperação.
2. **Flag de cadastro remove credenciais operacionais:** confirmado e corrigido. O carregamento da configuração Meta independe de `COMPANY_ONBOARDING_ENABLED`. Fechar novos cadastros mantém as credenciais disponíveis para conexões existentes. Configuração parcial continua rejeitada, sem fallback ao token do piloto.
3. **Cancelar autorização mantém reserva:** confirmado e corrigido com cancelamento autenticado vinculado ao nonce ainda não consumido. Outra identidade, outra tentativa ou uma autorização já consumida não podem ser canceladas. O painel libera cancelamento do preparo e cancelamento/erro/expiração do popup; SDK é carregado antes de reservar o nonce. Resultado de conclusão já iniciado não é tratado como cancelamento.
4. **Notificação usa remetente global em outra empresa:** confirmado. O canal legado exige `META_NOTIFICATION_TENANT_ID` e rejeita dispatch de outra empresa antes do envio. As demais empresas mantêm suas pendências no painel. Notificações externas gerais por empresa exigem configuração própria e não são anunciadas como prontas.

## Divergência técnica verificada

A sugestão de exigir `phase=2` não foi adotada: a documentação primária define `progress` como progresso geral e `100` como conclusão. Fases sem histórico não geram eventos, portanto a última fase recebida pode ser 0 ou 1. O teste de conclusão usa fase 0 com progresso 100 para cobrir esse contrato.

Fonte: [Meta — onboarding Business App](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/), lida na página oficial autenticada e no conteúdo do botão Copiar para LLM. A configuração de Embedded Signup deve ser v4 ou posterior; a versão 3 do formato de eventos (`sessionInfoVersion`) não é a versão da configuração.

## Validação

Os testes focados de credenciais, autorização, cancelamento, RLS, sincronização e notificações passaram após as correções. Typecheck completo, ESLint e preflight passaram. A execução persistida da suíte completa terminou com código 0: **48 arquivos, 329 testes aprovados, nenhum skip**, em 185 segundos, usando PostgreSQL 18.4 local no banco vazio `pulso_onboarding_review_suite3`. O navegador isolado na porta 5174 terminou com código 0: **10 cenários aprovados**, desktop e mobile, incluindo cancelamento no popup e no preparo, sem chamada de conclusão.

O ensaio multi-conexão em `pulso_onboarding_review_drill` terminou com código 0: 10 cancelamentos simultâneos tiveram um único vencedor, invalidaram o nonce anterior e permitiram nova tentativa imediata; preservados os testes de provisionamento, consumo único, sincronização, RLS, deduplicação, disputa echo/envio e retomada por inatividade. Não chamou Meta nem acessou produção.

Uma execução da suíte no banco descartável reutilizado falhou por dados de versão já publicados; uma execução posterior em banco novo excedeu o timeout de 120 segundos da ferramenta sem terminar. Nenhuma delas é contada como aprovação completa. A execução persistida usa outro banco vazio local, com log e código final separados do transporte da ferramenta.

## Estado de liberação

Continua **NO-GO**: faltam elegibilidade/configuração Meta real, associação do número operacional, ensaio oficial de coexistência, procedimento comprovado de recuperação após remoção, canal externo multiempresa se incluído na oferta e integração da configuração publicada do Meu Assistente. Nenhum bloqueio deve ser removido para apresentar artificialmente a entrega como pronta.

O proprietário confirmou nesta continuação que o número-alvo é o final **4565** e ainda não está no WhatsApp Business do celular. Isso impede iniciar o ensaio oficial de coexistência agora. O estado da vinculação Cloud API deve ser conferido antes de orientar registro no aplicativo; não excluir ou desregistrar o número como atalho.
