# Painel claro e movimento

Issue #291. Direção aprovada em 06/11/2026: conceito branco do PR #290, marca oficial e animações discretas. Publicação autorizada na mesma conversa.

Base funcional: feat/clientes-288 em 39e41e7. A entrega altera somente frontend; publicação deve preservar API, runtime, banco e configuração.

Plano executado diretamente com Ponytail e executing-plans. Registro: testes de navegador falharam primeiro por preferência escura persistida, sidebar escura e Clientes com color-scheme dark. Decisão: CSS nativo, sem dependências novas. A busca global sem comportamento foi retirada; notificações abrem Hoje. Campos personalizados e fluxos comerciais permanecem disponíveis.

Validação e publicação serão registradas após execução. Os testes visuais usam rotas de API com dados sintéticos e não substituem integração real de backend.

## Validação local
- 3 cenários de navegador com dados sintéticos passaram: preferência escura antiga, logo e interações, mobile e movimento reduzido em Clientes.
- 11 testes unitários do frontend passaram.
- Suíte disponível: 190 aprovados, 175 ignorados por falta de PostgreSQL de integração local; nenhum teste falhou.
- Tipagem web, ESLint focado e build com URL de produção passaram.
- Revisão independente tentada: indisponível por HTTP 429 no Codex Native2; não há parecer independente aprovado.
- Prévia desktop/mobile em evidence/painel-claro/.
- Publicação será somente de dist, com checksum, troca atômica e rollback. API e configuração não serão reiniciadas/alteradas.

## Correção encontrada no CI
A execução 42226783388 passou nos testes de banco, avaliações, readiness e restauração, mas apontou duas expectativas antigas de texto de estado e a falha de rolagem mobile existente. As expectativas agora usam rótulos legíveis. A falha de rolagem foi reproduzida localmente: o histórico era marcado como aberto enquanto seu painel estava oculto. O posicionamento inicial agora espera clientHeight positivo e acompanha a troca de painel. A posição manual não muda no refresh. Quatro cenários locais passaram após a correção.

A segunda execução remota aprovou rolagem e estados, mas identificou arredondamento de getBoundingClientRect em alvos de toque (43,999984 px durante translate da página). Entradas de página passaram a usar apenas opacidade; menus e painéis continuam com deslocamento curto. O limite de toque de 44 px não foi relaxado.
