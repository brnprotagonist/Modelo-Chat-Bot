# Auditoria de trabalho aberto e aprovações — atualizada em 16/09/2026

## Resultado da limpeza

A limpeza do tracker foi autorizada pelo proprietário em 16/09/2026 e executada sem apagar branches ou reescrever histórico.

- PR #122, que remove a referência pública obsoleta da Mimu, foi integrada na `main`.
- 43 PRs antigas, empilhadas, documentais ou superadas por releases posteriores foram fechadas.
- 15 issues já implementadas foram fechadas.
- Nenhuma branch histórica foi apagada.
- A PR #125 é a última PR aberta durante esta atualização e existe apenas para registrar o resultado final desta auditoria. Depois do merge, o alvo é zero PRs abertas.
- A issue #80 permanece aberta e é o único gate humano do piloto real.

## Banner social e landing

O banner social correto foi recuperado do arquivo fornecido pelo proprietário, versionado e publicado. A origem oficial permanece em `landing/assets/pulso-share.png` e a versão específica para preview do WhatsApp/Meta usa `landing/assets/pulso-share-whatsapp-20260916.jpg`.

A imagem de preview publicada é JPEG 1200x628, 185495 bytes, SHA-256 `e9ccdf1ec2d9b455a9ccba6a7b90cc31024256167937e1f25239185f3b1e4cc4`. A landing usa uma URL Open Graph nova para evitar o cache antigo do WhatsApp. Meta e WhatsApp receberam os metadados novos em validações repetidas, e o proprietário confirmou visualmente o preview no WhatsApp.

O endereço canônico da landing continua `https://pulso-ewb.pages.dev/`.

## O que foi fechado

As PRs de rollout/documentação antigas foram fechadas porque o runtime correspondente já havia sido publicado ou porque foram substituídas por versões posteriores. As antigas PRs empilhadas de implementação também foram fechadas quando o conteúdo relevante já estava na linha canônica ou havia sido absorvido por um release integrado.

O mesmo critério foi aplicado às issues de implementação do MVP. Tickets #51 a #62, a spec pai #46, a issue de super-admin #84 e o guided entry #103 não representam mais trabalho aberto.

O histórico permanece acessível nas PRs, commits e branches fechados. Fechar o tracker não removeu código nem evidência histórica.

## Único gate restante

A issue #80 concentra agora somente os pontos que ainda bloqueiam o piloto real da Robinson & Robinson:

1. smoke real de convite e aceite de OWNER/MEMBER;
2. propriedade e recuperação das contas de provedores registradas fora do GitHub;
3. WABA e número de produção legítimos e saudáveis;
4. imagem/documento e lifecycle de mídia bruta provados fim a fim;
5. notificações externas Meta e `pnpm onboarding:check smoke` verdes com worker pausado;
6. fluxo comercial completo provado em ambiente controlado, incluindo orçamento, pagamento, `WON` e `HUMAN_ACTIVE`;
7. custo/qualidade do smoke registrados e nenhuma falha crítica aberta;
8. privacidade final, treinamento do proprietário e decisão explícita do estado do worker;
9. autorização separada para conectar o número real e iniciar o piloto.

O texto da issue #80 foi atualizado para a arquitetura atual, usando Backblaze B2 e Vercel AI Gateway, e removendo referências antigas que já foram superadas.

## Estado operacional

Não existe alteração funcional da Pulso aguardando publicação por causa desta limpeza. Landing, painel e runtime continuam separados do gate de go-live. Deploy técnico não autoriza piloto.
