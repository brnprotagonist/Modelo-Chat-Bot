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
