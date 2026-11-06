# Painel claro e movimento — plano de implementação

> Execução proposta: implementar diretamente nesta sessão após revisão do escopo, seguindo superpowers:executing-plans.

**Objetivo:** aplicar o conceito branco aprovado, identidade oficial e movimento discreto ao painel.
**Arquitetura:** reutilizar React e CSS existentes; remover seleção de tema e overrides escuros locais, sem novas dependências.
**Tecnologias:** React 19, TypeScript, CSS, Playwright e Vitest existentes.
**Spec:** ../specs/2026-11-06-painel-claro-movimento-design.md

## Restrições
Tema exclusivamente claro. SVG oficial preservado. Transições de 120–180 ms e entradas de até 220 ms / 6 px. Movimento reduzido obrigatório. Sem alteração de regras comerciais ou produção.

## Atenção da revisão
Preferência escura persistida; Clientes com paleta própria; logo branca sobre fundo branco; deslocamento de rolagem nas conversas; transforms que conflitem com arraste do CRM.

## 1. Tema e identidade
Arquivos: apps/web/src/app.tsx, settings.tsx, styles.css e apps/web/index.html; conferir invite.tsx e platform.tsx.
- [ ] Registrar Issue com os critérios da spec no GitHub.
- [ ] Partir da base funcional recente em branch própria e conferir diff/worktree.
- [ ] Testar com sistema escuro e pulso-theme=dark: login e painel devem continuar claros; seletor escuro ausente.
- [ ] Retirar estado/listener/props de tema que deixarem de ter consumidores; remover override escuro de .crm-contacts.
- [ ] Aplicar superfícies claras e marca oficial na sidebar, login e estados de sessão; preservar favicon.
- [ ] Conferir carregamento das logos e contraste em cada contexto.

## 2. Movimento
Arquivos: apps/web/src/styles.css, crm.css e pontos mínimos de montagem em app.tsx.
- [ ] Verificar os seletores e mecanismos de montagem antes de animar.
- [ ] Aplicar transições delimitadas por propriedade em controles, filtros e seleção.
- [ ] Aplicar entradas discretas em páginas, menus, avisos e detalhes montados.
- [ ] Preservar posição de scroll e identidade de mensagens em refresh; não forçar remount de formulários ou histórico.
- [ ] Preservar transformações e eventos de arraste existentes.
- [ ] Adicionar tratamento global de prefers-reduced-motion, incluindo pseudo-elementos.
- [ ] Verificar no navegador movimento normal e reduzido, teclado, mobile e CRM.

## 3. Evidência e entrega
- [ ] Executar pnpm --filter @pulso/web typecheck e build.
- [ ] Executar lint/format dos arquivos alterados e pnpm exec vitest run --project web.
- [ ] Executar testes de navegador focados disponíveis; documentar qualquer dependência indisponível.
- [ ] Capturar prévias reais desktop/mobile com dados de teste e revisar o diff.
- [ ] Fazer revisão independente quando viável, sem usar Astra sem permissão.
- [ ] Fazer commit e PR focados na base correta, sem merge/deploy.
