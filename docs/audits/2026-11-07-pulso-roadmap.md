# Pulso — planos A/B/C e roadmap mestre

Referências: [auditoria](2026-11-07-pulso-audit.md), [mercado/custos](2026-11-07-pulso-market.md), [rollout](2026-11-07-pulso-rollout.md), [issue299](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/299).

Estimativas são faixas de dias úteis de engenharia para alguém familiarizado com o produto. Não incluem espera por revisão Meta, negociação, entrevistas, aprovações ou operação de clientes. Custo interno=esforço×D, onde D é a diária real a definir; não se inventou tarifa de equipe. Somar fornecedor, consumo, suporte e contingência. IDsP0 ficam reservados a incidente/risco crítico comprovado; nenhum incidenteP0 foi demonstrado.

## Plano A — WhatsApp e coexistência

Objetivo: dono conectar número elegível, manter uso do Business App quando permitido, testar, acompanhar falhas e sair sem perder controle dos ativos. Preservar IA, CRM e histórico próprios. EvidênciasF05/F12/F13/F17.

| ID / prioridade / esforço | Diagnóstico, objetivo e impacto | Dependências e módulos | Implementação, teste e aceite |
| --- | --- | --- | --- |
| A01 P1 / 1–2d / baixa | Requisitos Meta e elegibilidade ainda sem prova; evitar escolher caminho inviável | App Meta, empresa/conta autorizada; docs/ADR de integração | Registrar appreview, permissões, WABA, número, coexistência elegível, faturamento e titularidade. Aceite: evidências atuais da conta e decisão direta×BSP com saída documentada |
| A02 P1 / 3–5d / média | Há cadastro, não estado operacional verificável | A01+C01; backend integrações,settings,UIWhatsApp | Máquina de estados pequena, último teste/recebimento, motivo seguro, token server-side. Testes número desconhecido, permissão revogada, assinatura inválida, retry e tenant cruzado. Aceite: cadastro nunca vira “ativo” sem prova |
| A03 P1 / 5–8d / alta | Signup/coex parcial não integrado | A01/A02+C02; worktree de coexistência,webhooks,providers | Reutilizar trabalho existente após review. state vinculado à sessão/tenant, callback limitado e idempotente, vínculo único WABA/número. Direta preferencial; TP Lite apenas se habilitado e escolhido. Aceite: callback repetido/cruzado falha seguramente |
| A04 P1 / 4–7d / alta | Echo/histórico parcial não comprova sincronização | A03; parser,ingestão,jobs,mídia,inbox | Deduplicar eventos, separar mensagem do App/IA, evitar loops e dupla resposta; política explícita de histórico disponível. Testes fora de ordem,duplicados,status,echo,reinício e mídia. Aceite: uma conversa coerente sem reenvio indevido |
| A05 P1 / 2–4d / média | Conclusão precisa de prova real, incluindo saída | A02–A04+C03; UI,ops,testescontrolados | Em conta elegível e número autorizado: signup→receber→persistir→ver no inbox→responder→App coexistir→reconectar→revogar. Sem disparos a terceiros. Aceite: evidência datada, custos, titularidade, limite de histórico e rollback; mock não encerra tarefa |

Alternativas: direta reduz intermediação mas depende da aprovação própria. YCloud TP Lite pode reduzir atrito inicial mediante habilitação, com API/webhook/custo/portabilidade do provedor. Comparar também um segundo BSP apenas se houver bloqueio comercial/técnico concreto: Twilio e 360dialog são candidatos a cotação, não foram contratados nem homologados. Não adicionar dois provedores simultâneos antes de validar o primeiro.

Checklist de segurança: segredos no servidor, URLs temporárias fora de logs, OAuth state/sessão, assinatura sobre corpo bruto, dedupe transacional, tenant no vínculo, credenciais não compartilhadas no browser, acesso mínimo e revogação. Não exigir que o cliente abandone o aplicativo se a proposta depende de coexistência.

## Plano B — experiência e redesign

Objetivo: concluir a jornada sem treinamento técnico e trabalhar em atendimento/vendas sem perder contexto. A base editorial atual e o React existente são reaproveitados. EvidênciasF05/F11/F14 e benchmark oficial.

