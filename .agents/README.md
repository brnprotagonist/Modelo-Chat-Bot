# Agent skills ativas — Pulso

Este diretório contém apenas as skills aprovadas para ativação automática no projeto.
Os pacotes completos e seus SHAs ficam em `third_party/agent-skills/`.

Política:
- Context Engineering: pacote completo baixado; núcleo de 10 skills ativo. Extras de multiagente/hosted/self-improvement ficam vendorizados e inativos por padrão.
- Promptfoo: pacote oficial completo ativo.
- Matt Pocock: somente skills estáveis de `engineering/` e `productivity/`.
- Strix: pacote completo ativo.
- Addy Osmani: somente `security-and-hardening` e `observability-and-instrumentation`.
- Langfuse: skill oficial ativa.
- DeepEval: baixado, mas não ativo para evitar dois frameworks de eval concorrendo por padrão.
- Superpowers: baixado, mas não ativo no repo; já existe como plugin e sobrepõe o workflow Matt Pocock.

Nunca atualizar copiando `main` por cima. Revise o diff upstream, atualize `third_party/agent-skills/SOURCES.tsv`, valide e só então sincronize as skills ativas.
