# Etapa separada — coexistência do WhatsApp

Status: **STANDBY**, por orientação do proprietário em 08/11/2026. A coexistência deixa de ser uma atividade encadeada automaticamente ao fechamento da auditoria. O trabalho parcial da issue #267 / PR #269 permanece como referência para uma integração futura; não é uma entrega homologada.

## Entrada da etapa

Revalidar requisitos oficiais, elegibilidade da conta/número e permissões efetivas antes de escolher integração direta Meta ou fornecedor. A decisão deve registrar titularidade dos ativos, custos, limitações do histórico, dependência do fornecedor e saída. O estudo atual está no registro do wiki PM-20261110-8a440b3c (Coexistência do WhatsApp Business App adiada; canal segue Cloud API oficial).

A versão exata da aplicação, a identidade restrita de banco, backup/restauração e rollback precisam estar conferidos. Usar uma conta e interlocutores de teste autorizados. Aprovação de código não autoriza mensagens reais ou alteração da conta Meta.

## Execução mínima

1. Conferir o trabalho parcial contra a aplicação consolidada e registrar os critérios na issue.
2. Implementar conexão vinculada à sessão e empresa, autorização no servidor e estados operacionais verificáveis.
3. Integrar ingestão, status e eventos de coexistência com idempotência, isolamento e preservação do atendimento humano.
4. Validar com adaptadores de teste assinatura, repetição, ordem dos eventos, mídia, revogação e ausência de resposta duplicada.
5. Após autorização da operação real, homologar conexão, recebimento, persistência, inbox, resposta, uso simultâneo do Business App, reconexão, revogação e recuperação.

## Saída

Evidência datada do fluxo real em número elegível, sem resposta duplicada, com controle dos ativos, limites do histórico e procedimento de saída documentados. Testes simulados, webhook200 ou número cadastrado não encerram essa etapa. Não alterar modelo comercial da IA, condição de venda ganha ou confirmação humana de pagamento para acomodar a integração.
