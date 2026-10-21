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

## Verificação realizada

- `opencode debug agent pulso-engineer` reconheceu o perfil como `primary` no repositório e fora dele.
- O prompt resolvido corresponde integralmente ao corpo do Markdown.
- As cópias global e versionada foram comparadas byte a byte e por SHA-256.
- `opencode debug config` resolveu `default_agent=pulso-engineer` e os três arquivos de instruções esperados.
- JSON válido, caminhos existentes e verificação de whitespace do diff.

Não foi feita inferência de modelo, benchmark de programação, auditoria de segurança do produto ou acesso de produção nesta configuração. Qualidade de implementação deverá ser avaliada por tarefas e testes reais, não pela descrição do perfil.
