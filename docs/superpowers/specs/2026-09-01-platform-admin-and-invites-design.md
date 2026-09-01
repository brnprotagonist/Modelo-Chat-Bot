# Super-admin da Pulso e convites por e-mail

Data: 01/09/2026
Status: APROVADO EM CONVERSA, AGUARDANDO REVISÃO DA SPEC VERSIONADA

## Problem Statement

O painel atual resolve autenticação, tenant, OWNER, MEMBER e permissões dentro de uma empresa, mas ainda não existe uma camada administrativa da própria Pulso.

Isso deixa três problemas antes do piloto:

- não existe uma conta interna da Pulso capaz de criar e administrar empresas contratantes;
- o primeiro OWNER e os integrantes ainda dependem de uma identidade administrativa pré-existente antes de entrarem na equipe;
- quando um proprietário precisar de ajuda, a Pulso não possui uma forma segura de abrir o painel dele com acesso completo sem fingir que é o próprio proprietário.

O produto precisa resolver essas tarefas sem quebrar o isolamento entre tenants, sem transformar o administrador da Pulso em membro de cada empresa e sem permitir onboarding público de empresas.

## Solution

A Pulso terá uma autoridade global separada chamada `PLATFORM_ADMIN`. No primeiro MVP existirá somente uma conta com essa autoridade.

Depois do login, um `PLATFORM_ADMIN` entra no painel interno da Pulso. Esse painel lista as empresas, permite criar um tenant, convidar o primeiro OWNER, acompanhar convites e status essenciais, suspender ou reativar uma empresa e abrir o painel de qualquer tenant em modo suporte.

Modo suporte não é impersonação. O usuário continua autenticado como `PLATFORM_ADMIN`, escolhe explicitamente o tenant e recebe acesso completo às funções que um OWNER teria naquele painel. Uma faixa fixa identifica o modo suporte e toda ação sensível registra a identidade real do administrador da Pulso e o tenant afetado.

OWNER e integrantes entram por convite. O sistema envia o convite por e-mail com Resend. O destinatário abre um link de uso único, define a própria senha usando Neon Managed Better Auth e só recebe a membership depois que o backend comprova que a sessão autenticada usa o mesmo e-mail do convite válido.

O painel do contratante continua isolado. OWNER e MEMBER nunca escolhem livremente outro tenant. A seleção explícita de tenant existe apenas no escopo `PLATFORM_ADMIN` e o backend valida essa autoridade em toda requisição.

## User Stories