| ID / prioridade / esforço | Diagnóstico, objetivo e impacto | Dependências e módulos | Implementação, teste e aceite |
| --- | --- | --- | --- |
| B01 P1 / 2–3d / média | Jornada espalhada; reduzir abandono | Entrevistas curtas; web/app,settings,assistant | Definir cinco áreas, checklist de setup e ações por estado; protótipo anexo como estudo. Teste com3–5usuários: localizar conectar/testar/ativar/assumir sem instrução; registrar obstáculos |
| B02 P1 / 3–5d / média | Consistência e acessibilidade variam por componente | B01; UIprimitives,styles,shell | Tokens e componentes de botão,campo,tabela,alerta,vazio,loading,modal; manter marca. Teclado,foco,labels,contrasteAA,390px e movimento reduzido. Aceite: mesmos estados e ações em todas telas; links/convites/reset preservados |
| B03 P1 / 4–7d / média | Conversa e negócio separados; agilizar próxima ação | B02+C04; inbox,clientes,crm | Regiões lista/conversa/contexto, filtros úteis, responsável,pendência e oportunidade. Mobile uma região por vez. Testar seleção, histórico, takeover,envio e voltar. Aceite: ação comercial acessível sem perder conversa |
| B04 P1 / 4–6d / média | Configurador,catálogo,simulador já existem mas não formam percurso único | B02+A02;assistantconfigurator,draft,catalog,simulation | Explicar→revisar→testar→ativar; versão testada visível, salvar/retomar, publicação explícita. Aceite: rascunho não envia e versão alterada pede novo teste; nenhuma segunda IA de configuração |
| B05 P1 / 3–5d / média | Pouca clareza de resultado/canal/custo | B02+A02+C05; settings,results,events | Conexão com motivo/data; consumo/franquia; métricas com definições e vazio honesto. Testar semdados,erro,loading,revogado e orçamento esgotado. Aceite: nenhum KPI ou status fictício |

A implementação é gradual por fluxo, sem manter dois frontends completos. O mockup não autoriza todos os seus controles como funcionalidades novas; botões de agenda e análise, por exemplo, dependem da priorização P2 e de contrato de API. Ícones, marca e estrutura são próprios; referências de concorrentes são padrões de usabilidade.

## Plano C — segurança, correção, refatoração e otimização

Objetivo: reduzir risco antes de multiempresa, preservar fluxos existentes e medir custo/capacidade. EvidênciasF01–F18.

| ID / prioridade / esforço | Diagnóstico, objetivo e impacto | Dependências e módulos | Implementação, teste e aceite |
| --- | --- | --- | --- |
| C01 P1 / 2–3d / alta | Runtime publicado privilegiado desativa defesaRLS | Backup,C02; database/runtime-role,server,ops | Gate já implementado na branch; separar migrator/runtime, retirar ownership/CREATE/bypass/rolegrants; seguir runbook. Aceite: startup privilegiado falha, role real restrita, RLSativo, empresaA funciona/B404,worker e mídia/CRM autorizados |
| C02 P1 / 2–4d / alta | Dados derivados,mídia revogada e promessas comerciais escapavam | Nenhuma para patch; privacy,decision,migration0034 | Correções implementadas e regressões; publicar só junto da políticaRLS e credencial adequada. Aceite: suíte completa, exclusão e retenção removem derivados; SENDING adiado sem duplicar; preço aprovado não libera benefício extra |
| C03 P1 / 2–4d / alta | Release/backup periódico não comprovados | C01/C02; scriptsrelease,restore,hosting | Manifesto único front/API/migrations, backup agendado com alerta, restore isolado; cabeçalhos na origem pública. Aceite: restauração datada e RPO/RTO definidos; health/readiness daAPI reais; rollback ensaiado |
| C04 P1 / 3–5d / média | Histórico limitado e listas de clientes/conversas sem paginação adequada | C01; database,index,opportunities,app,CRM | Agrupamento eN+1 já corrigidos; adicionar cursores estáveis às listas que faltam e autorização em cada página, preservando a paginação já existente do boardCRM. Testes empates,novas mensagens,cross-tenant e seleção. Aceite: histórico anterior acessível sem payload ilimitado |
| C05 P1 / 5–8d / alta | Limites parciais não cobrem todo runtimeIA | C01,C03; worker,adapter,usage,settings | Ledger real por tentativa/tenant/modelo, reserva atômica, teto configurável, retriescontados,alerta e pausa segura. Testar concorrência,estorno de reserva,reinício e fallback. Aceite: consumo não ultrapassa teto acordado silenciosamente; PII fora da telemetria |
| C06 P1 de escala / 3–5d / média | Worker sequencial sem prova de volume | C03/C05; scheduler,leases,metrics | Medir primeiro em base isolada; depois concorrência limitada e justa se necessária, mantendo exclusão por conversa. Aceite: sem duplicatas,tenant ruidoso não bloqueia todos, p95 e custo dentro de metas negociadas |
| C07 P2 / 3–6d fracionados / média | Módulos grandes dificultam alteração | Próxima mudança funcional; app/index/UICRM | Extrair fronteira por domínio com contrato pequeno; sem novo framework ou repository genérico. Aceite: comportamento preservado e menos responsabilidade no arquivo tocado; sem refatoração transversal gratuita |

