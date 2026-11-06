# Painel objetivo publicado em 06/11/2026

Issue #294 e PR #295 integrado após validação completa. Continuação da interface clara autorizada para produção nesta conversa.

## Mudanças
- Área autônoma Oportunidades e seu resumo duplicado retirados da navegação; dados e regras do CRM preservados.
- Configurações em engrenagem acessível ao lado do nome da empresa, inclusive no editor do Assistente.
- Retirados Painel ADM, faixa de sincronização saudável, faixa de proprietário da própria empresa, contadores repetidos e descrições sem utilidade operacional.
- Avisos reais de erro/suporte a outra empresa e retorno à administração preservados.
- Consultas por tela, cancelamento ao sair e histórico atualizado somente no atendimento.
- Revalidação de sessão por /api/me ao voltar à aba, com guardas de geração/contexto.
- CRM, Assistente e Configurações em módulos sob demanda.

## Artefato e recuperação
- Painel ativo: 8bb55340881786e3365249f1254ed7595dfe2a38.
- Pacote SHA256: 57c8a3c9546f0d82437c0f9e2ee99a3ce947e782f1efc7ba6610b146fa022a3c.
- Entrada pública: index-CKJzJvJ0.js e index-CamjTpBA.css.
- Aplicação/API permanece em /home/ubuntu/pulso/releases/20261105-clientes-288.
- Apenas dist foi trocado atomicamente; API sem reinício, runtime.env inalterado e nenhuma migração real.
- Versão anterior guardada em /home/ubuntu/pulso/releases/20261105-clientes-288/apps/web/dist.panel-8bb553408817.
- Recuperação: trocar esse diretório com apps/web/dist usando exchange em scripts/publish-panel-appearance.py.
- Relatório operacional: /home/ubuntu/pulso/panel-8bb553408817.json.
- Assets antigos com hash permanecem disponíveis para abas já abertas.

## Evidência
- CI [42238328840](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42238328840) e [42238319450](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42238319450) aprovados.
- 365 testes em 52 arquivos, 37 avaliações e 88 cenários de navegador aprovados.
- Tipagem, lint, formatação, build, readiness/migrações em banco de teste e restauração aprovados.
- Testes locais reproduziram primeiro overfetch, cabeçalho oculto e sessão expirada sem revalidação. Nove cenários visuais passaram após correção.
- JavaScript inicial 358,34 KB → 252,11 KB (cerca de 30% menor); gzip 104,12 KB → 76,06 KB (cerca de 27% menor).
- Ao entrar no CRM, cinco consultas gerais desnecessárias → zero; as APIs próprias continuam.
- Conferência pública autenticada em Pulso Homolog: sem links de Oportunidades/Configurações e sem faixas redundantes; engrenagem funcional e tema claro.
- CRM e Configurações carregaram chunks separados. Ao abrir Configurações, foi observada apenas /api/settings, sem coleções gerais.
- No estúdio real, cabeçalho, engrenagem e retorno administrativo ficaram visíveis, sem overflow horizontal.
- Nenhuma mensagem WhatsApp, inferência ou edição de dados comerciais foi realizada na conferência.

## Limites
O tempo de autenticação/banco não foi removido. /api/me levou cerca de 2,35 s na observação inicial; a melhoria comprovada é em payload e consultas, não uma promessa de latência instantânea. Revisão independente indisponível por HTTP 429; não há parecer independente aprovado.