1. Como administrador da Pulso, quero entrar com minha própria conta, para administrar a plataforma sem usar a conta de um contratante.
2. Como administrador da Pulso, quero ser o único `PLATFORM_ADMIN` do primeiro MVP, para reduzir a superfície de acesso privilegiado.
3. Como administrador da Pulso, quero ver uma lista de empresas cadastradas, para localizar rapidamente o contratante que preciso administrar.
4. Como administrador da Pulso, quero ver se uma empresa está ativa ou suspensa, para saber se seus usuários podem operar o painel.
5. Como administrador da Pulso, quero ver o estado do acesso do OWNER, para distinguir convite pendente de proprietário ativo.
6. Como administrador da Pulso, quero ver o estado essencial das integrações do tenant, para identificar rapidamente problemas de operação.
7. Como administrador da Pulso, quero criar uma empresa informando os dados mínimos do negócio e do proprietário, para iniciar o onboarding sem acessar o banco manualmente.
8. Como administrador da Pulso, quero que o sistema gere o identificador interno e o slug da empresa, para não precisar definir IDs técnicos.
9. Como administrador da Pulso, quero enviar o convite do primeiro OWNER por e-mail, para que o proprietário crie a própria senha.
10. Como administrador da Pulso, quero reenviar um convite pendente, para ajudar quando o destinatário não encontrar ou deixar o convite expirar.
11. Como administrador da Pulso, quero revogar um convite pendente, para impedir o uso de um acesso enviado por engano.
12. Como administrador da Pulso, quero que reenviar um convite invalide o token anterior, para que apenas o link mais recente continue válido.
13. Como administrador da Pulso, quero suspender uma empresa, para bloquear a operação do tenant sem apagar seus dados.
14. Como administrador da Pulso, quero reativar uma empresa suspensa, para restaurar o acesso sem recriar o tenant.
15. Como administrador da Pulso, quero abrir qualquer empresa em modo suporte, para ajudar o proprietário quando ele tiver dificuldade.
16. Como administrador da Pulso, quero acesso completo às funções do painel durante o modo suporte, para conseguir reproduzir e resolver problemas operacionais.
17. Como administrador da Pulso, quero permanecer identificado como administrador da Pulso durante o suporte, para não gerar ações atribuídas ao OWNER.
18. Como administrador da Pulso, quero ver uma faixa fixa com o nome da empresa enquanto estiver em modo suporte, para reduzir o risco de agir no tenant errado.
19. Como administrador da Pulso, quero sair do modo suporte com uma ação explícita, para voltar ao painel interno da Pulso.
20. Como administrador da Pulso, quero que entrada, saída e ações sensíveis em modo suporte sejam auditadas, para existir rastreabilidade do atendimento.
21. Como OWNER convidado, quero receber um e-mail da Pulso com um link de acesso, para iniciar meu cadastro sem receber uma senha criada por outra pessoa.
22. Como OWNER convidado, quero definir minha própria senha, para que nem a Pulso nem outro usuário conheçam minha credencial.
23. Como OWNER convidado, quero que minha membership só seja ativada depois de autenticar com o mesmo e-mail do convite, para impedir que outra conta aceite o link.
24. Como OWNER, quero entrar no mesmo painel já existente, para operar `Hoje`, `Conversas`, `Oportunidades`, `Clientes`, `Métricas` e `Configurações`.
25. Como OWNER, quero ver somente a minha empresa, para que dados de outro contratante nunca apareçam no meu painel.
26. Como OWNER, quero convidar funcionários por e-mail em `Configurações`, para não precisar pedir que a Pulso crie cada usuário manualmente.
27. Como OWNER, quero escolher as permissões do integrante antes de enviar o convite, para que ele entre com o acesso correto desde o primeiro login.
28. Como OWNER, quero reenviar ou revogar convites pendentes da minha equipe, para administrar erros e convites expirados.
29. Como OWNER, quero alterar as permissões de um MEMBER ativo, para adaptar o acesso da equipe sem recriar a conta.
30. Como OWNER, quero revogar o acesso de um MEMBER, para remover imediatamente a autorização de um funcionário.
31. Como integrante com `GERENCIAR_EQUIPE`, quero convidar e administrar outros MEMBERs, para ajudar o proprietário na gestão da equipe.
32. Como integrante com `GERENCIAR_EQUIPE`, quero ser impedido de remover, rebaixar ou substituir o OWNER, para preservar a autoridade principal da empresa.
33. Como MEMBER convidado, quero receber um convite por e-mail e definir minha própria senha, para entrar sem compartilhar credenciais.
34. Como MEMBER convidado, quero receber apenas as permissões escolhidas no convite, para não ganhar acesso sensível automaticamente.
35. Como usuário convidado, quero uma mensagem clara quando o convite estiver expirado, revogado ou já usado, para saber que preciso de um novo convite.
36. Como usuário convidado, quero que um convite tenha uso único, para que o mesmo link não possa criar acessos repetidos.
37. Como usuário que já possui uma membership ativa em outro tenant, quero que o sistema bloqueie um segundo vínculo no MVP, para não cair em uma experiência de seleção de tenant que ainda não existe.
38. Como usuário autenticado sem convite aceito e sem membership, quero receber acesso negado ao painel do contratante, para que criar uma identidade de autenticação não conceda acesso a empresa alguma.
39. Como usuário de tenant, quero que um cabeçalho ou seletor de suporte enviado manualmente seja rejeitado, para que eu não consiga escolher outra empresa manipulando uma requisição.
40. Como usuário de empresa suspensa, quero ver um estado de conta suspensa em vez dos dados operacionais, para entender por que não consigo trabalhar no painel.
41. Como administrador da Pulso, quero conseguir abrir uma empresa suspensa em modo suporte, para investigar e corrigir o que for necessário antes de reativá-la.
42. Como operador do sistema, quero que uma empresa suspensa não dispare respostas comerciais automáticas, para impedir operação externa durante a suspensão.
43. Como responsável pela segurança, quero que tokens de convite nunca sejam salvos em texto puro no banco, para reduzir impacto de vazamento de dados.
44. Como responsável pela segurança, quero que senhas sejam tratadas pelo Neon Managed Better Auth, para que o backend da Pulso não armazene nem registre credenciais do usuário.
45. Como responsável pela segurança, quero que toda requisição de suporte valide novamente a autoridade `PLATFORM_ADMIN`, para que esconder ou mostrar um botão não seja a barreira de segurança.
46. Como responsável pela segurança, quero que o RLS continue limitando consultas ao tenant selecionado em modo suporte, para que uma falha de consulta não exponha múltiplas empresas.
47. Como responsável pela operação, quero que falha no envio do Resend não crie uma membership ativa, para que convite não entregue não conceda acesso invisível.
48. Como responsável pela operação, quero que o sistema permita reenviar o convite depois de uma falha de e-mail, para recuperar o onboarding sem editar banco manualmente.
49. Como responsável pela auditoria, quero distinguir ações de OWNER, MEMBER e `PLATFORM_ADMIN`, para saber quem realmente executou cada decisão sensível.
50. Como responsável pelo produto, quero manter transferência de propriedade, múltiplos platform admins e onboarding self-service fora deste MVP, para não aumentar o escopo antes do piloto.

