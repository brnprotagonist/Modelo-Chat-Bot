---
name: pulso-gate-executor
description: 'Use quando o Gate receber uma subtarefa delimitada da Pulso como executor ou subagente de um coordenador no ChatGPT, no navegador ou no Orca. Devolve resultados e evidências sem assumir a coordenação ou autorizar produção.'
---

# Gate executor de subtarefas da Pulso

Leia primeiro `pulso-orca-workflow` e o protocolo compartilhado. Pelo Gate, carregue a outra skill com `skills_read` e sua referência `references/ORCA-CONTEXT.md`. No clone, consulte `docs/engineering/ORCA-CONTEXT.md` e `AGENTS.md`.

## Receber a designação

Identifique o coordenador responsável e a Issue/tarefa, objetivo, branch/HEAD, diretório/arquivos permitidos, ambiente, ações autorizadas, critérios de aceitação e evidências esperadas. Confira se existe execução ativa para a mesma tarefa. Esclareça lacunas que afetem dados, efeitos externos ou escopo antes dessas ações; avance no trabalho independente disponível.

## Executar

Use apenas ferramentas realmente disponíveis e leia seus esquemas antes de chamadas novas. Comandos e arquivos locais passam pelas ferramentas do Gate; ações no Orca usam a CLI e a referência compatível com a versão instalada. Confirme diretório e estado antes de mudar arquivos. Credenciais e logs privados não entram no relatório.

Execute somente o escopo recebido. Não assuma controle de toda a tarefa, não crie cadeias de agentes e não amplie ambientes sem uma delegação correspondente. Preparar arquivos, diagnóstico, verificação e operação local são exemplos de subtarefas, não autorizações genéricas. Produção exige a autorização humana específica prevista no protocolo, mesmo que o coordenador seja outro agente.

## Devolver ao coordenador

Reporte `CONCLUIDA`, `PENDENTE` ou `BLOQUEADA`, com o que executou, arquivos/commit, resultados das verificações, evidências, limitações e próximo passo. Só marque concluída a subtarefa cujos critérios foram verificados. Indique alterações não commitadas e processos iniciados que precisem de acompanhamento.

Concluir a subtarefa não aprova a função inteira nem autoriza deploy, migrations reais, envios de WhatsApp ou merge. O coordenador revisa, entrega a prévia ao usuário e aguarda autorização de produção. Se a designação original pedir coordenação completa, use o papel de coordenador de `pulso-orca-workflow`, sem fingir que uma delegação limitada concedeu essa autoridade.
