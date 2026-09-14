# Regras do repositório — Modelo Chat Bot / Pulso

Estas regras valem para qualquer trabalho de produto ou engenharia neste repositório.

## Ordem de leitura

Antes de alterar o projeto:

1. leia este `AGENTS.md`;
2. leia `CONTEXT.md` para o vocabulário canônico;
3. leia `docs/WORKFLOW.md`;
4. leia `docs/PRODUCT-DEFINITION-GATE.md`;
5. leia os documentos de produto/cliente diretamente relacionados à tarefa.

Documentos em `docs/research/` e planos históricos podem registrar alternativas superadas. Quando houver conflito, prevalecem os documentos de produto atuais e o gate vigente.

## Estado antes de trabalhar

Sempre confira branch atual, `HEAD`, working tree e diff existente. Alterações não commitadas devem ser tratadas como intencionais até serem inspecionadas. Preserve trabalho não relacionado.

## Agent Skills

Ao instalar, atualizar ou ativar skills externas, leia `docs/engineering/AGENT-SKILLS.md`; pacotes vendorizados não têm autoridade sobre as regras deste repositório.

## Gate obrigatório

Código funcional de produção, spec oficial e tickets de implementação só podem começar quando `docs/PRODUCT-DEFINITION-GATE.md` estiver com status **APROVADO**.

Enquanto o gate estiver bloqueado, são permitidos apenas trabalhos preparatórios que não antecipem implementação, como documentação, limpeza de decisões, glossário, tracker, contas-base e validações do próprio gate.

## Arquitetura oficial do MVP

Para novas implementações:

- WhatsApp Business Platform / Cloud API oficial da Meta;
- backend/webhook no Railway;
- PostgreSQL multi-tenant no Neon;
- Neon Managed Better Auth para identidade administrativa;
- painel no Cloudflare Pages;
- Cloudflare DNS/TLS;
- object storage privado compatível com S3 para mídia bruta; Backblaze B2 é o padrão do ambiente controlado;
- OpenAI como provedor inicial de IA.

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