## Implementation Decisions

### Autoridade de plataforma

- `PLATFORM_ADMIN` é uma autoridade global do domínio Pulso e não uma role de membership de tenant.
- A identidade continua sendo autenticada pelo Neon Managed Better Auth.
- O banco mantém uma lista explícita de platform admins ativos, vinculada ao `auth_subject` autenticado.
- No primeiro MVP existe somente um platform admin ativo.
- Não haverá tela, endpoint público ou permissão de tenant capaz de criar outro platform admin.
- O primeiro platform admin será cadastrado por um bootstrap interno e auditável sobre uma identidade Neon Auth existente.
- A role administrativa do plugin de Auth do Neon não será tratada como autorização de produto. Autenticação e autorização permanecem separadas.

### Painel interno da Pulso

- O mesmo frontend publicado no Cloudflare Pages atenderá painel do contratante e painel interno da Pulso.
- Depois do login, o backend informa se a identidade possui escopo de plataforma ou uma membership de tenant.
- `PLATFORM_ADMIN` sem tenant selecionado vê o painel Pulso, não o painel de uma empresa.
- O painel Pulso terá somente o necessário para o MVP: lista de empresas, criação de tenant e primeiro OWNER, estado da empresa, estado de convites, status essencial de integrações, suspensão/reativação e entrada em modo suporte.
- Não será criado CRM interno da Pulso, billing SaaS, gestão comercial de contratos ou analytics de plataforma nesta etapa.

### Criação de empresa

- A criação recebe nome da empresa, nome do primeiro proprietário e e-mail do primeiro proprietário.
- O backend gera UUID e slug. Colisões de slug são resolvidas server-side.
- Criar o tenant não cria uma membership OWNER ativa imediatamente.
- A criação gera um convite pendente para o primeiro OWNER.
- Um tenant possui no máximo um OWNER no primeiro MVP.
- Transferência ou substituição de OWNER fica fora do escopo.

### Convites

- Convites usam uma entidade própria no banco, separada de membership.
- Cada convite pertence a um tenant e contém e-mail normalizado, papel pretendido, permissões pretendidas quando o papel for MEMBER, autor do convite, estado, expiração e timestamps operacionais.
- O token do convite usa entropia criptográfica, é de uso único e nunca é persistido em texto puro.
- O banco armazena apenas um hash SHA-256 do token.
- O prazo inicial de cada convite é de 7 dias.
- Reenviar um convite pendente gera um token novo, renova o prazo e invalida imediatamente o token anterior.
- Revogar um convite impede aceitação posterior.
- Um convite aceito não pode ser reutilizado nem reenviado.
- Um e-mail pode possuir somente um convite pendente por tenant, independentemente do papel.
- Para o MVP, uma identidade pode possuir no máximo uma membership ativa de tenant. Se o e-mail já estiver ligado a outro tenant, a aceitação falha de forma explícita.

