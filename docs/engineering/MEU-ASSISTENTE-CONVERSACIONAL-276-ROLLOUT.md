# Preparação para publicar a configuradora — Issue #276

Este procedimento prepara a candidata do PR #278. Merge, migration real, ativação de flags e deploy exigem autorização posterior; não foram executados por este documento.

## Antes da publicação

1. Usar o HEAD validado do PR, com CI completo aprovado e sem finding de revisão pendente.
2. Preservar a release e a configuração atuais para rollback. Fazer backup do banco de destino e comprovar restauração em banco separado antes da migration real.
3. Conferir a identidade OWNER e a empresa que usarão o painel. Acesso de suporte não recebe autorização de configuração/publicação.
4. Disponibilizar a chave própria em `ASSISTANT_CONFIGURATOR_API_KEY`, por secret do ambiente. Não versionar o valor nem copiar uma chave para o chat. Não usar a variável global da Eve como fallback.
5. Manter `AI_GATEWAY_MODEL`, worker WhatsApp, Meta e Playbook ativo com os valores anteriores. A configuradora usa `deepseek/deepseek-v4.1-flash-1214`; a transcrição isolada usa `google/gemini-3.5-transcribe`.

Variáveis da candidata, além das já exigidas pelo servidor:

```dotenv
ASSISTANT_CONFIGURATOR_ENABLED=false
ASSISTANT_CONFIGURATOR_API_KEY=<secret-do-ambiente>
ASSISTANT_CONFIGURATOR_BASE_URL=https://ai-gateway.vercel.sh/v1
ASSISTANT_CONFIGURATOR_MODEL=deepseek/deepseek-v4.1-flash-1214
ASSISTANT_CONFIGURATOR_TRANSCRIPTION_MODEL=google/gemini-3.5-transcribe
```

Não deixar o placeholder acima como valor real. A chave isolada deve estar disponível antes de ligar a flag. `ASSISTANT_DRAFT_ENABLED` também é pré-requisito. Catálogo e publicação continuam sujeitos às flags e ao escopo de empresa já existentes; não ampliar esse escopo durante o corte.

## Sequência para o corte autorizado

1. Instalar o lockfile validado com `pnpm install --frozen-lockfile` no ambiente compatível com o destino. Não copiar `node_modules` ou build da Eve produzido no Windows para a OCI ARM64.
2. Com a conexão do destino fornecida somente ao processo e backup verificado, executar `pnpm release:migrate-and-check`. A migration `0026_assistant_configurator` é aditiva e não altera o catálogo ou perfil ativo. Não apagar a tabela para reverter uma release.
3. Construir o painel com `pnpm --filter @pulso/web build`, preservando o `VITE_API_BASE_URL` canônico do painel. Usar o procedimento de release vigente do repositório para trocar a candidata.
4. Conferir `/health`, `/readiness` e autenticação do painel. Habilitar `ASSISTANT_CONFIGURATOR_ENABLED=true` apenas no ambiente autorizado, com a chave isolada configurada.
5. Fazer o teste humano abaixo antes de ampliar o uso. Interromper em erro de autorização, isolamento, custo ou publicação inesperada.

## Teste humano no painel

- Entrar como OWNER e abrir Meu Assistente. Conferir configuradora à esquerda e simulador à direita; no mobile, alternar entre conversa e prévia.
- Enviar uma mensagem curta, corrigir o nome e marcar uma resposta como desconhecida. Conferir resumo e pendências; recarregar e confirmar retomada da conversa.
- Gravar/anexar um áudio curto, editar a transcrição e só então enviar o texto. Conferir que transcrever não dispara uma chamada à configuradora.
- Propor um preço com nome, valor, moeda e unidade. Revisar no catálogo sem publicar. Reiniciar a conversa e confirmar descarte das propostas antigas.
- Salvar um rascunho incompleto e usar a prévia gratuita. Confirmar que não houve envio WhatsApp, mudança do perfil/catálogo ativo ou oportunidade comercial criada.
- Para testar publicação, usar apenas a empresa de homologação autorizada e confirmação explícita do OWNER. Conferir revisão, histórico e rollback de perfil e catálogo separadamente. Não publicar Playbook por esse fluxo.
- Testar com outra conta/empresa e conferir ausência de texto ou propostas anteriores. Conferir que MEMBER e suporte não podem usar as rotas da configuradora.
- Registrar tokens/custos retornados pelo Gateway. Custos não informados permanecem desconhecidos; reservas de orçamento não substituem o extrato faturado. Não presumir crédito gratuito.

## Rollback

Desligar `ASSISTANT_CONFIGURATOR_ENABLED` e retornar à release anterior pelo procedimento vigente. Isso não deve alterar `AI_GATEWAY_MODEL`, catálogo, perfil ou Playbook. Preservar tabela e contadores da configuradora; sua retenção continua sob o worker existente. Se um perfil/catálogo de homologação tiver sido publicado durante teste autorizado, usar seus fluxos versionados de rollback com confirmação OWNER.

Uma reversão das dependências é feita revertendo o commit de segurança e reinstalando o lockfile anterior; isso reintroduz os alertas corrigidos e não é uma candidata de produção aprovada.
