# Atualização do plugin Gate

Esta pasta guarda os arquivos alterados do plugin privado Gate para sincronizar seu comportamento com o workflow da Pulso. É um pacote de atualização parcial: as configurações MCP e outros arquivos não modificados são preservados pelo editor de plugins.

Identidade existente: `plugins_6ad67d939cf88191b9943f274dbff7b9`. A publicação deve usar a versão/release atual conferida no backend; não presumir que o ID de release anterior continua válido.

A skill do plugin carrega `pulso-workflow` no Gate. O fluxo é Gate para operações e Codex para programação, sem Orca ou OpenCode/OpenCoach; o antigo documento de workflow deixou de ser instrução (registro do wiki PM-20261110-3c7a769f, Sem skills obrigatórias; AGENTS.md só com detalhes do projeto). Instale/confira as cópias locais com `scripts/sync-pulso-agent-context.ps1` antes de validar o pacote. O sincronizador desativa os pacotes locais legados com backup fora dos catálogos, sem desinstalar aplicativos ou apagar seus dados.

Os manifests preservam identidade, apresentação, prompts e conexão existentes. Mudanças de infraestrutura, credenciais e produção da Pulso não fazem parte desta atualização de instruções.
