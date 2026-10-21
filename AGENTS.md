# Regras do repositório — Modelo Chat Bot / Pulso

Estas regras valem para qualquer trabalho de produto ou engenharia neste repositório.

## Agentes no Orca

Ao iniciar ou receber uma tarefa no Orca, siga `docs/engineering/ORCA-CONTEXT.md` para carregar e conferir o contexto desta mesma branch antes de propor alterações. Estas regras também se aplicam a coordenadores, implementadores e revisores.

Funções do produto são definidas com o usuário no ChatGPT ou na conversa do navegador conectada ao Gate e desenvolvidas por agentes designados e acompanhados no Orca, com OpenCode como executor principal. O assistente conectado ao Gate pode coordenar a tarefa ou executar uma subtarefa delimitada. Mantenha um coordenador responsável por tarefa e conclua com revisão, evidências e prévia ao usuário no canal de coordenação antes de solicitar autorização de produção. O protocolo, os papéis e a regra de autorização por versão estão em `docs/engineering/ORCA-CONTEXT.md`, seção "Fluxo obrigatório: ChatGPT, Orca e produção".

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

## Gate obrigatório

Código funcional de produção, spec oficial e tickets de implementação só podem começar quando `docs/PRODUCT-DEFINITION-GATE.md` estiver com status **APROVADO**.

Enquanto o gate estiver bloqueado, são permitidos apenas trabalhos preparatórios que não antecipem implementação, como documentação, limpeza de decisões, glossário, tracker, contas-base e validações do próprio gate.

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

Depois do gate:

- transformar a spec em tickets verticais/tracer bullets;
- preferir a menor solução correta;
- trabalhar um comportamento observável de ponta a ponta por ticket;
- testar fronteiras de segurança, tenant isolation, permissões, idempotência e estados críticos;
- não criar abstrações, serviços ou dependências para necessidades futuras imaginárias.

## Git e GitHub

- usar branch para funcionalidade/documentação relevante;
- Conventional Commits;
- commits focados;
- preservar alterações não relacionadas;
- manter testes/checks verdes antes de considerar trabalho concluído;
- nunca versionar segredos;
- não fazer merge, release, deploy ou reescrita destrutiva de histórico sem autorização explícita quando a operação tiver efeito compartilhado significativo.
