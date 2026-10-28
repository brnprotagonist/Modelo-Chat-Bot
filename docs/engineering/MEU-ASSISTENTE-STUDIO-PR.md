## Summary

Closes #280. Meu Assistente passa a configurar a empresa pela conversa, testar o rascunho com IA real e publicar uma configuração comercial completa para o WhatsApp.

```text
Conversa → proposta → rascunho salvo → teste isolado
                                     ↓ revisão OWNER
                            perfil + serviços + preços
                                     ↓ transação única
                           versão ativa no WhatsApp
```

- Studio no tema do painel, com chat e teste lado a lado; empresa, catálogo e ajustes em painéis laterais.
- Coleta contextual pergunta o que falta, preserva respostas parciais e usa necessidade já informada para avançar a venda. Prévia fictícia removida.
- Microfone normalizado em WAV, validação WebM corrigida e recuperação temporária após falha. Transcrição editável, sem envio automático.
- Snapshot versiona negócio, serviços, preços, base de cobrança, escopo, duração e regras. Teste e WhatsApp usam o mesmo montador de contexto; publicação e rollback ativam perfil e catálogo juntos.
- Revisão sem resumos duplicados, regras/histórico recolhidos e status real de publicação. Falha de confirmação exige consulta antes de outro POST.
- Validador aceita o nome completo com pontuação natural, preservando serviço, valor e base corretos. Evita rejeitar R$ 550 apenas por escrever “empresa, de 3 dias” em vez de “empresa (3 dias)”.

Luna somente na configuradora; Eve/DeepSeek comercial preservado. Uma chamada por envio explícito, sem IA adicional para resumo ou reformulação. Testes não enviam mensagens nem publicam configurações reais.

## Evidence

- **Before:** versão 2 já ativa, resposta correta de R$ 550 rejeitada por grafia literal do serviço; fallback indevido para responsável.
  **After:** reprodução com snapshot publicado retorna R$ 550 e passa na validação. Regressões rejeitam preço, serviço, duração e base incorretos, inclusive outro serviço abreviado após vírgula.
- Teste de regressão vermelho/verde; 53 testes focados e 29 E2E no Brave sem retries. Cobertura de publicação atrasada, confirmação perdida, consulta sem republicar, rollback e mobile.
- Smoke de áudio/alinhamento: três chamadas totais (transcrição, Luna e vendas). Diagnóstico da publicação: duas chamadas comerciais totais (reprodução e candidata), sem sender ou escrita comercial.
- CI final e ativação registrados no [relatório operacional](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/audits/2026-10-28-assistant-publication-production.md).
- CI final: 344 testes, 37 evals e 71 E2E aprovados (um retry no teste preexistente de rolagem). Candidata publicada com backup restaurado; serviços saudáveis, sem merge.
- [Critérios de áudio e snapshot](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/MEU-ASSISTENTE-ALINHAMENTO-AUDIO.md), [critérios da publicação](https://github.com/brnprotagonist/Modelo-Chat-Bot/blob/feat/assistant-studio-redesign/docs/engineering/MEU-ASSISTENTE-PUBLICACAO.md).

## Merge Danger

**Door:** two-way

Migração expansiva preserva versões legadas. Perfil/catálogo imutáveis e rollback conjunto; backup restaurado e release anterior preservados. Sem merge.

**Blast Radius:** atendimento

Painel, configuradora, catálogo, publicação e montagem/validação do contexto comercial compartilhada com WhatsApp. Isolamento entre empresas, autorização, controle humano e preços continuam obrigatórios. Estado ativo confirma configuração registrada; não comprova entrega de mensagem pela Meta nem identidade literal entre respostas geradas.
