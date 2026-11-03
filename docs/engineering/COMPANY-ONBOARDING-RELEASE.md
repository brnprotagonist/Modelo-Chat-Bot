# Liberação do cadastro de empresas

Issue #267 / PR #269. Candidata integrada com main `8160076`. Nenhuma autorização de deploy está implícita neste documento.

## Decisão atual

**NO-GO para habilitar self-service em produção.** O código passou pelas provas locais, mas ainda não existe evidência de Embedded Signup real coexistente para esta implementação nem de configuração aprovada publicada para uma empresa nova.

O Meu Assistente já possui publicação validada pelo proprietário, conforme `docs/CURRENT-STATE.md`. Isso não comprova publicação para uma empresa nova nem conexão coexistente. O gate de prontidão e ativação exige, para a própria empresa, perfil publicado em `assistant_profile_active` e Playbook válido em `active_playbooks`, necessário ao runtime comercial. Salvar rascunho, publicar apenas catálogo ou testar no simulador não substitui os dois. Não criar nem emprestar Playbook de outro tenant para liberar a ativação; a IA só é ativada por ação explícita do proprietário após os demais gates.

## Provas da candidata

- 327 testes com PostgreSQL 18.4 local, sem skips; 8 cenários desktop/mobile de onboarding e acesso ao assistente/prévia.
- Ensaio multi-conexão sob RLS: empresa única, nonce e sincronização com um vencedor, deduplicação, isolamento, echo anterior ao gate de envio e retomada após 15 minutos.
- Core Evals: 10/10. Client Evals: 27/27. Essas provas não representam conexão Meta real.
- Preflight, lint, formatação global, tipos de API/banco/web, build web e conferência de 29 migrations passaram.
- Audit de produção passou no nível alto; permanecem 2 vulnerabilidades moderadas herdadas de main.
- CI remoto da revisão exata deve passar antes de qualquer integração em main. Não aceitar o CI da base ou de uma revisão anterior como prova da candidata.

## Habilitação em ambiente controlado

1. Confirmar a revisão, backup recuperável do banco de destino e caminho de rollback da aplicação. Não reutilizar bancos descartáveis dos testes como destino real.
2. Aplicar as migrations em ordem e conferir `schema_migrations`: 0028 company onboarding, 0029 protocolo inicial, 0030 bloqueio de conversa. As numerações anteriores de onboarding (0022–0024 e 0025–0027) pertencem a rascunhos; esses números hoje identificam migrations do Meu Assistente. Se um destino contiver migrations antigas de onboarding com esses números, parar e preparar uma transição específica; não apagar o histórico de migrations.
3. Configurar no backend `META_ONBOARDING_APP_ID`, `META_ONBOARDING_CONFIG_ID`, `META_ONBOARDING_GRAPH_API_VERSION`, `META_ONBOARDING_ENCRYPTION_KEY` e `META_APP_SECRET`. A chave tem 64 caracteres hexadecimais, deve ser própria e preservada em backup seguro. Nunca colocá-la em variáveis VITE, logs, screenshots ou Git.
4. Conferir Login for Business/Embedded Signup, App Review e permissões. Assinar `messages`, `smb_message_echoes`, `history`, `smb_app_state_sync` e `account_update`; conferir assinatura HMAC sobre o corpo original.
   A configuração de Embedded Signup deve usar v4 ou posterior: a Meta anunciou a descontinuação de v2/v3 para 15/10/2026. `sessionInfoVersion: '3'` é a versão do formato de eventos do navegador, não a versão da configuração de Embedded Signup.
