# Auditoria de trabalho aberto e aprovações — 15/09/2026

## Objetivo

Separar o que ainda está realmente em andamento no Pulso do acúmulo de PRs, issues e registros de rollout que permaneceram abertos depois de implementações já integradas ou publicadas.

## Banner social / WhatsApp

O repositório contém somente uma versão versionada de `landing/assets/pulso-share.png` em todo o histórico Git pesquisável. O mesmo conteúdo aparece nas branches e worktrees relacionados ao banner, com SHA-256 `4abac34963a3fe1c5b1d21c271a9580d05360c1d04c7381412395dd48910635a`.

A versão publicada é PNG 1200x630, responde HTTP 200 e os crawlers de Meta/WhatsApp recebem os metadados Open Graph corretos. Portanto o problema atual não é ausência de `og:image`: o asset versionado e publicado não é a imagem que o usuário esperava ver.

Não existe no Git, nos worktrees do projeto nem no contexto recuperável uma segunda imagem aprovada para restaurar automaticamente. Para substituir o banner pelo visual anteriormente escolhido, é necessário recuperar o arquivo original ou receber novamente essa imagem e então versioná-la no repositório antes de novo deploy.

## Estado realmente ativo agora

| Item | Estado | Ação |
| --- | --- | --- |
| PR #124 `docs: record WhatsApp preview deploy` | CI em execução durante esta auditoria | Segurar até o banner correto ser definido, pois o registro atual descreve o asset hoje publicado |
| PR #122 `docs: remove obsolete Mimu landing URL` | Clean, checks verdes | O usuário já pediu explicitamente a remoção do link Mimu; falta apenas integrar o registro na `main` |
| PR #107 `chore: vendor audited chatbot agent skills` | Aberta, não está na `main`, ~491 arquivos | Exige decisão. Não é requisito do runtime atual. A melhoria funcional do agente foi integrada sem esse pacote pela PR #110 |
| Issue #80 `Provedores reais são ativados...` | `ready-for-human` | Continua sendo o gate humano para um piloto real, mas o texto está parcialmente desatualizado: R2 foi substituído por object storage S3 compatível com Backblaze B2 |
| CI da `main` após PR #123 | Verde após rerun | Nenhum bloqueio atual do banner no CI da `main` |

## PRs de rollout/documentação cujo runtime já foi publicado

Estas PRs não representam implementação funcional pendente. Elas documentam mudanças que já foram mergeadas/publicadas por outras PRs:

- #121 — registro do deploy da correção de login do painel; funcional #120 já mergeada.
- #119 — registro do rollout do tom mais carismático; funcional #118 já mergeada e Playbook posterior ativado.
- #117 — registro do hotfix de respostas silenciosas; funcional #116 já mergeada/publicada.
- #115 — registro do rollout do tom global; funcional #114 já mergeada/publicada.
- #113 — registro do rollout da qualidade de conversa; funcional #112 já mergeada/publicada.
- #111 — registro do rollout de qualidade do agente; funcional #110 já mergeada/publicada.
- #105 — registro do guided entry; funcional #104 já mergeada/publicada.
- #102 — registro do Pulso Demo 0.3; rollout já executado.
- #100 — registro do Human Conversation v1; funcional #99 já mergeada/publicada.
- #97 — registro de reprocessamento de áudio bem-sucedido.
- #96 — registro de smoke real de áudio bem-sucedido; o próprio registro diz que o worker de teste contínuo permaneceu habilitado por autorização explícita.

Essas PRs pedem apenas decisão de higiene documental: integrar os registros ainda úteis ou fechar os que foram superados por versões posteriores.

## PRs abertas já superadas por implementação posterior

