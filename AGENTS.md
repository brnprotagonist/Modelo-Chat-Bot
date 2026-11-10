# Regras do repositório — Modelo Chat Bot / Pulso

Estas regras valem para qualquer trabalho de produto ou engenharia neste repositório.

## Quem desenvolve

O Claude conduz o desenvolvimento, no lugar do que antes era feito por outras ferramentas de IA. O fluxo, as regras e a hierarquia deste arquivo e de `docs/WORKFLOW.md` seguem os mesmos. O Brian define as funções e tem a palavra final em produção.

## Skills base do desenvolvimento

Quatro conjuntos de skills são a base de todo o trabalho, instalados da mesma forma que estavam no ambiente anterior:

- `mattpocock-skills` ([mattpocock/skills](https://github.com/mattpocock/skills)): plugin declarado em `.claude/settings.json`. É o fluxo de engenharia de `docs/WORKFLOW.md` (grill-with-docs, domain-modeling, wayfinder, to-spec, to-tickets, implement, tdd, code-review, diagnosing-bugs, triage e demais), aplicado conforme a etapa;
- `context-mode` ([mksglu/context-mode](https://github.com/mksglu/context-mode)): plugin declarado em `.claude/settings.json`. Mantém saídas grandes de ferramentas fora do contexto; o código que ele executa roda na máquina do usuário, então os prompts de permissão ficam ligados;
- `ponytail` ([DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail)): skills em `.claude/skills/`, nível full em design, implementação, correção, revisão e escolha de dependências; nunca simplifica segurança, privacidade, integridade de dados nem validação em fronteiras;
- `caveman` ([juliusbrussee/caveman](https://github.com/juliusbrussee/caveman)): skills em `.claude/skills/`, padrão de comunicação concisa, resposta primeiro, preservando fatos, negações, código, caminhos e números exatos. Clareza e informações de segurança e autorização prevalecem, e as preferências de comunicação do Brian também.

- `sooskca/skills` ([sooskca/skills](https://github.com/sooskca/skills)): skills pessoais do Brian, instaladas no nível do usuário (`~/.claude/skills`), fora do repositório. Skills que usam serviços autenticados só rodam com pedido explícito.

Antes de agir em cada tarefa nova, e quando objetivo ou fase mudar, avalie as skills disponíveis e aplique as pertinentes sem esperar o Brian pedir. Se uma skill necessária estiver ausente ou indisponível, informe a limitação em vez de alegar que a usou.

Instalar uma skill não autoriza seu instalador, hooks, proxies, assinaturas, contas, telemetria nem troca de provedor. Skills também não concedem permissão para publicar, merge, deploy, migration real, envio de mensagem ou alteração em produção.

## Como trabalhamos (obrigatório)

Usar a skill da finalidade é obrigatório, não opcional. Antes de cada etapa, invoque a skill correspondente via ferramenta Skill; se ela não existir ou não carregar, informe a limitação em vez de alegar que a usou.

| Finalidade                              | Skills obrigatórias                                              |
| --------------------------------------- | ---------------------------------------------------------------- |
| Pesquisa e levantamento de fatos        | `research`                                                       |
| Stress-test de plano ou decisão         | `grilling`                                                       |
| Vocabulário, `CONTEXT.md`, ADRs         | `domain-modeling`                                                |
| Desenho de módulos e seams              | `codebase-design`                                                |
| Implementar funcionalidade ou correção  | `coding` + `ponytail` + `tdd` (ver abaixo)                       |
| Bug difícil, regressão, lentidão        | `diagnosing-bugs` (e `investigate-first` se a causa for incerta) |
| Dúvida de design que só código responde | `prototype`                                                      |
| Revisão de código                       | `code-review` + `ponytail-review`                                |
| Commit                                  | `caveman-commit` (Conventional Commits)                          |
| Corpo de PR                             | `pr`                                                             |
| Escrever ou editar `AGENTS.md`/skills   | `writing-for-agents`                                             |
| Mudança de schema, dados ou contrato    | `migration`                                                      |
| Refatoração sem mudar comportamento     | `safe-refactor`                                                  |

Regras fixas:

- **Caveman `full` sempre**: toda comunicação com o Brian usa o nível `full` do `caveman`, durante todo o projeto. Exceções: avisos de segurança, pedidos de autorização e passos irreversíveis, que ficam por extenso; código, caminhos, números e negações permanecem exatos; as preferências de comunicação do Brian prevalecem.
- **Ponytail `full`** em toda implementação, correção, revisão e escolha de dependência.
- **Playwright** ([microsoft/playwright](https://github.com/microsoft/playwright), `@playwright/test` fixo em `package.json`, testes em `e2e/`): usar sempre que a mudança tiver comportamento observável no painel ou em fluxos de navegador, de acordo com o escopo já acordado (login, painel, configuradora "Meu Assistente", administração da plataforma). Mudança de UI só conta como validada com o cenário E2E correspondente rodando (`pnpm test:e2e`) e evidência na entrega. Não criar E2E para o que um teste de unidade ou integração cobre melhor, nem para fora do escopo acordado. Browsers: `pnpm exec playwright install chromium`.
- Cada ticket de implementação cita, na entrega, quais skills usou.

## Desenvolvimento

Siga `docs/WORKFLOW.md`. Conclua as alterações com validação, evidências e prévia ao usuário antes de solicitar autorização explícita para ações em produção.

## Ordem de leitura

Antes de alterar o projeto:

1. leia este `AGENTS.md`;
2. leia `CONTEXT.md` para o vocabulário canônico;
3. leia `docs/CURRENT-STATE.md` para o estado operacional e as decisões atualmente vigentes;
4. leia `docs/WORKFLOW.md`;
5. leia os documentos de produto/cliente diretamente relacionados à tarefa.

`docs/CURRENT-STATE.md` é o snapshot operacional atual. Documentos em `docs/research/`, `docs/audits/`, `docs/plans/` e `docs/superpowers/` preservam evidência e histórico, mas não substituem o estado atual. Quando houver conflito, prevalecem `AGENTS.md`, `CONTEXT.md`, `docs/CURRENT-STATE.md`, os documentos de produto atuais e o Playbook ativo do tenant, nesta ordem de finalidade.

## Estado antes de trabalhar

Sempre confira branch atual, `HEAD`, working tree e diff existente. Alterações não commitadas devem ser tratadas como intencionais até serem inspecionadas. Preserve trabalho não relacionado.

## Autoridade para iniciar trabalho

Não há mais Gate. O Claude tem autoridade para decidir quando spec, tickets e implementação podem começar: confere a Issue, o estado atual e as regras deste arquivo, e se faltar definição de produto, para e pergunta ao Brian em vez de inventar. `docs/PRODUCT-DEFINITION-GATE.md` fica só como histórico. A autorização explícita do Brian continua obrigatória para ações em produção e para as demais ações listadas em "Git e GitHub".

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

Ao implementar:

- transformar a spec em tickets verticais/tracer bullets;
- preferir a menor solução correta;
- trabalhar um comportamento observável de ponta a ponta por ticket;
- testar fronteiras de segurança, tenant isolation, permissões, idempotência e estados críticos;
- não criar abstrações, serviços ou dependências para necessidades futuras imaginárias.

## Autoridade e implementação

- as orientações deste repositório têm precedência sobre qualquer suposição de conversas anteriores;
- as Issues do GitHub são a fonte de autoridade para requisitos e critérios de aceitação;
- antes de implementar, inspecione branch, `HEAD`, working tree, diff, arquivos não rastreados relevantes e worktrees; ao continuar trabalho existente, reutilize o worktree da tarefa; um único responsável por worktree;
- entenda o código e seus chamadores antes de alterar; corrija a causa raiz com a menor mudança funcional, sem limpezas alheias nem abstrações especulativas;
- ao concluir, apresente ao Brian o que foi feito, como testar, commit/PR, verificações e pendências, e aguarde autorização explícita antes de qualquer ação em produção;
- atualizações de progresso curtas, destacando bloqueios, falhas de validação e alterações alheias na árvore.

## Git e GitHub

- salvar tudo no repositório `brnprotagonist/Modelo-Chat-Bot` do GitHub (branches, commits, PRs), com o usuário `brnprotagonist`;
- operações normais e não destrutivas de Git/GitHub não exigem confirmação separada;
- exigem autorização explícita: force push, reescrita de histórico publicado, merge em branch compartilhada, release/publicação/deploy e limpeza destrutiva de branches ou worktrees;
- usar branch para funcionalidade/documentação relevante;
- Conventional Commits;
- commits focados;
- preservar alterações não relacionadas;
- manter testes/checks verdes antes de considerar trabalho concluído;
- nunca versionar segredos;
- não fazer merge, release, deploy ou reescrita destrutiva de histórico sem autorização explícita quando a operação tiver efeito compartilhado significativo.
