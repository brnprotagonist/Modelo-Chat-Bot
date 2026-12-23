# Consumo de IA — critérios da issue #305

Continuação autorizada da auditoria, após #303. O runtime WhatsApp ainda não tem ledger e limite por empresa abrangentes (C05). Configurador e simulador têm cotas próprias, que serão preservadas. A coexistência WhatsApp Business fica por último.

Entrega vertical: consumo observável e limite mensal de consultas iniciadas pela Pulso, configurável pelo proprietário, sem inventar custo financeiro.

- Registrar antes de cada consulta potencialmente paga iniciada pela aplicação: decisão comercial, simulador, configuradora de texto/áudio, transcrição e interpretação de mídia. Distinguir origem/modelo; tentativa nova ou retry explícito gera novo registro.
- Reserva atômica por empresa e mês UTC. Teto em consultas inteiro, anulável; zero pausa novas consultas. Ausência de teto preserva operação atual e é exibida como sem limite configurado. Alterar/resetar uma conversa não reinicia a cota.
- Reserva que pode ter chegado ao provedor permanece contabilizada após falha/reinício. Só liberar tentativa comprovadamente não iniciada. Nenhum fallback pode contornar a reserva.
- Tokens e custos somente quando reportados pelo provedor. Eve 0.64.0 fornece eventos step.started/step.completed com modelId e usage; o adaptador atual descarta events. Ler esses dados tipados/validados, incluindo passos adicionais, e não registrar conteúdo ou metadados brutos. Valores ausentes são desconhecidos, jamais zero.
- Limite rígido de consultas da aplicação não equivale a um teto financeiro ou a número garantido de requisições internas de um provedor. Não apresentar esse limite como franquia financeira ou cobrança. Custo reportado é informativo e não é fatura do cliente.
- Expor consumo do período, distribuição por origem, resultados e medições ausentes; aviso a partir de 80% e pausa no teto, sem email/WhatsApp automático.
- Somente OWNER altera o teto, com validação no backend, controle de versão, contexto esperado da empresa exibida e auditoria. O contexto esperado nunca escolhe o alvo: deve coincidir com a empresa autenticada. Preservar isolamento RLS e suporte autorizado.
- No teto, novas consultas não alcançam o provedor. Intake/manual permanecem disponíveis; o worker interrompe a geração de forma segura e sinaliza atenção humana, sem loop de inferência/retry nem resposta externa inventada.
- UI reutiliza Configurações da empresa. Estados loading/erro/sem dados/limite atingido devem ser honestos; uso mobile e teclado.
- Testar concorrência (N vagas, N aceitas), alteração de teto, fronteira do mês, reinício/resultado incerto, estorno apenas antes do envio, tenant cruzado, MEMBER, erro de medição, orçamento negado nos diferentes caminhos, nenhum fallback/retry automático e evidência E2E.

Sem mudança de modelo, provider, identidade, cobrança, envio real, merge, deploy ou migração de produção. Não declarar C05 financeiro integral concluído: capacidade de teto financeiro estrito do provedor e sua contratação são uma frente distinta a ser avaliada com os números reais.

## Aviso de crédito do provedor

O dono da plataforma recebe dois avisos sobre a conta da Vercel AI Gateway. Os dois vão por e-mail para `PLATFORM_ALERT_EMAIL`. Eles também aparecem em **Orçamento de IA** e em **Contas Kapso**, na administração. Não existe push para o dono da plataforma: a inscrição de push pertence a uma empresa.

| Aviso | Quando abre | Quando fecha |
| --- | --- | --- |
| Crédito da IA acabando | O saldo fica abaixo de `AI_CREDIT_ALERT_THRESHOLD_USD` (padrão: 3) | O saldo volta ao limite ou acima dele |
| IA parada por falta de crédito | Um turno de venda termina com `AI_PROVIDER_BUDGET` | A IA responde ao próximo turno de venda |

- A API lê o saldo quando sobe e depois a cada hora, em `GET {AI_GATEWAY_BASE_URL}/credits`. A rota é gratuita e não chama modelo.
- A leitura só roda com `SALES_WORKER_ENABLED=true`, porque usa `AI_GATEWAY_API_KEY`.
- Cada aviso envia no máximo um e-mail por dia de Brasília.
- Uma leitura que falha registra `ai_credit_check_failed` no log, sem a chave. Ela não abre nem fecha aviso.
- No banco, os dois avisos usam os tipos `ai_budget_warn80` e `ai_budget_limit` sem `tenant_id`. Com `tenant_id`, os mesmos tipos continuam sendo o teto da empresa.

**Limite deste aviso.** A rota `/credits` informa só o saldo da conta. Ela não informa o orçamento do time nem o da chave. Em 03/12/2026, a chave parou no orçamento de US$ 3,00 com US$ 4,26 de saldo. Nesse caso, só o segundo aviso dispara. Mantenha os orçamentos da Vercel acima do gasto esperado do mês.