### Resend

- Resend é o provedor de e-mail transacional para convites da Pulso.
- O backend terá um único adapter de envio de convite. Produção usa Resend; testes usam adapter determinístico.
- A chave Resend fica somente no backend Railway.
- O endereço remetente será configuração do ambiente, nunca hardcoded com segredo.
- O e-mail inclui nome da empresa, papel convidado, validade e link para o painel. Não inclui senha, token de API, dados de clientes ou informações comerciais sensíveis.
- Falha do Resend mantém o convite não aceito e produz erro observável. Nenhuma membership é ativada por tentativa de envio.
- Não haverá fila ou serviço dedicado de e-mail no MVP. Reenvio manual cobre falha transitória de convite.

### Aceitação do convite e senha

- O link usa fragmento no navegador para evitar que o token de convite apareça automaticamente em logs e referers do servidor estático.
- O frontend envia o token ao backend apenas em corpo HTTPS quando precisa validar ou aceitar o convite.
- O backend pode apresentar o e-mail convidado ao frontend depois de validar o token, mas o usuário não pode substituí-lo durante a aceitação.
- Para uma identidade nova, a tela de convite usa o fluxo de e-mail e senha do Neon Managed Better Auth. A senha não é enviada para endpoints de domínio da Pulso.
- Se o destinatário já possui uma identidade Neon Auth sem membership ativa em outro tenant, ele entra com a conta existente e aceita o convite com a sessão autenticada. Não cria uma segunda identidade para o mesmo e-mail.
- Se a configuração Neon exigir verificação de e-mail, o convite permanece pendente até a identidade conseguir autenticar. A aceitação não depende de desabilitar essa proteção.
- Depois da autenticação, o backend aceita o convite somente quando o e-mail normalizado da sessão corresponde ao e-mail do convite válido.
- Só então o sistema cria ou reativa a membership com o papel e as permissões registradas no convite.
- Uma identidade Neon Auth criada sem convite aceito continua sem acesso a tenant e recebe `no_membership`.
- Não haverá cadastro público de empresa. A existência técnica de uma identidade de autenticação não representa onboarding de produto.

### Convite de integrantes

- `Configurações > Equipe` deixa de exigir uma conta administrativa pré-existente.
- OWNER ou MEMBER com `GERENCIAR_EQUIPE` informa e-mail e seleciona permissões antes do envio.
- Convites de equipe sempre criam `MEMBER`.
- OWNER recebe acesso total por papel e não recebe a matriz de permissões de MEMBER.
- `GERENCIAR_EQUIPE` não permite convidar outro OWNER, alterar o OWNER nem administrar a autoridade `PLATFORM_ADMIN`.
- Permissões escolhidas no convite são aplicadas na aceitação e continuam editáveis depois pela gestão de equipe atual.
- A tela mostra convites pendentes separadamente dos membros ativos, com ações de reenviar e revogar.

### Modo suporte

- Modo suporte é acesso privilegiado explícito, não impersonação do OWNER.
- O platform admin seleciona um tenant no painel Pulso e entra em suporte por uma ação específica.
- Enquanto o modo estiver ativo, o frontend envia o tenant selecionado em um cabeçalho de suporte dedicado nas chamadas da API do painel.
- O backend aceita esse seletor somente de uma identidade autenticada e ativa em `platform_admins`.
- Para OWNER e MEMBER, a presença desse cabeçalho é rejeitada. Tenant nunca passa a ser autoridade fornecida pelo navegador para usuários comuns.
- O backend constrói um contexto de requisição que distingue `PLATFORM_ADMIN`, `OWNER` e `MEMBER`.
- Em modo suporte, `PLATFORM_ADMIN` recebe capacidade funcional equivalente ao OWNER para ações do tenant, mas sua identidade e seu tipo de ator permanecem de plataforma.
- O frontend mostra permanentemente uma faixa `Modo suporte Pulso` com o nome do tenant e uma ação para sair.
- Trocar de tenant exige sair ou selecionar explicitamente outro tenant pelo painel Pulso.
- Não haverá botão de impersonação nem sessão emitida como se fosse o OWNER.

### RLS e isolamento

