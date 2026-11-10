# Jornada do assistente — issue #303

Candidata sobre os PRs #300 e #302. A publicação em produção permanece separada da revisão desta entrega.

## Comportamento

A tela existente oferece quatro atalhos: **Configurar → Revisar → Testar → Publicar**.

- Configurar abre a configuradora e posiciona o foco na mensagem.
- Revisar abre os dados da empresa para conferência.
- Testar abre a conversa isolada com o rascunho salvo. Alterações pendentes precisam ser salvas primeiro.
- Publicar abre a revisão existente. A autorização explícita do proprietário e a confirmação no servidor continuam necessárias.

Navegar pelos atalhos não inicia inferência, não salva e não publica. Os controles respeitam as capacidades da sessão e impedem ações enquanto há uma operação conflitante.

## O que significa “Testado nesta sessão”

O indicador aparece somente depois de uma resposta válida à simulação explícita da revisão salva atual. Uma falha, resposta de outra revisão, resposta cancelada ou sessão anterior não marca o rascunho.

Alterar os campos invalida a indicação para o conteúdo em edição. Salvar uma revisão nova exige novo teste para obter a indicação. Reverter uma edição ainda não salva pode recuperar a indicação da mesma revisão efetivamente testada.

A indicação é local à sessão e à revisão. Não representa aprovação da qualidade, avaliação completa ou publicação. O proprietário continua podendo revisar e publicar sem contratar uma chamada adicional de teste. Nenhum dado de simulação é enviado aos clientes.

## Preservação

Os endpoints, o histórico de versões, rollback, confirmação de publicação incerta, catálogo, modelos e provedores existentes foram preservados. Não há dependência ou migração nova.

Os botões nativos mantêm navegação por teclado; os painéis existentes restauram o foco. Os atalhos têm alvo de toque mínimo de 44 px na prévia móvel.

## Evidência

- Regressão de navegação: falha esperada antes da implementação; aprovação depois.
- Regressão do indicador: falha esperada após resposta válida sem o indicador; aprovação depois.
- Seis cenários do simulador aprovados: envio explícito, revisão nova, falha sem retry automático, envio concorrente único, navegação sem mutação, resposta de revisão inválida e resposta atrasada cancelada.
- Prévia: [desktop](evidence/assistant-journey/desktop.png) e [celular](evidence/assistant-journey/mobile.png).
- CI aprovado: 402 testes, 37 avaliações, 34 migrações, restauração de 39 tabelas e 102 cenários de navegador. Resultado integrado, revisão independente e limitações da execução local Windows registrados na pasta de evidência.

A próxima frente é controle de consumo da IA. A coexistência do WhatsApp Business permanece por último, conforme decisão do proprietário.
