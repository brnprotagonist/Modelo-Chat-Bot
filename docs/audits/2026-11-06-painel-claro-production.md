# Painel claro publicado em 06/11/2026

O proprietário aprovou a implementação e a publicação nesta conversa. Issue #291, implementação e correções no PR #292, integrado na base funcional feat/clientes-288 após checks verdes. O restante da sequência de PRs antiga não foi incorporado à main nesta entrega.

## Artefato ativo

- Fonte do painel: 0e74bb1216b6b5fa5d53eb942fa960a1e19d9c41.
- SHA256 do pacote: a0081ad89071473af3ddf55cdde66034b1b91c21b24ba1e848864e1fe28782f2.
- JavaScript público: /assets/index-EZzjZy8S.js.
- CSS público: /assets/index-DTVzfwsa.css.
- Aplicação/API preservada em /home/ubuntu/pulso/releases/20261105-clientes-288.
- Publicação somente de apps/web/dist, por troca atômica. Arquivos antigos com hash foram conservados para abas abertas.
- Recuperação: /home/ubuntu/pulso/releases/20261105-clientes-288/apps/web/dist.panel-0e74bb1216b6 contém o dist anterior. A função exchange do helper scripts/publish-panel-appearance.py troca os dois diretórios de volta.
- Relatório operacional no servidor: /home/ubuntu/pulso/panel-0e74bb1216b6.json.

## Verificação

- CI completo: [42230275088](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42230275088) e [42230264323](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42230264323), ambos aprovados no commit publicado.
- 365 testes aprovados em 52 arquivos, 37 avaliações comerciais e 83 cenários de navegador.
- Tipagem, lint, formatação, build, readiness/migrações em banco de teste e exercício de restauração aprovados.
- Troca atômica e retorno exercitados em diretório descartável na OCI antes do corte.
- Após o corte, o servidor respondeu com o HTML e os assets esperados. Health/readiness retornaram 200.
- PID da API preservado e hash do runtime.env idêntico antes/depois; nenhuma migration real ou mudança de configuração foi executada.
- No navegador público, sessão de proprietário existente de Pulso Homolog carregou o novo bundle. Tema e color-scheme claros mesmo com pulso-theme=dark; sidebar branca; logo oficial /pulso-wordmark-light.svg carregada.
- Clientes abriu com color-scheme light e fundo rgb(247, 248, 250), sem overflow horizontal.
- Não houve envio de WhatsApp, inferência de IA ou edição de dados comerciais na conferência.
- Evidências visuais versionadas usam somente dados sintéticos em docs/engineering/evidence/painel-claro/.

## Limitação

A revisão independente foi tentada e ficou indisponível por erro HTTP 429 no Codex Native2. Não há parecer independente aprovado; houve revisão do autor, testes de regressão e CI completo aprovado.

## Correções incorporadas

Estados técnicos agora têm rótulos legíveis. O histórico mobile só recebe seu posicionamento inicial quando visível; refresh preserva a rolagem manual. Entradas de página usam opacidade para evitar arredondamento subpixel na medição de alvos de toque. Demais controles, menus, detalhes e mensagens mantêm movimento discreto, com desativação global em prefers-reduced-motion.