- #109 — registro do primeiro rollout do banner social. Foi superado pelo deploy de 15/09 e ainda descreve o banner que agora sabemos não ser o visual desejado.
- #108 — hardening de contexto/memória. A implementação funcional equivalente foi levada à `main` pela PR #110.
- #98 — pesquisa de conversa humana. A implementação correspondente entrou pela PR #99.
- #86 e #88 — snapshots de prontidão comercial de 02/09 e 09/09, superados pelos rollouts de 13–15/09.
- #89 — fluxo eSIM de teste, anterior ao onboarding posterior do número Meta.
- #90 — pesquisa de Chatwoot; nenhuma implementação foi aprovada nem necessária para o runtime atual.
- #91 — documentação de onboarding do número Meta, ainda aberta sobre a antiga branch de integração e precisa ser reconciliada com o estado atual antes de ser tratada como canônica.
- #85, #83, #81, #78, #77, #76, #75, #74, #73, #72, #71, #70, #69 e #68 — cadeia antiga de implementação. Os heads, exceto o caso específico do storage #82, já são ancestrais da `main` e não representam trabalho funcional pendente.
- #82 — implementação de object storage genérico. O head não é ancestral direto da `main`, mas o release integrado #87 levou os arquivos de storage/mídia e a documentação correspondente para o candidato que foi mergeado. A PR original ficou como branch empilhada histórica.
- #43 — landing antiga baseada na Mimu, superada pela landing Pulso atual em produção.
- #5 — fundação multiempresa inicial, superada pela arquitetura e implementação atuais.
- #37, #38, #39, #40 e #41 — documentos/research pré-gate ou auxiliares antigos; não são processos ativos do bot.

## PR #107 de skills

A PR #107 é a principal exceção entre as antigas: ela ainda adicionaria centenas de arquivos em `.agents/` e `third_party/agent-skills/` e não está na `main`. A PR #110 integrou o hardening funcional do bot sem depender de vendorizar esse volume de arquivos. Pela regra Ponytail/YAGNI do repositório, não há justificativa atual para tratar #107 como requisito de produção. Recomendação: fechar a PR #107, mantendo as skills instaladas via Gatee em vez de carregar snapshots completos no runtime/repositório, salvo se houver uma exigência concreta de vendorização offline.

## Issues abertas

Existem 16 issues abertas:

- #103 — guided first contact. Já implementado e publicado via #104/#105; issue está desatualizada.
- #84 — super-admin e convites. A implementação correspondente está na `main`; issue está desatualizada.
- #80 — gate de provedores/smoke/piloto. É a única issue aberta que ainda representa uma decisão humana importante, embora precise atualização de critérios.
- #62 — ambiente controlado. A implementação já foi integrada; issue permanece aberta por higiene de tracker.
- #61, #60, #59, #58, #57, #56, #55, #54, #53, #52 e #51 — tickets verticais já integrados pela cadeia de release.
- #46 — spec pai do MVP; produto já passou pelo Product Definition Gate e implementação correspondente avançou.

Nenhuma issue foi fechada nesta auditoria porque fechamento de tracker e conclusão de gates devem refletir integração/release e autorização explícita quando aplicável.

## Processos ainda sem prova final no repositório canônico

O `GO-LIVE-CHECKLIST.md` e o gate de operação ainda registram itens que precisam ser reconciliados com os rollouts posteriores antes do piloto da Robinson & Robinson:

1. smoke completo de OWNER/MEMBER por convite;
2. confirmação canônica do estado atual do worker e da allowlist;
3. prova consolidada do fluxo comercial real orçamento → aprovação → comprovante → confirmação humana → `WON` → `HUMAN_ACTIVE`;
4. lifecycle multimodal completo e retenção de mídia em produção;
5. notificações externas Meta/template/recipients do fluxo operacional;
6. custo observado e qualidade do smoke registrados;
7. nenhuma falha crítica aberta;
8. URL de privacidade final, treinamento do proprietário e recuperação de contas/secrets fora do Git;
9. autorização separada para conectar o número real da Robinson & Robinson e iniciar o piloto.

Alguns passos antigos do checklist já têm evidências posteriores, como áudio real respondido e entrega Meta. Eles não devem ser repetidos só porque o checkbox histórico ainda está vazio; primeiro é preciso atualizar o checklist com a evidência dos rollouts recentes.

## Conclusão operacional

O problema principal não é falta de implementação acumulada. É falta de fechamento do tracker: há 44 PRs e 16 issues abertas, mas a maioria já foi superada ou concluída por releases posteriores.

A ordem recomendada é:

1. recuperar e versionar o banner social correto;
2. publicar o banner correto e atualizar/fechar o registro #124;
3. integrar a remoção Mimu #122, já autorizada;
4. limpar PRs e issues superadas, sem reexecutar trabalho já publicado;
5. reconciliar o `GO-LIVE-CHECKLIST.md` com os smokes de 13–15/09;
6. só então apresentar ao usuário um gate curto com as poucas decisões humanas que realmente restam para piloto real.
