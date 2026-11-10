# Regras do repositório — Modelo Chat Bot / Pulso

Estas regras valem para qualquer trabalho de produto ou engenharia neste repositório.

## Quem conduz o projeto

O Claude é o coordenador do projeto. O Brian define objetivos e prioridades; o Claude esclarece o escopo, implementa a menor mudança correta, valida e registra tudo no GitHub. Decisões de produto, ações em produção e qualquer coisa irreversível continuam sendo do Brian.

## Desenvolvimento

Siga `docs/WORKFLOW.md`. Conclua as alterações com validação, evidências e prévia ao usuário antes de solicitar autorização explícita para ações em produção.

## Ordem de leitura

Antes de alterar o projeto:

1. leia este `AGENTS.md`;
2. leia `CONTEXT.md` para o vocabulário canônico;
3. leia `docs/CURRENT-STATE.md` para o estado operacional e as decisões atualmente vigentes;
4. leia `docs/WORKFLOW.md`;
5. leia `docs/PRODUCT-DEFINITION-GATE.md`;
6. leia os documentos de produto/cliente diretamente relacionados à tarefa.

`docs/CURRENT-STATE.md` é o snapshot operacional atual. Documentos em `docs/research/`, `docs/audits/`, `docs/plans/` e `docs/superpowers/` preservam evidência e histórico, mas não substituem o estado atual. Quando houver conflito, prevalecem `AGENTS.md`, `CONTEXT.md`, `docs/CURRENT-STATE.md`, os documentos de produto atuais e o Playbook ativo do tenant, nesta ordem de finalidade.

## Estado antes de trabalhar

Sempre confira branch atual, `HEAD`, working tree e diff existente. Alterações não commitadas devem ser tratadas como intencionais até serem inspecionadas. Preserve trabalho não relacionado.

## Product Definition Gate (obrigatório)

Código funcional de produção, spec oficial e tickets de implementação só podem começar quando `docs/PRODUCT-DEFINITION-GATE.md` estiver com status **APROVADO**.

Enquanto o Product Definition Gate estiver bloqueado, são permitidos apenas trabalhos preparatórios que não antecipem implementação, como documentação, limpeza de decisões, glossário, tracker, contas-base e validações do próprio Product Definition Gate.

## Arquitetura oficial do MVP

Para novas implementações:

- WhatsApp Business Platform / Cloud API oficial da Meta;
- backend/webhook compartilhado na OCI gratuita, exposto por Cloudflare Tunnel; o endpoint operacional atual fica em `docs/CURRENT-STATE.md`;
- PostgreSQL multi-tenant no Neon;
- Neon Managed Better Auth para identidade administrativa;
- painel no Cloudflare Pages;
- Cloudflare DNS/TLS;
- object storage privado compatível com S3 para mídia bruta; Backblaze B2 é o padrão do ambiente controlado;
- Sales Brain e modelo conforme `docs/CURRENT-STATE.md`; mudanças de runtime/modelo exigem evals no mesmo comportamento de produção.

Supabase/VPS e planos antigos que pressupõem essa arquitetura são históricos e não devem ser retomados literalmente.

## Regras de produto que não podem ser simplificadas

- isolamento absoluto entre tenants;
- autorização no backend para toda ação sensível;
- idempotência de webhooks e ações críticas;
- IA silenciosa durante `HUMAN_ACTIVE`;
- nenhum preço, desconto, prazo, disponibilidade ou condição inventados;
- comprovante não confirma pagamento sozinho;
- `WON` somente pela condição comercial autorizada;
- nenhuma reativação outbound no primeiro MVP;
- retenção, auditoria e pedidos de privacidade conforme documentos aprovados.

## Implementação

Depois da aprovação do Product Definition Gate:

- transformar a spec em tickets verticais/tracer bullets;
- preferir a menor solução correta;
- trabalhar um comportamento observável de ponta a ponta por ticket;
- testar fronteiras de segurança, tenant isolation, permissões, idempotência e estados críticos;
- não criar abstrações, serviços ou dependências para necessidades futuras imaginárias.

## Git e GitHub

O GitHub é o único lugar onde ficam as alterações e o estado do projeto. Nada fica só no computador, em conversa ou em arquivo solto.

- uma branch por tarefa, criada a partir de `main` atualizada, com nome `tipo/descricao-curta` (`feat/`, `fix/`, `docs/`, `ops/`);
- Conventional Commits, commits focados e sem alterações não relacionadas;
- toda alteração entra por Pull Request ligado à Issue da tarefa; a descrição diz o que mudou, como validar e quais riscos restam;
- o estado atual do projeto vive em `docs/CURRENT-STATE.md`; atualize-o no mesmo PR quando runtime, modelo, ambiente ou prioridade mudarem;
- mantenha o repositório limpo: não versionar rascunhos, logs, handoffs, pacotes de release, evidências brutas ou cópias de trabalho. O que explica uma entrega vai na descrição do PR; registro datado em `docs/` só quando for evidência que precise ficar;
- manter testes/checks verdes antes de considerar trabalho concluído;
- nunca versionar segredos;
- não fazer merge, release, deploy ou reescrita destrutiva de histórico sem autorização explícita quando a operação tiver efeito compartilhado significativo.
