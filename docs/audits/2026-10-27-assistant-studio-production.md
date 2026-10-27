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

## Ajuste final de tema — publicação autorizada em 27/10/2026

Feedback humano: manter o layout aprovado e acompanhar as cores do painel inteiro. Publicação explicitamente autorizada na mesma solicitação.

- Release ativa: `20261027-assistant-studio-theme-280`, artefato `7ffc83d2ef46f65a6c6883c5b636bde2061ad423`. Anterior `20261027-assistant-studio-280` preservada para rollback.
- CSS compilado `index-aIUF8jWg.css`, SHA-256 `c77ca9c765f1114f65f4ae7488034182985d814ead4a8fd9ecc4c46f96ee99dd`. Artefato conferido sem a paleta clara forçada no studio.
- Revisão independente aprovada. Regressão reproduzida antes da correção e 27 cenários focados aprovados sem retry, incluindo tema claro/escuro e mobile.
- CI integral aprovada nos runs `40591287131` e `40591294890`. Run do PR: 319 testes de unidade, 37 evals e 66 cenários E2E aprovados (65 direto; retry no teste preexistente `panel.spec.ts:217`).
- Novo backup privado e restauração conferidos às 22:01 UTC: 33 tabelas e 28 migrations; candidata na cópia aprovada. Não há migration nova.
- Corte realizado após CI verde. Às 22:10 UTC, release nova ativa e `/health`, `/readiness` e painel internos em 200. API, painel e tunnel ativos; invariantes da configuração preservados.
- Brave autenticado: novo studio escuro, conversa anterior preservada, resumo e catálogo abertos no mesmo tema. Nenhum campo comercial alterado, rascunho salvo ou publicação de perfil/preço executada na verificação.
- API, banco e Eve sem alteração de código em relação à release anterior. Não se repetiram inferências pagas por esta correção de CSS; o smoke real anterior de Luna/transcrição continua registrado acima. Luna permanece exclusivo da configuradora e a Eve em DeepSeek.

Capturas atuais em [evidências de tema](../engineering/MEU-ASSISTENTE-STUDIO.md#ajuste-final-de-tema--27102026). PR #281 atualizado, sem merge.
