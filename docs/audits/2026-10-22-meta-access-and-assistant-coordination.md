# Acesso Meta e continuação do Meu Assistente

Data: 22/10/2026. Relacionado a #267 / PR #269.

## Orientação humana de coordenação

O proprietário autorizou acessar a Meta e retomar a entrega completa do Meu Assistente. Exigiu que demandas ao Gate sejam passadas pelo **ChatGPT no navegador**, sempre selecionando a menção real ao plugin **GateE** no campo de mensagem. Esse é o canal de encaminhamento desta continuação, sem transferir a implementação silenciosamente para outro chat.

A orientação foi enviada pela interface do navegador no chat **Desenvolver Meu Assistente**, com a menção GateE selecionada e envio confirmado visualmente. O chat iniciou processamento, usou ferramentas e informou que conferiu o catálogo integrado pelo PR #268, a ausência de publicação do perfil/instruções, recuperação de versões e integração com simulador/cadastro. Declarou que preservará worktrees de outros agentes e trabalhará em checkout isolado. A mensagem anterior de transferência para um chat Codex foi corrigida; é necessário consolidar um único responsável antes de editar uma worktree existente.

Aceite encaminhado: configuração conversacional da empresa, revisão/confirmação pelo proprietário, persistência isolada, publicação versionada e rollback, uso efetivo no runtime e no simulador, testes de autorização, concorrência e controle humano. O exemplo comercial é depilação a laser por R$ 150; não é um dado a gravar em uma empresa real. Somente o apoio codexwebgpt está autorizado; Astra exige permissão. A mensagem não autoriza merge compartilhado, migrations reais ou deploy.

## Evidência Meta observada

O proprietário concluiu o login diretamente no Brave. Consulta apenas de leitura pela interface oficial autenticada:

- Portfólio Pulso Market, ID `1540995840598640`; proprietário aparece com acesso total.
- A lista atual de contas WhatsApp mostra o número Pulso de final **8544**, status **Não verificado**, qualidade e limite de mensagens indisponíveis, e um número de teste de final **0009**.
- A área **Linked WhatsApp accounts** do número Pulso exibiu o estado vazio, convidando a vincular uma conta. Essa tela não comprova coexistência com Business App.
- Em Apps aparece **Pulso Web**, ID `1418593162986259`, de propriedade do portfólio, com o proprietário atribuído e acesso total.
- A lista **Meus apps → Todos os apps (1)**, sem filtro de portfólio, mostrou somente esse app em desenvolvimento. O app histórico citado em documentos anteriores não apareceu nessa lista da conta autenticada; isso não comprova exclusão ou desconexão do ativo histórico.
- O painel desse app está acessível no Meta for Developers, com o caso de uso **Conectar-se com clientes pelo WhatsApp**, Login do Facebook para empresas e status **Não publicado**. Na página de publicação, o botão final estava desabilitado.
- A tela de permissões do caso de uso mostrou permissões WhatsApp em **Pronto para teste**. Não foi demonstrada aprovação de acesso para onboarding público de empresas externas, nem habilitação do Embedded Signup coexistente.
- Em Login do Facebook para Empresas → Configurações, a lista estava vazia. Abri o assistente para inspecionar a proposta com o nome `Pulso WhatsApp Coexistencia`, sem concluí-lo: a etapa de variação ofereceu somente **Geral**, sem a experiência WhatsApp esperada. O assistente foi cancelado antes de token, ativos, permissões ou criação final. Não foi gerado Config ID e não foi adotado login genérico como substituto de coexistência.
- A apresentação da Meta anuncia uma nova estrutura em que conta WhatsApp gerencia o número e conta de mensagens gerencia templates/pagamento. Não equiparar essa estrutura à confirmação do protocolo de coexistência implementado.

Não houve atribuição de pessoas/parceiros, geração ou leitura de tokens, mudança de permissões, vínculo de contas, registro/migração/exclusão de número, alteração de webhook, envio WhatsApp ou publicação. Somente login humano, navegação, fechamento de aviso informativo e inspeção de um assistente de configuração cancelado antes de salvar.

## Limites

Confirmação humana posterior em 22/10/2026: o número escolhido é o final **4565** e ainda não está no WhatsApp Business do celular. O fluxo oficial exige uma conta Business App existente. Conferir a vinculação atual do número antes de orientar sua ativação no dispositivo, sem excluir/desregistrar o ativo operacional como atalho. O final 8544 observado não deve substituir o alvo.

Ainda é necessário corresponder o número de atendimento, WABA, Phone Number ID e app operacional com os ativos observados e confirmar Business App no dispositivo. Não presumir que o número final 8544 é o número operacional previamente citado nos documentos, nem concluir que o bot foi desconectado. A habilitação de Embedded Signup e o ensaio real continuam sem comprovação.

CI do PR #269 na revisão `221b555`: ambas as execuções de engineering e preflight passaram. Isso não substitui as provas externas acima.
