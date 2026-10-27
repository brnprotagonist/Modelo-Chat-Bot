# Meu Assistente — publicação do studio

Issue #280, PR #281. O proprietário autorizou a publicação da função no painel e aprovou a referência visual da primeira versão. Esta entrega dá continuidade à mesma função; nenhum merge foi realizado.

## Candidata

- Release: `20261027-assistant-studio-280`.
- Artefato: `b6b1014a140ebe146bb133621112582b34b4ce93`, extraído por `git archive`, dependências instaladas e builds gerados na OCI.
- Base operacional anterior: `20261027-configurator-276-final`.
- Referência, capturas, testes e limites: [registro de implementação](../engineering/MEU-ASSISTENTE-STUDIO.md).

## Gates anteriores ao corte

- 318 testes de unidade aprovados; ajuste final de progressão/legado passou em 26 testes focados, com um cenário adicional. 65 cenários E2E aprovados (um retry em teste preexistente de rolagem), 37 evals aprovados.
- Tipos, lint, formatação e preflight aprovados. Auditoria sem vulnerabilidades altas/críticas.
- Smoke real na candidata: Luna `openai/gpt-6-luna` validou o bloco da empresa antes da personalização de Lia. Schema válido e nenhum preço proposto sem confirmação. Sem banco, Meta, dados de clientes ou publicação comercial.
- Transcrição real: `google/gemini-3.5-transcribe`, WAV sintético de 3,8878 segundos, texto não vazio recebido para edição. O provedor não informou tokens/custo dessa transcrição; não foram inventados valores.
- Backup privado criado e restauração conferida em banco descartável às 21:10 UTC de 27/10/2026: 33 tabelas, 28 migrations; migration candidata na cópia aprovada. Sem nova migration nesta entrega. Configuração de rollback privada preservada pelo roteiro de publicação.
- Benchmark de principal: mediana OCI→Neon 575,5 → 144,0 ms, somente nessa etapa, sem escrita de dados comerciais.

## Ativação

Publicado às 21:18 UTC (18:18 de Brasília) de 27/10/2026, após CI integral aprovada nos runs `40584155202` e `40584166673`. Corte atômico confirmou a release nova e preservou `20261027-configurator-276-final` para rollback.

Pós-corte: `/health`, `/readiness` e painel internos retornaram 200; configuradora sem sessão retornou 401. API, painel e tunnel estão ativos. Runtime da Eve continua `eve`, modelo `deepseek/deepseek-v4.1-flash`, worker habilitado e demais variáveis preservadas pela checagem de invariantes.

Verificação autenticada no Brave, no painel canônico: studio carregou a conversa anterior; Adicionar serviço, Dados da empresa, Mais ajustes e Revisar e publicar abriram; Escape fechou os painéis; prévia gratuita respondeu ao cliente fictício com zero créditos. O teste local da prévia foi limpo ao final. Nenhum rascunho, perfil, preço, catálogo ou Playbook foi salvo/publicado por essa verificação; a conversa existente foi preservada.

Sondas HTTP sem navegador nos domínios públicos receberam 403 da borda, inclusive antes de qualquer inferência. Isso não foi interpretado como saúde da aplicação: a prova operacional usa endpoints internos e o acesso autenticado real pelo Brave. Não foi alterada a política da borda para contornar a restrição.

O roteiro preserva as variáveis fora da configuradora, a credencial isolada existente e o contrato de inicialização da Eve. Em falha, restaura configuração e symlink anteriores, reinicia serviços e confere readiness. A publicação da aplicação não publica perfil, catálogo ou Playbook do tenant.
