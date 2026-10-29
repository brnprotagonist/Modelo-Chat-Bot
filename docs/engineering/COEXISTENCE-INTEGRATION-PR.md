## Summary

Integra a implementação do PR #269 à base do Meu Assistente validada pelo proprietário, como continuação da Issue #267.

```text
Conexão Meta → coexistência confirmada → configuração publicada → ativação OWNER
```

Draft: não liberar em produção. Configuração Meta ausente no runtime; número atual Cloud API ainda não está no Business App. Integração do gate de ativação à publicação atual e ensaio real permanecem pendentes.

## Evidence

- Antes: conflito de inicialização, colisão de numeração de migrations e fronteira incorreta da sessão de onboarding no painel.
- Depois: inicialização preserva configuradora e Meta; novas migrations 0028–0030 preservam as publicadas; tipos API/web e 22 testes focados aprovados.
- Consulta Graph somente leitura: `is_on_biz_app=false`, `platform_type=CLOUD_API`, verificação de código expirada. Isso não explica isoladamente o aviso de uma hora informado pelo proprietário.
- Detalhes e pendências: `docs/engineering/COEXISTENCE-INTEGRATION-STATUS.md`.

## Merge Danger

**Door:** two-way

Flag segue desabilitada. Não houve deploy, mudança do número ou migração real. Preservar credenciais, registros e versão publicada.

**Blast Radius:** onboarding

Inclui conexão Meta, sincronização e credenciais por tenant, controle humano por mensagem do aplicativo e gate de ativação. Bloqueado para produção até provas completas e autorização da operação concreta.