5. Confirmar com o proprietário que o número elegível funciona no Business App. Autorizar na interface oficial e verificar WABA, Phone Number ID, `is_on_biz_app=true` e `platform_type=CLOUD_API`. Nunca registrar, desregistrar ou migrar o número como API exclusiva para contornar falha.
6. Observar as duas solicitações iniciais de uso único e a conclusão do histórico ou recusa de consentimento. O prazo interno é 23h. Resultado incerto mantém bloqueio e exige investigação; não repetir a solicitação por tentativa e erro. Não importar mensagens antigas como novos atendimentos.
7. Para a empresa de teste, comprovar perfil publicado em `assistant_profile_active` e Playbook aprovado próprio em `active_playbooks`, com suas versões válidas do mesmo tenant, e verificar o que o runtime realmente consome. Rascunho, catálogo e simulação não substituem essas publicações. Não copiar fatos, serviços ou preços do piloto para a empresa nova. Ambos publicados permitem prontidão, mas não ligam a IA automaticamente.
8. Testar voluntariamente com números autorizados: app e API no mesmo número; resposta pelo app pausa a IA; nenhuma resposta durante controle humano; recuperação após 15 minutos somente para takeover recuperável; handoff definitivo permanece humano; desconexão pelo app invalida credencial. Validar eventos atrasados e o limite de envio já entregue à Meta.
9. Somente após essas provas e revisão independente autorizada, apresentar a revisão exata e a habilitação proposta para aprovação de produção. Ativação da IA permanece uma ação explícita do proprietário.

## Revisão independente e limites adicionais

- Fechar a entrada de novas empresas não remove a configuração operacional de criptografia/Graph API. Preservar as variáveis Meta mesmo com `COMPANY_ONBOARDING_ENABLED=false`.
- A autorização cancelada pode ser liberada pelo proprietário usando o nonce ainda não consumido. Cancelamento não interrompe uma conclusão já reivindicada pelo servidor; nenhuma tentativa deve ser repetida enquanto o resultado estiver incerto.
- Configurar `META_NOTIFICATION_TENANT_ID` junto de template e destinatários, antes de iniciar a candidata com notificações externas habilitadas. O remetente legado só envia para essa empresa. Para outras empresas o canal externo permanece explicitamente indisponível; as pendências continuam no painel. Habilitação geral desse canal exige configuração própria por empresa e é um bloqueio para anunciar notificações externas multiempresa como prontas.
- Depois de `PARTNER_REMOVED`, a reautorização do mesmo número permanece com `RECONNECTION_REVIEW_REQUIRED`: exige revisão explícita do operador, não recuperação automática. Não reivindica novas solicitações de uso único, não aceita histórico atrasado para concluir a conexão e não ativa a IA. A documentação atual não fornece um identificador de solicitação ou geração nos eventos de histórico; `request_id` é um recibo de suporte da chamada inicial. Não inventar correlação nem limpar esse bloqueio por SQL como procedimento de lançamento. A reconexão permanece bloqueada até revisão do operador e procedimento comprovado com a Meta; depois, ativar a IA ainda exige ação explícita do proprietário e todos os gates.
- `progress=100` indica conclusão geral. Não exigir `phase=2`: a Meta documenta que fases sem histórico podem não gerar eventos.

Fonte primária consultada pelo navegador autenticado em 22/10/2026: [onboarding de usuários do Business App](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/). O endpoint de leitura externa respondeu 429; a página oficial e seu botão Copiar para LLM estavam acessíveis no navegador. As provas locais não resolvem os bloqueios externos.

## Rollback

Desabilitar `COMPANY_ONBOARDING_ENABLED` interrompe novos cadastros/conexões. Não apagar tenants, memberships, mensagens, migrations ou chave de criptografia. Empresas self-service continuam submetidas ao gate persistido de envio; uma flag desligada não deve liberar uso da credencial global do piloto. Se necessário, pausar explicitamente a empresa e validar o estado no banco antes de restaurar uma versão de aplicação compatível. Um envio já aceito pela Meta não pode ser cancelado retroativamente.

Preservar as evidências sem tokens nem conteúdo privado. O relato de teste do proprietário na tela é declaração humana, não comprovante automático do simulador.
