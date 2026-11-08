# Implementação do histórico — issue #308

Candidata sobre a correção Windows #309, ainda não publicada.

## Consulta e cursor

A consulta compartilhada mantém as 100 mensagens recentes e acrescenta um cursor para a página anterior. Cada página limita a consulta a 100 mensagens, com um registro adicional somente para determinar continuidade. A ordenação usa sent_at, received_at e id, sem OFFSET.

O cursor é versionado, vinculado à empresa/conversa e validado antes de virar parâmetro SQL. As datas vêm do PostgreSQL com seis casas decimais; converter por Date perderia microssegundos e esconderia mensagens na fronteira. O índice existente cobre o prefixo da consulta; nenhuma migração foi adicionada.

O principal transacional e a autorização por conversa são repetidos em cada página. Testes usam uma role sem superuser/BYPASSRLS e somente SELECT nos objetos da fixture.

## Privacidade e compatibilidade

Conteúdo expirado continua redigido. O objeto de metadados de mídia do contrato existente foi preservado, com contentExpired explícito para o painel retirar a prévia. A exclusão somente do arquivo bruto mantém transcrições que ainda estejam dentro da retenção aprovada.

A primeira suíte completa encontrou duas expectativas de compatibilidade de privacidade; elas foram preservadas e a nova representação corrigida. Também revelou colisão entre fixtures que criavam administradores de plataforma ativos no mesmo schema. A nova fixture agora usa seu próprio schema, mantendo a regra de um único administrador e os testes anteriores.

## Provas da primeira etapa

- Sete cenários RED antes da implementação.
- Sete cenários de histórico aprovados: 250 mensagens com empates, duas fronteiras de microssegundos, vazio, cursores inválidos, isolamento e exclusão canônica de conteúdo.
- Histórico e privacidade: 16/16 aprovados.
- Histórico e isolamento anteriores: 21/21 aprovados, nenhum teste pendente.
- Suíte completa corrigida: **450/450 aprovados, zero falhas e zero testes pendentes**.
- Nenhuma consulta à IA, envio, alteração de modelo ou operação em produção.

Paginação das listas pertence à fatia seguinte de C04; coexistência permanece em etapa separada, em standby.

## API autenticada

A rota GET de mensagens anteriores repete resolução do ator, autorização da conversa e validação estrita do cursor. Respostas sem cache; campos extras para escolher empresa, offset ou tamanho são recusados. Seis regressões falharam pela ausência da rota e passaram após a implementação, incluindo runtime restrito, membro/suporte, suspensão, travessia de 205 mensagens e exclusão de conteúdo. A contagem de consultas de IA permaneceu zero. Tipos API e lint aprovados.

## Navegação e proteção do painel

O painel percorre páginas de até 100 mensagens com Anteriores, Mais recentes e Recentes. Mantém somente a página histórica em uso e os cursores de retorno; atualizações preservam a mensagem e a posição de leitura. A chegada de mensagens novas não desloca uma leitura histórica. Nenhuma mudança no contexto, modelo ou envio da IA.

Requests são cancelados e vinculados à sessão, empresa e conversa. Respostas atrasadas não atravessam a seleção nem um novo login. Falhas temporárias preservam a última página com aviso e tentativa explícita. Revogação de acesso (401/403/404/423), tanto no histórico quanto no detalhe principal, retira conteúdo privado. O novo teste do detalhe reproduziu o cache preservado indevidamente após403 antes da correção.

Conteúdo de mídia expirado desmonta a prévia protegida e revoga a URL do Blob. Cinco E2E passaram sem retries, incluindo 205 mensagens, nova mensagem206, navegação completa, âncora, 375px, alvos de toque44px, expiração canônica, falha503, revogação403, seleção rápida e troca de sessão. Prévia real em evidence/conversation-history/desktop.png e mobile.png. A suíte integrada passou456/456 testes e117/117 E2E Windows, sem retries ou skips.37 avaliações,35 migrações/readiness e restauração de41 tabelas aprovados. Tipos, lint, formato e preflight aprovados. [Prova sanitizada](evidence/conversation-history/validation.json) e [revisão independente](CONVERSATION-HISTORY-REVIEW.md). O estado final do CI Linux/HEAD é registrado no PR310.

## Ajuste do teste na CI Linux

Uma execução de714ae65 passou e outra reproduziu duas correspondências para o título do contato, presente na conversa e no contexto comercial. A asserção positiva do teste agora delimita a região Conversa aberta, tanto ao abrir quanto ao trocar de conversa. A verificação global de ausência de dados da sessão anterior foi preservada. A falha foi do seletor de teste, sem alteração do código da aplicação. O E2E Windows de117 cenários corresponde ao código funcional714ae65; o seletor ajustado é validado pelos checks do HEAD final no PR310.
