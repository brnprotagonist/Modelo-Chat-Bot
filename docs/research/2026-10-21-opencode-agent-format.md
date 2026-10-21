# Agente de engenharia da Pulso no OpenCode

Pesquisa e conferência local em 21/10/2026. OpenCode instalado: 1.18.35.

## Formato e carregamento

O OpenCode aceita agentes Markdown globais em `~/.config/opencode/agents/` e agentes por projeto em `.opencode/agents/`. `mode: primary` disponibiliza um agente principal. Nesta máquina, o diretório global solicitado é `C:\Users\paz e fé\.config\opencode\AGENTS`; o carregamento foi conferido pelo próprio OpenCode, inclusive fora do repositório.

Fonte: [Agents — Markdown e tipos](https://docs.opencode.ai/docs/agents/).

O agente `pulso-engineer` é o padrão somente neste projeto por `default_agent` em `opencode.json`. Nenhum modelo foi fixado pelo perfil; a seleção de modelo continua pertencendo à configuração/sessão do OpenCode. Isso não troca o modelo de produção da Pulso.

Fontes: [Config — default agent](https://docs.opencode.ai/docs/config/#default-agent) e [Agents — model](https://docs.opencode.ai/docs/agents/#model).

`AGENTS.md` fornece instruções do projeto. Arquivos adicionais podem ser carregados pelo campo `instructions`; referências textuais não equivalem a inclusão automática. A configuração usa os arquivos locais da branch: `CONTEXT.md`, `docs/CURRENT-STATE.md` e o guia de contexto Orca. O fluxo completo e os contratos relacionados à tarefa são lidos conforme as instruções existentes.

Fonte: [Rules — custom instructions](https://opencode.ai/docs/rules/#custom-instructions).

## Decisões de desenho

1. **Um agente principal especializado:** perfil de engenharia para os módulos reais do repositório, sem inventar certificações, identidade de provedor ou autoridade sobre as regras do ambiente. A separação entre agentes principais e subagentes é suportada pelo OpenCode; começar com um principal é uma decisão de escopo deste projeto, não uma conclusão universal de desempenho. [Agents](https://docs.opencode.ai/docs/agents/).
2. **Trabalho incremental e verificável:** um resultado observável por tarefa, recuperação de contexto e evidências de teste. A pesquisa da Anthropic relata problemas de conclusão prematura e continuidade e apresenta verificações de comportamento como parte do processo. Esses resultados são evidência de um fluxo específico, não garantia de qualidade de qualquer modelo. [Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents).
3. **Segurança vinculada ao fluxo alterado:** a Pulso exige verificar tenant, membership e autorização por operação. Identificadores opacos e consultas parametrizadas não substituem autorização. A fonte OWASP distingue essas proteções e inclui filas, cache, armazenamento e testes negativos no isolamento. [Multi-Tenant Security](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html).
4. **Instruções não são barreiras técnicas:** o perfil orienta o trabalho; controle de ferramentas é configurado separadamente. Não foi ampliada a política de permissões global nem criado bloqueio técnico novo de deploy/merge. O perfil preserva as autorizações definidas para cada tarefa e não promete impedir todos os comandos por palavras-chave. [Permissions](https://docs.opencode.ai/docs/permissions/).
5. **Fontes voláteis permanecem canônicas:** arquitetura, modelos, endpoints e Playbook ficam nos documentos atuais. O Markdown adapta a estrutura do modelo fornecido pelo operador sem copiar publicidade, reivindicações de precedência absoluta ou domínios alheios à engenharia do produto.

## Segurança e qualidade para a Pulso

### Recomendações de segurança incorporadas

A pesquisa complementar confrontou os riscos com os documentos da Pulso consultados na branch principal. Seu estado operacional estava datado de 29/09/2026; esta pesquisa não verificou o ambiente de produção. As recomendações orientam trabalho futuro e não afirmam a existência de vulnerabilidades específicas.

| Fronteira | Orientação para o agente e evidência esperada |
|---|---|
| Contratos | Relacionar mudança, Issue, requisito e critério de aceitação; conferir fontes na branch em uso. |
| Tenant | Testar acesso cruzado a conversas, oportunidades, registros e arquivos usando identificadores conhecidos. |
| Permissões | Testar operações permitidas e negadas por papel; permissão de aprovar pagamento não implica alterar destino financeiro. |
| Webhook | Conferir assinatura e corpo original; testar payload alterado, assinatura inválida, repetição e erro de formato. Não pressupor timestamp assinado inexistente. |
| Idempotência | Testar concorrência e repetição, constraints adequadas e consistência de efeitos externos; transação de banco sozinha não garante envio externo único. |
| Controle humano | Testar takeover durante inferência e invalidar decisão antiga antes de envio conforme o mecanismo de geração existente. |
| Integridade comercial | Testar orçamento vencido, mudança de escopo e confirmação sem autoridade; preservar critérios de WON e pagamento. |
| SQL | Parametrizar valores e validar por allowlist identificadores dinâmicos; testar entradas tratadas como dados. |
| Mídia e filas | Reestabelecer tenant e autorização nos caminhos alternativos; avaliar RLS apenas conforme o desenho e os papéis efetivos. |
| Conclusão | Reportar verificações executadas e cobertura; testes aprovados não constituem garantia absoluta de segurança. |

Fontes externas da pesquisa complementar:

- [OWASP — Multi-Tenant Security](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html): tenant, mídia, filas, autorização e testes negativos.
- [OWASP — Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html): autorização por operação e privilégio mínimo.
- [OWASP — SQL Injection Prevention](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html): parâmetros e allowlist para partes não parametrizáveis.
- [OWASP — Webhook Security](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html): assinatura, payload e tratamento de repetição conforme protocolo.
- [PostgreSQL — Transactions](https://www.postgresql.org/docs/current/tutorial-transactions.html) e [Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html): atomicidade e restrições de integridade.
- [PostgreSQL — Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html): concorrência e consistência; a política de controle humano vem dos contratos da Pulso.

Os limites comerciais vêm de `AGENTS.md`, `CONTEXT.md` e dos contratos de produto, não das recomendações genéricas das fontes externas.

## Verificação realizada

- `opencode debug agent pulso-engineer` reconheceu o perfil como `primary` no repositório e fora dele.
- O prompt resolvido corresponde integralmente ao corpo do Markdown.
- As cópias global e versionada foram comparadas byte a byte e por SHA-256.
- `opencode debug config` resolveu `default_agent=pulso-engineer` e os três arquivos de instruções esperados.
- JSON válido, caminhos existentes e verificação de whitespace do diff.

Não foi feita inferência de modelo, benchmark de programação, auditoria de segurança do produto ou acesso de produção nesta configuração. Qualidade de implementação deverá ser avaliada por tarefas e testes reais, não pela descrição do perfil.
