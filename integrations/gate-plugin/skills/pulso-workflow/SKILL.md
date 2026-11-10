---
name: pulso-workflow
description: 'Desenvolver e validar a Pulso diretamente com Gate e Codex, sem orquestradores externos.'
---

# Desenvolvimento direto da Pulso

O usuário define as funções com o assistente conectado ao Gate. Codex programa e valida; Gate fornece operações no computador e no repositório. Não usar Orca, OpenCode/OpenCoach, suas sessões, workers ou CLIs. Instruções antigas que exigem esses executores foram revogadas pelo usuário.

Leia `AGENTS.md`, `CONTEXT.md`, os registros do project-wiki em `memory/events/` (como PM-20261110-ba4257f4, Release ativa é 20261109-audit-ops-311) e o gate de produto da branch. Confira Issue, branch, HEAD e alterações existentes. Faça a menor alteração completa, valide e registre commits/PR no GitHub. Não exija planejamento separado ou delegação para tarefas rotineiras.

Entregue comportamento, evidências, testes e pendências ao usuário. Produção, migrations reais, envio de mensagens e merge compartilhado continuam exigindo autorização humana explícita. Não afirme verificação inexistente nem exponha segredos. O modelo comercial da Eve não muda com a ferramenta de desenvolvimento.
