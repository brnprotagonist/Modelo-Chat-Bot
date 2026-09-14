# Pacotes externos de Agent Skills

Este diretório é a cópia auditável dos pacotes de skills aprovados para o projeto Pulso.

## Regra operacional

- `SOURCES.tsv` fixa repositório, commit, licença, prioridade e política de ativação.
- O pacote completo fica aqui para revisão e uso futuro.
- Somente skills aprovadas são copiadas para `.agents/skills/` e ficam ativas no projeto/Codex.
- O diretório global `~/.agents/skills/` e o catálogo local do Gatee são sincronizados a partir das skills ativas, nunca diretamente de `main`/`latest`.
- Atualização exige revisar o diff upstream entre o SHA atual e o novo SHA antes de copiar arquivos.
- Nenhum script vendorizado deve ser executado só por estar presente. Execute apenas quando a tarefa exigir e depois de conferir o script/efeito.

## Por que vendorizamos

Estrelas ajudam a medir adoção, mas não garantem segurança. Fixar o conteúdo por commit reduz risco de supply chain e torna toda atualização revisável no Git.

## Pacotes baixados

1. Context Engineering — contexto, memória, evals e harness.
2. Promptfoo — evals e red teaming de LLMs.
3. Matt Pocock Skills — workflow de engenharia oficial do projeto.
4. Strix — AppSec/API/OWASP e pentest.
5. Addy Osmani Agent Skills — catálogo complementar; somente segurança e observabilidade ativas.
6. Langfuse Skills — observabilidade/evals do Langfuse.
7. DeepEval — pacote disponível, não ativo por padrão para não concorrer com Promptfoo.
8. Superpowers — pacote disponível, não ativo no repo porque sobrepõe o workflow Matt Pocock e já existe como plugin no ambiente ChatGPT/Codex.