- O RLS continua obrigatório para dados de tenant.
- A implementação adiciona contexto explícito de tenant e platform admin às operações de banco executadas em modo suporte.
- As policies verificam no próprio banco que o `auth_subject` está ativo em `platform_admins` antes de aceitar o caminho privilegiado.
- Mesmo para platform admin, uma consulta em modo suporte fica limitada ao único tenant selecionado na requisição.
- Endpoints de plataforma que listam tenants usam queries próprias protegidas por `PLATFORM_ADMIN`; eles não reutilizam uma membership sintética.
- Nenhum código cria memberships falsas para dar acesso ao administrador da Pulso.

### Auditoria

- A auditoria distingue ator de tenant e ator de plataforma.
- Eventos sensíveis registram o `auth_subject` real, tenant alvo, ação, horário e escopo do ator.
- Entrada e saída de modo suporte geram eventos auditáveis.
- Ações já auditadas, incluindo orçamento, pagamento, takeover, equipe e privacidade, continuam registrando o platform admin quando executadas em suporte.
- A auditoria nunca substitui a identidade pelo OWNER do tenant.

### Suspensão de empresa

- Tenant passa a ter estado operacional `ACTIVE` ou `SUSPENDED`.
- Suspender não remove tenant, identities, memberships, conversas, oportunidades, mídia ou auditoria.
- OWNER e MEMBER podem autenticar, mas o painel mostra estado suspenso e as APIs operacionais do tenant negam ações enquanto o tenant estiver suspenso.
- O worker comercial e novos envios outbound não podem operar para tenant suspenso.
- Webhooks externos continuam recebendo uma resposta compatível com o provedor e não devem criar respostas comerciais automáticas para o tenant suspenso.
- `PLATFORM_ADMIN` pode abrir tenant suspenso em modo suporte e pode reativá-lo.
- Suspensão e reativação são auditadas.

### Status de integrações

- O painel Pulso mostra somente status necessário para suporte, sem revelar secrets.
- Por tenant, deve indicar ao menos conexão do WhatsApp e existência do OWNER ativo ou convite pendente.
- Estado de Playbook ativo pode ser mostrado quando já estiver disponível pelos dados atuais.
- Status global de provedores pode mostrar apenas configurado ou indisponível quando o runtime já consegue determinar isso sem fazer operações comerciais nem expor chaves.
- Não serão criados dashboards de observabilidade paralelos nesta etapa.

### API e contratos

- Endpoints de plataforma ficam em namespace separado dos endpoints de tenant.
- Toda rota de plataforma exige `PLATFORM_ADMIN` no backend.
- O endpoint de sessão do usuário retorna o escopo do ator e não exige membership quando a identidade é platform admin.
- A resolução de tenant das rotas atuais passa a trabalhar com um contexto de ator, em vez de presumir que toda identidade precisa de exatamente uma membership.
- OWNER e MEMBER continuam resolvidos apenas por membership ativa.
- O seletor de tenant de suporte é válido apenas no contexto platform admin.
- Erros de convite distinguem pelo menos convite inválido, expirado, revogado, já aceito, e-mail divergente e identidade já vinculada a outro tenant.

### Compatibilidade com o painel existente

- As seis áreas do painel do contratante permanecem iguais.
- Modo suporte reutiliza essas mesmas telas e ações.
- O super-admin não cria uma segunda implementação de conversas, orçamento, pagamento ou métricas.
- A gestão de equipe atual é evoluída para convites, sem criar um menu separado de usuários.
- Desktop e mobile continuam funcionais. O painel do contratante mantém a matriz mobile já aprovada; o painel Pulso deve ser utilizável em desktop e mobile sem exigir uma segunda direção visual.

## Testing Decisions

