# Painel clean publicado em 06/11/2026

Issue #298; PR #297. Publicação autorizada pelo proprietário após a prévia navegável.

## Resultado

- Cinco áreas: Atendimento, Contatos, CRM, Assistente e Relatórios.
- Atendimento reúne Conversas e Pendências, sem duplicar o histórico na aba de pendências.
- Ficha lateral recolhível, resumo comercial em expansão e controles de conversa preservados.
- Tema claro com acento violeta, logo oficial e movimento reduzido respeitado.
- Textos e nomes de áreas padronizados; removidos título repetido de Contatos, frase promocional do Assistente, referência interna ao MVP e botão de anexo sem implementação.
- Configurações permanece na engrenagem ao lado da empresa. Regras comerciais, permissões e confirmação de pagamentos preservadas.
- Sem mudança no runtime do assistente ou no banco.

## Artefato

- Commit do painel: f94fd09ef512a3d355dcce0a8e2e8b2c987f08b4.
- Frontend construído em 6153da36d60313a4756d1d1ba8f096d3dd0935e8; árvore apps/web idêntica à do commit publicado. Os commits posteriores alteram somente testes.
- SHA256 do pacote: 4b6c9b60458d261ef00c910fb4113302a6ea9556e43e91faef15e4be52674455.
- Entrada: index-C8f_H5gT.js e index-CNtCie1d.css.
- Aplicação permanece em /home/ubuntu/pulso/releases/20261105-clientes-288.
- Publicação aproximadamente às 14h37 de Brasília: troca atômica apenas de apps/web/dist.
- API sem reinício; runtime.env com checksum preservado; nenhuma migração real.
- Versão anterior em apps/web/dist.panel-f94fd09ef512, dentro da mesma release.
- Relatório operacional: /home/ubuntu/pulso/panel-f94fd09ef512.json.
- Assets anteriores permanecem disponíveis para abas já abertas.

Recuperação: usar exchange de scripts/publish-panel-appearance.py entre dist e o diretório anterior acima, após verificar a release ativa.

## Validação

Duas execuções completas aprovadas para f94fd09:
- [42261515783](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42261515783)
- [42261507955](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42261507955)

365 testes, 37 avaliações e 91 cenários de navegador aprovados. Tipagem, lint, formatação, build, verificação de migrações em banco isolado e ensaio de restauração aprovados. Doze cenários visuais locais aprovados.

Revisão independente identificou posicionamento da ficha em telas médias e navegação de um teste de sessão expirada. Ambos foram corrigidos e cobertos pela validação.

Durante a validação, dois testes de entrada consultavam mensagens antes da persistência final; passaram a aguardar a conclusão, preservando as verificações exatas. Seletores de envio do configurador e do título do Assistente foram corrigidos. Busca de Contatos passou a usar o mesmo nome acessível nos dois componentes. Nenhuma dessas correções altera o motor comercial.

## Conferência após a troca

- Acesso público pelo navegador autenticado em Pulso Homolog.
- JavaScript e CSS responderam HTTP 200 e seus SHA256 coincidiram com o pacote local.
- Menu de cinco áreas, duas abas de Atendimento, recolher/reabrir ficha e busca de Contatos conferidos.
- Tema claro e ausência de overflow horizontal em 1440px e 390px.
- Lista e navegação móvel disponíveis.
- Saúde e readiness internos aprovados pelo publicador.
- Nenhuma mensagem de WhatsApp, inferência ou alteração comercial realizada na conferência.

O carregamento sob demanda continua ativo. JavaScript inicial de aproximadamente 252,19 KB, mantendo a redução da publicação anterior. A publicação não promete eliminar latência de autenticação ou banco.