C01 não deve ser publicado com uma credencial privilegiada antiga: o startup passará a falhar por projeto. C02 contém permissões restritas que precisam existir antes do novo runtime. Rollback não significa reintroduzir BYPASSRLS: usar release compatível com RLS e credenciais mínimas ou parar de forma controlada.

## P2 — diferenciação após as três prioridades

| ID / esforço | Objetivo e diagnóstico | Dependência / módulos | Estratégia, testes e aceite |
| --- | --- | --- | --- |
| D01 / 2–4d | Templates do segmento, reduzir setup | B04;conteúdo/playbooks |3templates revisados com catálogo e limites; teste em empresas reais; dono confirma antes de publicar |
| D02 / 7–12d | Agenda transforma intenção em compromisso verificável | A05/B03/C05;providers,CRM | Um provedor,timezone,idempotência,cancelamento,conflito e permissão; só confirmar após retorno autorizado |
| D03 / 5–8d | Recuperar oportunidades sem spam/custo oculto | A05/C05;pendências/templates | Sugestão antes de envio; consentimento,janela/template,limite e cancelamento; prova de não enviar duplicado |
| D04 / 5–8d | Qualidade e recomendações com evidência | C05/B05;evals,results | Amostra revisável,motivo,feedback do dono; medir precisão/custo; não usar “taxa de resolução” sem definição |
| D05 / 7–12d | Conhecimento por documentos/site | B04/C05;ingestão,storage,knowledge | Limites de tamanho/origem,SSRF,versão,revisão e remoção; fontes rastreáveis e teste adversarial |
| D06 / 8–15d | Pagamento reconciliado | ContratoPSP+A05;payments,webhooks | Idempotência,assinatura,estorno,conciliação; não promover comprovante a pagamento liquidado |

Demais: relatórios de receita depois de definir atribuição; integrações individuais quando bloquearem cliente; não publicar marketplace vazio. P3: editor visual genérico, campanhas em massa, omnicanal, múltiplos agentes e plataforma de extensões. O inventário completo de benefício/demanda/custo está no anexo de mercado.

## Roadmap mestre

| Onda | Entrega | Paralelismo permitido | Gate de saída |
| --- | --- | --- | --- |
| 0 | Corrigir e revisar a base: C02 e preparaçãoC01/C03 | A01 e pesquisaB01 somente leitura podem ocorrer | Testes/evals/restore/E2E e revisão independente; PR revisável |
| 1 | C01/C03 em ambiente controlado; decidirA01 | B02 pode avançar sobrecontratos estáveis | RLSreal,backup/rollback,proveniência e métricas mínimas |
| 2 | A02/A03 e B03/B04; C04/C05 | UIusaestadoscontratados; um implementador por worktree | Conexão e versão do assistente verificáveis; teto de gasto |
| 3 | A04/A05+B05 e piloto3–5 empresas | C06 mede capacidadeisolada | Pontaapontareal,semdupla resposta,saídadocumentada,indicadoresdopiloto |
| 4 | D01 e apenas uma funçãoP2 orientada por demanda | C07 ocorre no módulo tocado | Resultado e margem demonstrados antes de ampliar |
| 5 |100→1000 empresas por ondas | Infra evolui só commedição | p95,fila,restauração,isolamento e custo sobvolume homologado |

A soma mecânica das faixas não é prazo de calendário: há trabalho paralelo e sobreposição de testes. PlanosA15–26d + esperaexterna; B16–26d; C20–35d mais publicação acompanhada, incluindo7tarefas e partejáimplementada. Não cobrar novamente a implementação já concluída. Antes de contratação, refinar escopo de cada fatia e diáriaD; custosMeta/BSP são adicionais.

## Decisões de produto que restam

1. Escolher diretaMeta se a aprovação própria estiver disponível ou entradaTP Lite habilitada; manter posse/saída do número como requisito.
2. Validar segmento inicial e qual resultado comercial determina sucesso.
3. Priorizar agenda, recuperação ou conhecimento por documentos como primeira extensãoP2, depois dos planosA/B/C.
4. Definir franquia, aviso e comportamento ao esgotar orçamento; evitar plano ilimitado.
5. Validar a organização proposta com donos e operadores antes de construir um editor de automação.

Nenhuma dessas decisões exige reabrir as correções de segurança já autorizadas. Recursos e visão de mercado são o próximo ponto de conversa com o usuário.
