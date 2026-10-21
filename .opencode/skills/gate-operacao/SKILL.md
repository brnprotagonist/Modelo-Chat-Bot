---
name: gate-operacao
description: 'Use para conferir, iniciar, reiniciar ou diagnosticar o Gate deste computador e manter sua configuração Windows/Cloudflare e integração com o Orca.'
---

# Operação do Gate deste computador

## Fonte e instalação ativa

O Gate ativo fica em `~/gate`, conforme escolha do usuário. O launcher está em `~/gate/launcher`; a configuração privada em `~/gate/config/.env`; os dados OAuth em `~/gate/data`; o catálogo em `~/.gate/skills`. Não retome a instalação antiga em Documentos/Codex nem copie credenciais de outro Gate.

O acesso autorizado é `https://mcp.dashblock.fun/mcp`, com issuer `https://mcp.dashblock.fun/oauth`, audience `https://mcp.local`, porta local 8761, provedor `cloudflare` e túnel nomeado `gate-bryan`. Não restaurar ngrok, URLs temporárias ou chaves duplicadas. Leia apenas chaves não secretas ao diagnosticar; só entregue o segredo ao proprietário quando ele o solicitar explicitamente. Nunca versione o segredo, seu hash, tokens, cert.pem ou chaves privadas.

## Configuração combinada

Preservar `discover`, atualização de catálogo em segundo plano 0, guard e fallback `builtin`, widget e fila desativados, timeout 300 segundos, concorrência 4, máximo de linhas 20000, histórico 2000, TTL OAuth 2592000 e limite de login 5. A captura de dados em tempo real está habilitada por escolha do usuário; isso não autoriza iniciar monitoramento contínuo de tela.

O Windows inicia a tarefa `Gate` no login, na sessão interativa do usuário, nível limitado, sem limite de execução e ignorando instâncias simultâneas. O atraso é de um minuto. O VBScript abre PowerShell oculto, que prioriza a venv e o Cloudflare. Há mutex contra duplicação e até 12 tentativas de disponibilidade Cloudflare, a cada 10 segundos. `Gate Restart` é uma tarefa separada para reiniciar a árvore de processos. Não usar serviços LocalSystem, NSSM ou Servy para substituir esse fluxo.

`run.ps1` deve avaliar o código de saída do cloudflared; avisos no stderr não equivalem a falha de autenticação. A leitura Python do `.env` deve aceitar UTF-8 com BOM (`utf-8-sig`). Preserve as credenciais existentes ao corrigir configuração.

## Skills e comandos

As 12 skills de `sooskca/skills` estão em `~/.agents/skills`, junto das adicionais autorizadas. `gate-sync` sincroniza esse catálogo com `~/.gate/skills`, preservando entradas existentes e resolvendo links. No Windows, uma junção de diretório é o fallback sem elevação quando links simbólicos não estão disponíveis. Execute e confira o resultado; não trate a simples existência de uma pasta como prova de que a skill é legível pelo Gate.

Descubra ferramentas com `mcp_servers_list` e `mcp_tools_search`; leia o schema antes de chamar `mcp_tool_call`. Desktop e Playwright são complementos já instalados. Não suponha que uma skill forneça credenciais para serviços externos ou que instalar um pacote valide todas as suas ações.

O `run_command` desta instalação usa o interpretador padrão do Windows. Para sintaxe PowerShell, invoque explicitamente `powershell.exe -NoProfile -File ...` ou o executável PowerShell 7 instalado. Não envie `& ...` presumindo que o comando será interpretado por PowerShell. Confira código de saída e resultado; ausência de erro no envelope MCP não prova sucesso do comando.

## Trabalho com o Orca

Para Pulso, carregue `pulso-orca-workflow` e sua referência completa. O assistente conectado ao Gate pode coordenar ou receber uma tarefa delimitada como executor; no segundo papel, carregue `pulso-gate-executor`. OpenCode é o executor principal e um único coordenador responde por cada tarefa.

Conversas externas ao Orca não possuem automaticamente uma identidade de coordenador local. Use a CLI oficial para iniciar um coordenador dentro do Orca e acompanhe sua sessão; não copie a identidade de outro terminal. Ele deve carregar o guia compatível de `orchestration`, criar Run/Task/Dispatch reais, conferir `worker_done`, revisar evidências e liberar o trabalhador após conclusão aceita. O estado durável do Orca comprova a execução, não o texto de uma mensagem isolada.

Sempre entregar prévia e aguardar autorização humana da versão, ambiente e ações antes de produção. Skills, modelos e ferramentas não substituem essa autorização.

## Verificação e limites

Conferir saúde local/pública, issuer/audience, recusa de acesso sem autenticação, OAuth com PKCE, pesquisa/leitura das skills e execução autenticada com código de saída zero. Testar navegador em uma aba de teste, preservando abas existentes. Capturar tela apenas quando necessário e autorizado; não testar cliques ou teclado em janelas sensíveis.

Reinício controlado passou na validação de 21/10/2026. Um novo login/reboot do Windows ainda depende de observação real: não declarar que foi testado sem evidência. A configuração não garante ausência absoluta de falhas nem disponibilidade de contas externas.