- Testes verificam comportamento observável em HTTP, PostgreSQL real e navegador. Não testam estado interno de React nem detalhes privados de funções.
- O seam principal de autorização continua sendo a API Fastify executada contra PostgreSQL real com migrations e RLS.
- Playwright cobre login, painel Pulso, criação de empresa, convite, aceitação, gestão de equipe e modo suporte no navegador.
- Resend usa adapter determinístico nos testes automatizados. Os testes capturam destinatário, tipo de convite e URL gerada sem realizar envio externo.
- Neon Auth continua sendo a fronteira de identidade. Testes reutilizam o mecanismo atual de identidades/sessões e não substituem regras de autorização por mocks de módulos internos.
- O conjunto mínimo deve provar:
  1. usuário comum não acessa endpoint de plataforma;
  2. platform admin sem tenant selecionado não recebe dados operacionais de um tenant por acidente;
  3. platform admin seleciona um tenant e acessa somente aquele tenant em modo suporte;
  4. cabeçalho de suporte enviado por OWNER ou MEMBER é rejeitado;
  5. RLS bloqueia tentativa de atravessar tenant mesmo em código executado no contexto de suporte;
  6. ação sensível em suporte registra a identidade real do platform admin;
  7. convite de OWNER cria tenant sem membership ativa antes da aceitação;
  8. token de convite não aparece em texto puro no banco;
  9. convite expirado, revogado ou já aceito falha;
  10. reenvio invalida token anterior;
  11. e-mail autenticado diferente do convite não consegue aceitá-lo;
  12. aceitação válida cria exatamente uma membership;
  13. retry da aceitação não duplica membership;
  14. identidade sem convite/membership continua sem acesso a tenant;
  15. OWNER convida MEMBER com permissões e o MEMBER recebe exatamente essas permissões;
  16. `GERENCIAR_EQUIPE` permite gerenciar MEMBERs, mas não OWNER;
  17. suspensão bloqueia operação de OWNER e MEMBER;
  18. tenant suspenso não produz resposta comercial outbound;
  19. platform admin continua conseguindo abrir tenant suspenso e reativá-lo;
  20. falha de Resend não ativa membership;
  21. painel mostra faixa fixa e tenant correto durante suporte;
  22. sair do suporte remove o contexto do tenant;
  23. fluxos existentes de OWNER, MEMBER, orçamento, pagamento e takeover continuam verdes;
  24. painel do contratante continua sem acesso cruzado entre tenants;
  25. fluxo de convite e painel Pulso funciona em largura desktop e em viewport mobile representativa.
- A CI existente continua rodando preflight, typecheck, lint, formatação, testes, evals, release check, backup/restore, build e Playwright.
- Um smoke real de e-mail com Resend será uma validação de provedor separada. A implementação não depende desse envio externo para manter os testes determinísticos.

## Out of Scope

- mais de um `PLATFORM_ADMIN` no primeiro MVP;
- interface para criar, remover ou promover outro platform admin;
- impersonação de OWNER;
- login usando a senha de outra pessoa;
- transferência ou substituição de OWNER;
- uma mesma identidade com memberships ativas em múltiplos tenants;
- seletor de tenant para OWNER ou MEMBER;
- onboarding self-service de novas empresas;
- cadastro público de contratantes;
- billing, assinatura ou cobrança SaaS;
- CRM interno da Pulso;
- edição/publicação de Playbook pelo contratante;
- fila dedicada de e-mails;
- campanhas de e-mail;
- aplicativo mobile nativo;
- SSO empresarial;
- autenticação social;
- mudanças no fluxo comercial do bot que não sejam necessárias para respeitar suspensão de tenant e auditoria de suporte.

## Further Notes

A autoridade global é deliberadamente separada de membership. Isso mantém a regra central do produto: cada tenant continua isolado, e o acesso da Pulso não precisa fabricar um usuário interno em cada empresa.

A seleção de tenant pelo navegador só é aceita como alvo de suporte depois que o backend prova `PLATFORM_ADMIN`. Para usuários de tenant, o navegador continua incapaz de escolher sua autoridade ou empresa.

O modelo de convite substitui a limitação atual em que um e-mail precisa ter conta administrativa antes de ser adicionado à equipe. O convite vira a única forma de onboarding de OWNER e MEMBER no produto, enquanto a criação da identidade continua responsabilidade do Neon Managed Better Auth.

Resend entra apenas como transporte dos convites. Não deve carregar regras de autorização, membership ou estado de tenant.

A implementação desta spec não autoriza merge, deploy, criação de conta Resend real, ativação do Sales Worker, conexão da Robinson & Robinson ou go-live. Essas ações continuam seguindo os gates operacionais do repositório.
