# Desenvolvimento direto — 21/10/2026

O usuário revogou o workflow de Orca e OpenCode/OpenCoach e escolheu Gate para operações e Codex para programação. A decisão substitui as instruções anteriores, não as regras de segurança do produto.

## Alterações

- Removidos configuração OpenCode, perfil Pulso Engineer e protocolo de orquestração do repositório.
- Removidas exigências de Orca das instruções atuais; handoff antigo marcado como histórico superado.
- Skills locais `orchestration`, `pulso-orca-workflow` e `pulso-gate-executor` retiradas dos catálogos de Gate e Codex, com cópias recuperáveis fora dos catálogos ativos.
- Perfil global dedicado Pulso Engineer retirado da pasta de agentes OpenCode. Aplicativos, credenciais e dados não foram desinstalados ou apagados.
- `pulso-workflow`, `gate-assistente`, `gate-operacao` e `gate-skill-policy` sincronizadas a partir das fontes versionadas. O sincronizador não reinstala os executores antigos.
- Plugin privado Gate atualizado para `0.1.9`, release `pluginrel_6ad92097029c819195495016e22c7cbb`; identidade, escopo privado, apresentação, prompts e conexão preservados.

## Verificações

- Sincronizador executado duas vezes com sucesso, sem reinstalar pacotes legados.
- Assertions confirmaram ausência das três skills legadas nos dois catálogos, ausência do perfil dedicado e igualdade das quatro skills instaladas com as fontes.
- Busca do catálogo Gate para Pulso retornou apenas `pulso-workflow`.
- Leitura do plugin publicado confirmou versão e ausência das regras antigas de delegação. Manifests preservados, exceto versão; arquivos MCP existentes retidos.
- `git diff --check` aprovado. Não foram executados testes de runtime, pois não houve alteração de aplicação ou produção.

O Neon, o WhatsApp, o Playbook e o modelo de produção da Eve permanecem inalterados. Histórico Git e auditorias anteriores foram preservados. Conversas já abertas podem manter descrições antigas de skills em contexto; elas não autorizam retomar o fluxo revogado. Não foi testado um novo início completo do aplicativo Codex.
