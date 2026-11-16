# Controle de acesso e equipe

Status: **APROVADO PARA O PRIMEIRO PILOTO EM 26/08/2026, ATUALIZADO EM 14/11/2026**

## Princípio

> **Acesso à empresa e permissão para executar uma ação são coisas diferentes.**

O sistema deve usar permissões granulares por tenant. Nenhum integrante da equipe ganha automaticamente poder para decidir uma pendência, ver orçamento, aprovar preço ou confirmar pagamento apenas por estar cadastrado.


## Administração da plataforma Pulso

O primeiro MVP possui um único `PLATFORM_ADMIN`, separado das memberships dos clientes.

- `PLATFORM_ADMIN` não vira `OWNER` de nenhum tenant;
- a autoridade global é validada no backend pela tabela `platform_admins`;
- existe no máximo um `PLATFORM_ADMIN` ativo no MVP;
- a criação desse acesso é operacional, por bootstrap, e não existe endpoint público para promover usuários;
- o administrador pode listar empresas, criar empresa, suspender ou reativar empresa e iniciar suporte;
- o administrador administra a reserva de contas Kapso: cadastra cada conta e sua chave de API e acompanha os estados `Disponível` e `Em uso`;
- suporte a um cliente exige seleção explícita do tenant e usa `PLATFORM_SUPPORT`;
- `PLATFORM_SUPPORT` reutiliza o painel do cliente com acesso completo, mas preserva a identidade do administrador Pulso;
- ações de suporte ficam auditadas como ação de plataforma;
- não existe impersonação silenciosa do proprietário.

Uma empresa suspensa mantém seus dados. OWNER e MEMBER continuam autenticáveis, mas as operações comerciais ficam bloqueadas até a reativação. O suporte Pulso pode abrir o tenant suspenso para diagnóstico e administrar equipe/convites, sem liberar envio comercial.

## Cadastro público

O cadastro público cria a conta e a empresa, e o usuário passa a ser o `OWNER` da empresa nova. A empresa nasce só com o nome.

O cadastro é a entrada de `OWNER` de uma empresa nova. O convite continua valendo para `MEMBER` e para o primeiro `OWNER` de uma empresa criada pelo `PLATFORM_ADMIN`. Repetir o cadastro da mesma identidade retorna a empresa existente e nunca cria outra.

Operador e suporte da Pulso não usam o cadastro self-service.

## Convites de acesso

`OWNER` e `MEMBER` entram por convite de e-mail. O fluxo não cria nem transmite senha pelo backend da Pulso.

```text
convite criado
→ token aleatório de uso único
→ somente SHA-256 do token fica no PostgreSQL
→ Resend entrega o link
→ usuário cria ou acessa sua conta no Neon Auth
→ backend confere e-mail autenticado + convite vigente
→ membership é criada/reativada uma única vez
```

O primeiro OWNER recebe o convite quando o `PLATFORM_ADMIN` cria a empresa. No cadastro público, o `OWNER` já nasce com a empresa. OWNER ou MEMBER com `GERENCIAR_EQUIPE` pode convidar somente MEMBER e define as permissões antes do envio. Reenvio invalida o token anterior. Convites podem expirar ou ser revogados.

Resend é apenas o transporte do e-mail. Neon Managed Better Auth continua responsável por identidade e senha, e o banco da Pulso continua responsável por tenant, papel e permissões.

## Proprietário

O proprietário é o usuário administrativo inicial da empresa. No cadastro público, o criador da conta é o primeiro proprietário.

Para o primeiro piloto:

- somente o proprietário começa com acesso;
- somente ele recebe e decide solicitações de orçamento enquanto nenhum outro integrante estiver autorizado;
- ele pode convidar membros por e-mail e definir as permissões antes da ativação;
- ele pode conceder ou retirar permissões dos membros;
- ele pode delegar a outro integrante a permissão de gerenciar a equipe;
- ele conecta ou reconecta o WhatsApp, assina o plano e cancela a assinatura.

A identidade de proprietário não deve ser substituída por uma permissão comum. `GERENCIAR_EQUIPE` permite administrar integrantes, mas não transforma um integrante em proprietário.

## Assinatura e conexão do WhatsApp

Somente o `OWNER` conecta ou reconecta o WhatsApp, assina o plano e cancela a assinatura. `MEMBER` não executa essas ações, mesmo com permissões administrativas.

A Pulso escolhe uma conta `Disponível` da reserva Kapso e a vincula à empresa. O tenant nunca escolhe a conta e nunca vê a palavra "Kapso" na interface.

O `PLATFORM_ADMIN` administra a reserva, mas não assina nem cancela pela empresa.

## Permissões aprovadas

### `APROVAR_PAGAMENTOS`

Permite executar decisões de verificação de pagamento que alterem o estado financeiro/comercial do contato, incluindo confirmação ou rejeição conforme o fluxo aprovado.

### `VISUALIZAR_ORCAMENTOS`

Permite consultar solicitações e histórico de orçamento daquela empresa. Visualização não implica autorização para decidir.

### `APROVAR_REJEITAR_ORCAMENTOS`

Permite aprovar ou rejeitar uma Solicitação de Orçamento e informar as condições autorizadas para aquela proposta.

### `GERENCIAR_EQUIPE`

Permite gerenciar os demais integrantes da equipe conforme as capacidades administrativas expostas pelo produto.

Essa permissão pode ser concedida pelo proprietário a outro integrante. Ela não concede propriedade da conta e não deve permitir remover, rebaixar ou substituir o proprietário.

## Autorização por ação

Exemplos obrigatórios:

```text
ver orçamento
→ exige VISUALIZAR_ORCAMENTOS

aprovar/rejeitar orçamento
→ exige APROVAR_REJEITAR_ORCAMENTOS

confirmar/rejeitar pagamento
→ exige APROVAR_PAGAMENTOS

enviar orçamento
→ exige APROVAR_REJEITAR_ORCAMENTOS

gerenciar integrante
→ exige GERENCIAR_EQUIPE ou autoridade de proprietário

conectar ou reconectar o WhatsApp
→ exige autoridade de proprietário

assinar ou cancelar a assinatura
→ exige autoridade de proprietário

cadastrar conta na reserva Kapso
→ exige PLATFORM_ADMIN
```

O backend deve validar a autorização no momento da ação; esconder um botão na interface não é controle de segurança suficiente.

## Efeito imediato

Alterações de permissão entram em vigor imediatamente.

Depois de uma revogação:

- novas ações devem ser bloqueadas imediatamente;
- decisões críticas não podem confiar apenas em uma sessão/interface que ainda mostre estado antigo;
- a checagem efetiva deve usar as permissões vigentes no backend.

## Auditoria

Ações administrativas e comerciais críticas devem registrar, no mínimo, tenant, usuário responsável, ação e horário, respeitando minimização de dados.

Devem permanecer auditáveis as ações já previstas em `docs/product/PRIVACY-RETENTION.md`, especialmente:

- orçamento;
- pagamento;
- handoff e ação humana no card;
- alterações administrativas;
- pedidos de privacidade.

## Publicação do Playbook no piloto

Publicar Playbook **não é uma permissão de integrante do tenant** no primeiro MVP.

- o proprietário pode solicitar mudança;
- integrantes podem relatar informação incorreta pela operação normal, mas isso não lhes dá autoridade de publicação;
- a equipe interna da Pulso valida e publica a nova versão;
- nenhuma das permissões `APROVAR_PAGAMENTOS`, `VISUALIZAR_ORCAMENTOS`, `APROVAR_REJEITAR_ORCAMENTOS` ou `GERENCIAR_EQUIPE` concede poder para editar/publicar Playbook.

Essa separação evita que uma permissão operacional do cliente altere conhecimento ou regras críticas do agente sem revisão.

## Limites desta decisão

Ainda não foram definidos neste documento:

- nomenclatura visual final das permissões no painel;
- agrupamentos de permissões em perfis prontos;
- regras adicionais de aprovação em duas etapas, se algum dia forem necessárias.

Esses pontos não devem ser inventados durante a implementação sem nova decisão de produto.
