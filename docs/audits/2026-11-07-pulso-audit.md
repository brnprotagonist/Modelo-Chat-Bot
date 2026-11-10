# Auditoria Pulso — diagnóstico, correções e limites

Data: 6–7 de novembro de 2026. Issue de execução: [#299](https://github.com/brnprotagonist/Modelo-Chat-Bot/issues/299). Base analisada:36389b0ea92add64d26a01c77b97e172d9c2db81, branch de trabalho fix/audit-hardening-20261106. As correções desta branch não significam publicação em produção.

## 1. Resumo executivo

A Pulso tem uma base aproveitável de produto: autenticação, empresas e permissões, atendimento WhatsApp, IA com contexto controlado, passagem para humano, catálogo autorizado, orçamentos, conferência humana de pagamentos e CRM. Não há motivo demonstrado para reescrever a aplicação ou adicionar uma infraestrutura de agentes.

A recomendação é piloto acompanhado, após fechar os gates operacionais descritos no runbook, antes de vender uma oferta multiempresa autônoma. Os maiores impeditivos são o papel de banco privilegiado no runtime publicado, conexão/coexistência ainda sem prova ponta a ponta, custo por empresa sem orçamento integral e periodicidade de backup não comprovada. Não foi demonstrado vazamento entre clientes; havia somente uma empresa de homologação na inspeção.

Foram corrigidos defeitos reproduzidos de retenção/exclusão, acesso a mídia já revogada, confirmação indevida de condição comercial, resposta500 em conflito de membro, navegação e indicação enganosa de conexão. Foram acrescentados gate de credencial restrita, políticas necessárias aos workers e cabeçalhos no candidato de publicação. A validação final fica registrada em evidence/validation.json.

O diagnóstico inicial sobre criação de duas memberships foi **refutado**: a migration0013 já impede duas memberships ativas por identidade. O problema efetivo era responder500 à violação da restrição existente; agora retorna409 sem remover o acesso original. Não existe evidência para manter a alegação de tomada de conta ou negação persistente de acesso.

## 2. Maturidade e método

| Dimensão | Evidência atual | Avaliação |
| --- | --- | --- |
| Domínio/produto | Fluxos comerciais e autorização humana explícitos | Base funcional de piloto |
| Código | TypeScript, módulos de domínio, migrations e testes de API/DB/UI | Adequado para evoluir, com módulos centrais grandes |
| Segurança | Verificações de tenant e RLS+FORCE no schema; runtime publicado com BYPASSRLS | Defesa em profundidade incompleta na operação |
| Qualidade | Suíte com PostgreSQL real e E2E existentes; novos casos adversariais | Boa base; não equivale a pentest ou prova de escala |
| Operação | Saúde/readiness internos200, restore anterior comprovado | Gates de credencial, publicação, rotina de backup e alertas pendentes |
| Experiência | Cinco áreas editoriais claras em versão recente; jornada ainda fragmentada | Evolução incremental, com reorganização estrutural |
| Mercado | Oito ofertas oficiais e dez sinais públicos pesquisados | Posicionamento ainda hipótese; sem entrevistas de compradores |

Método: seguir fluxos e chamadores; separar defeito confirmado, risco e hipótese; reproduzir casos antes da correção; testar com dados sintéticos e PostgreSQL18 descartável. A análise percorreu os módulos e as superfícies essenciais descritos abaixo. Não é certificação, não prova ausência de falhas e não representa inspeção manual de cada linha gerada, dependência transitiva ou sistema externo.

Skills utilizadas: ponytail e ponytail-audit para escopo mínimo, confiabilidade, custo e exclusão de abstrações especulativas; família mattpocock research, codebase-design e diagnosing-bugs para fontes primárias, interfaces de módulo e investigação antes de editar; code-review para separar revisão de padrões e aderência ao escopo. As instruções estavam em C:/Users/paz e fé/.agents/skills/ponytail e no cache mattpocock-skills/1.3.2. Também foram consultados pulso-workflow, gate-assistente e os guias de execução, teste e verificação aplicáveis. A skill unslop indicada pelo projeto não foi localizada pelo Gate; não se inventou seu conteúdo.

A condução, diagnóstico e implementação permaneceram com o responsável desta auditoria. GateE executou operações locais e do repositório. Dois auxiliares Codex Web fizeram revisões delimitadas; não assumiram comando, deploy ou implementação concorrente. GPT-6 Astra não foi utilizado.

A autorização posterior do usuário para concluir e ajustar o necessário supersede a etapa inicial somente leitura do briefing. Recursos de teste foram isolados; serviços e dados de clientes não foram alterados.

## 3. Arquitetura e integrações

```mermaid
flowchart LR
  Owner[Dono e equipe] --> Web[React / Vite]
  Web --> API[Fastify / autorização por tenant]
  API --> Auth[Neon Auth]
  API --> DB[(PostgreSQL / RLS / migrations)]
  Meta[Meta Cloud API] --> Hook[Webhook assinado / deduplicação]
  Hook --> DB
  DB --> Worker[Worker comercial / claims e gerações]
  Worker --> IA[Gateway de IA / runtime configurado]
  Worker --> Send[Adaptador WhatsApp]
  Send --> Meta
  Worker --> CRM[Eventos CRM / pendências]
  CRM --> DB
  API --> Media[Storage privado / mídia autorizada]
  Worker --> Media
  API --> Mail[Convites e notificações]
```

O banco é a fonte durável de jobs; claims, geração e lease limitam trabalho obsoleto. O scheduler de vendas processa um job por vez por processo. Não se comprovou necessidade atual de Redis, Kafka, microserviços ou novo orquestrador. Cada fronteira externa precisa de idempotência, timeout, limite e diagnóstico.

O navegador nunca deve receber credenciais Meta, chave de provedor, identidade de migração ou credencial de storage. O runtime usa uma conexão de aplicação; a migração exige credencial separada. Os GUCs de worker/tenant são definidos pelo backend confiável em transações. RLS protege erros de escopo da aplicação; não torna seguro conceder acesso SQL arbitrário ao usuário final.

## 4. Auditoria do código

| Módulo | Resultado e intervenção | Evidência principal |
| --- | --- | --- |
| API/auth/tenant | Sessão resolvida no servidor; autorização por empresa e operação | apps/api/src/app.ts; packages/database/src/index.ts |
| Equipe/convites | Restrição de identidade ativa já existia; conflito passa a409; leitura da equipe em lote | packages/database/src/settings.ts; tests/team-settings.test.ts |
| Webhook/ingestão | Assinatura, parse e dedupe preservados; lookup passa a resolver número antes do tenant | app.ts; database/src/index.ts; runtime-database-role.test.ts |
| Worker comercial | Claims e gerações preservados; scheduler e gravação outbound agora funcionam com RLS efetivo | database/src/sales.ts; migration0034; teste runtime |
| Decisão de IA | Rejeição de valores/promessas comerciais ampliada; preço aprovado não libera benefício adicional | sales/decision.ts; commercial-claims.test.ts |
| CRM | Lock por tenant coordena exclusão e eventos; sem fila nova ou segundo agente | database/src/crm.ts; privacy.ts |
| Privacidade | Limpa decisões de IA e CRM, invalida claims; defere envio incerto | privacy-retention.test.ts; migration0034 |
| Mídia | Revogação lógica impede download antes da remoção física | database/src/index.ts; privacy-retention.test.ts |
| Clientes/oportunidades | Agrupamento linear evita filtrar todas oportunidades para cada cliente | database/src/opportunities.ts |
| Painel | URL persistente e voltar/avançar; status operacional honesto; polling CRM reduzido | web/src/app.tsx,crm.tsx,settings.tsx,platform.tsx |
| Deploy/dependências | Versões corrigidas verificadas no registry; cabeçalhos candidatos; gate de papel DB | workspace/lockfile; runtime-role.ts; vite.config.ts |

Módulos que merecem refatoração futura: app.ts centraliza muitas rotas; database/src/index.ts agrega contratos e operações; settings.ts e componentes CRM/assistente concentram estados. Extrair por domínio apenas durante a próxima alteração daquele fluxo, preservando contratos e testes. Não há ganho comprovado em uma limpeza geral agora.

Listas de clientes/conversas ainda precisam de limites/paginação e o histórico precisa de cursor anterior; o board CRM já tem paginação própria e não deve ser reimplementado. Essas limitações não são resolvidas pelo agrupamento linear. Não foram introduzidos índices por intuição: coletar plano e cardinalidade em dados representativos antes.

## 5. Segurança: achados rastreáveis

| ID / severidade | Diagnóstico e impacto | Estado |
| --- | --- | --- |
| F01 P1 | Frases como “recebemos seu Pix”, “entrega será...” e preço aprovado com frete grátis escapavam da validação | Casos reproduzidos e corrigidos; proteção semântica continua limitada |
| F02 P2 | Adição de membro já ativo em outra empresa gerava500 |409 com acesso original preservado; hipótese anterior de memberships duplicadas refutada |
| F03 P1 | Exclusão/12 meses deixavam decisões derivadas de IA/CRM com dados do contato | Limpeza, invalidação e coordenação CRM corrigidas; SENDING preservado para não duplicar envio |
| F04 P1 | Mídia STORED revogada ainda podia ser obtida antes da exclusão física | Consulta agora exige ausência de revogação/expiração |
| F05 P2 | Cadastro do número aparecia como conexão ativa | Texto e sinal visual corrigidos; diagnóstico operacional é função futura |
| F06 P1 | Runtime WhatsApp sem ledger/orçamento de IA completo por empresa | Backlog necessário antes de escala; configurador/simulador já possuem limites próprios |
| F07 P1/P3 | Dependências com advisories corrigíveis | Atualizadas; resta um advisory baixo em deepmerge sem versão corrigida publicada na consulta ao registry |
| F08 P2 | Cabeçalhos de defesa insuficientes no candidato | API e preview configurados e testados; origem publicada requer validação após deploy |
| F09 P2 | Polling CRM frequente | Reusa15min+foco; economia de banco ainda não medida |
| F10 P2 | Agrupamento O(clientes×oportunidades) e N+1 de equipe | Corrigidos; paginação continua necessária |
| F11 P2 | Apenas100mensagens recentes sem paginação anterior | Limitação de produto registrada |
| F12 P1 | Coexistência parcial em trabalho separado, não homologada | Integração e prova real ainda necessárias |
| F13 P1 | Frontend e backend publicados têm SHAs/linhas diferentes | Consolidar manifesto/release antes de rollout coordenado |
| F14 P2 | Navegação não sobrevivia a recarga/voltar | Hash e histórico corrigidos com E2E |
| F15 P2 | Vite preview usado como servidor na operação inspecionada | Planejar hosting estático apropriado; sem reescrever servidor nesta auditoria |
| F16 P1 de escala | Worker sequencial sem benchmark de capacidade | Medir antes de concorrência limitada e justa |
| F17 P1 | Runtime real tem BYPASSRLS, CREATEDB, CREATEROLE e propriedade das39 tabelas | Gate implementado e testado; troca da credencial de produção pendente |
| F18 P1 | Restore anterior existe, periodicidade de backup não comprovada | Exigir backup agendado, alerta e RPO/RTO; não afirmar inexistência global |

A ordem P0 exige exploração ou perda crítica comprovada; não se inventou um incidenteP0. F17 é gate de entrada para multiempresa porque neutraliza parte da defesa em profundidade. A existência de filtros de aplicação e de apenas uma empresa inspecionada não elimina o risco.

Atenção à IA: regex não prova compreensão de toda formulação possível. O ajuste fecha escapes demonstrados; manter teste adversarial contínuo, fallback/handoff e contrato estruturado. Preço autorizado exige item, centavos, unidade e duração aplicável; garantia, estoque e entrega não têm autorização estruturada atual. Comprovante recebido nunca equivale a liquidação bancária.

No runtime publicado,38tabelas de domínio tinham RLS e FORCE, mas row_security_active retornava false para contatos, mensagens e memberships sob a identidade real. PostgreSQL documenta que BYPASSRLS prevalece sobre FORCE. [Fonte oficial](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

O gate candidato rejeita superuser, bypass, criação de DB/role, papel privilegiado assumível, propriedade de objetos de dados, CREATE no schema e tabelas de domínio sem RLS/FORCE. Ele não corrige automaticamente a credencial de produção. Testes incluem leitura da empresa,404 cruzado, contexto vazio, ingestão+resposta sintética e exclusão sob RLS efetivo.

## 6. Performance e operação

Otimizações aplicadas: agrupamento C+O em clientes/oportunidades; consulta agregada para membros/permissões; CRM reaproveita auto-refresh de15min e atualização por foco; sem payloads adicionais à IA. Não há medição suficiente para quantificar economia ou redução de latência.

Na máquina observada:12GB RAM, API próxima de470MB em repouso, CPU baixa e cerca de30GB usados em193GB de disco. Isso mede repouso, não carga ou disponibilidade. Não houve teste invasivo em produção.

Frontend candidato gera aproximadamente253KB de JavaScript inicial sem compressão. Não representa todo tráfego, cache ou Core Web Vitals. Falta Lighthouse/medição real e auditoria WCAG completa. Vite declara que preview não é servidor de produção: [documentação](https://vite.dev/guide/static-deploy).

A avaliação de escalabilidade e consumo está em [mercado e custos](2026-11-07-pulso-market.md). Objetivos futuros: tamanho/idade da fila, p50/p95, tempo do provedor, tokens reais, retries, tenant ruidoso, falhas de envio, tempo de takeover e custo por empresa. Alertar por sintomas, sem logar conteúdo pessoal ou tokens.

## 7. Funcionalidades

O inventário de21 capacidades e oportunidades, benefício, esforço, concorrência e sequência está em [mercado](2026-11-07-pulso-market.md#inventário-de-oportunidades).

Já há configurador, simulador, catálogo, funil e orçamentos. A disponibilidade depende das feature flags e do tenant; existência de código não significa disponibilidade geral na release publicada. Não se deve recriá-los com outro nome. Melhorar acesso, fluxo e prova do resultado. Agenda, campanhas, marketplace e pagamentos reconciliados completos não foram comprovados como prontos. Preservar a conferência humana de pagamento.

## 8. Diagnóstico do painel

A versão editorial recente melhorou a clareza e tem cinco áreas principais. Não usar uma avaliação antiga para afirmar que todo o painel atual continua idêntico ao anterior. Ainda há fragmentação da jornada: cadastro, empresa, canal, assistente, teste e ativação não aparecem como um percurso verificável único.

A amostra mobile390px não apresentou overflow global nas telas examinadas. Não comprova acessibilidade completa, todos os estados, dispositivos ou tecnologias assistivas. Navegação e status de canal tinham problemas concretos, já corrigidos no candidato.

Organização recomendada: Atendimento como trabalho diário; Clientes com histórico/oportunidades; Assistente com versão, catálogo, conhecimento e simulador; Resultados com métricas definidas; Configurações com empresa, equipe, WhatsApp, consumo e privacidade. Administração da plataforma deve continuar separada da rotina do cliente.

Estado de conexão precisa distinguir não configurado, autorização em andamento, verificação pendente, operacional confirmado com data, degradado e revogado. Estado do assistente distingue rascunho, teste e publicado. Uma falha não pode virar falso sucesso ou desaparecer sem ação possível.

## 9. Benchmark visual e funcional

Oito produtos comparados, seis guias de experiência, preços e limitações em [mercado](2026-11-07-pulso-market.md). BotConversa: sequência simples e regiões do inbox. Kommo: negócio e tarefa junto à conversa. Blip: configuração por etapas. respond.io: publicação explícita. Chatwoot: contexto lateral e teste de conhecimento. Manychat: onboarding de canais. Reutilizar esses princípios sem copiar código, marcas ou telas.

## 10. Proposta de redesign

[Mockup navegável](2026-11-07-pulso-concept.html): estudo com dados fictícios; não é frontend publicado e seus indicadores não são métricas reais.

Conceito: superfície clara, marca Pulso existente, tipografia legível, espaçamento consistente, bordas discretas e uma cor de ação. Escala de espaçamento4/8/12/16/24/32; tamanhos de texto14/16/20/28; controles com foco visível e área de toque44px; contrasteWCAGAA validado por componente na implementação.

Desktop: lateral estável; lista de atendimentos; conversa; contexto do cliente recolhível. Mobile: uma região por vez, retorno preservando seleção; detalhes em painel; sem comprimir quatro colunas. Skeleton, vazio com próxima ação, erro com tentar novamente e confirmação de ação sensível devem ter componentes compartilhados.

Percurso: Cadastro→Empresa→Conectar WhatsApp→Explicar negócio→Revisar conhecimento/catálogo→Testar→Ativar→Acompanhar. Retomada salva e bloqueios explicados. “Ativar” só aparece quando a versão testada e o canal estão aptos; não encobrir limitação externa com porcentagem fictícia.

Implementação gradual: contratos e tokens existentes; shell/URL; regiões do inbox; conexão; assistente; CRM/resultados. Preservar autenticação, convites, reset e URLs legadas. Movimentos curtos apenas para feedback e respeito a prefers-reduced-motion. Reconstrução integral do frontend não tem justificativa econômica demonstrada.

## 11. WhatsApp e coexistência

Hoje há integração direta Meta, verificação de assinatura, dedupe, jobs, atendimento, status de entrega e mapeamento do número. O trabalho de coexistência está parcial em outra linha e não integrado à release publicada. Quatro configurações de onboarding Meta estavam ausentes; não se comprovou aprovação própria, elegibilidade do número ou sincronização completa.

O GET Graph de inspeção devolveu400/código100/sub33: pode indicar permissão, token ou objeto. Não confirma operação nem prova sozinho que o número está desconectado. O painel passa a representar cadastro em vez de declarar conexão.

Escolha preferencial de independência: Cloud API direta com app da Pulso aprovado, Embedded Signup e coexistência oficial onde elegível. Alternativa de entrada: [YCloud TP Lite](https://docs.ycloud.com/en/partner-center/technical-development-partners/partner-direct-link-tp-lite), mediante habilitação da conta e contratação aplicável. TP Lite elimina a exigência de tornar-se parceiro Meta para esse fluxo hospedado; não elimina dependência do provedor na operação.

Não é garantido usar BSP só no signup e operar diretamente Graph depois. Isso exige app próprio aprovado, grants e token apropriados, controle dos ativos do cliente, assinatura dos webhooks, condições contratuais e portabilidade. Contratar um adaptador YCloud implica manter webhook/assinatura/API do provedor e isolar sua carteira/credenciais.

Histórico antigo não deve ser prometido. Suporte a echo/history é distinto de recuperar todo histórico; a implementação parcial observada não prova persistência integral. Páginas Meta tiveram limites429 durante a pesquisa. Antes de implementar, verificar requisitos e ratecard oficiais da conta; há divergência entre páginas sobre tarifas atuais, portanto não assumir atendimento sempre sem custo.

Ver [PlanoA](2026-11-07-pulso-roadmap.md) para arquitetura, requisitos e prova ponta a ponta. Webhook200, número cadastrado, screenshot ou teste mock isolado não satisfazem coexistência concluída.

## 12–15. Mercado, matriz, funções e economia

Entregues no documento [mercado, funções e custos](2026-11-07-pulso-market.md). Dez sinais qualitativos incluem limitações de revalidação e não são estudo representativo. Cenários10/100/1000 empresas têm premissas, exclusões e fórmula; não são garantia de margem, preço ou escala.

## 16–17. Roadmap e três planos

[Roadmap mestre e planosA/B/C](2026-11-07-pulso-roadmap.md) contém IDs, prioridades, diagnóstico, evidência, objetivo, dependências, módulos, estratégia, testes, aceite e esforço. Correções desta branch atendem parte do PlanoC; conexão e redesign completos continuam como decisões de evolução do produto.

[Runbook operacional](2026-11-07-pulso-rollout.md) documenta credenciais, ordem de migração, backup, verificação e rollback. O código foi preparado sem alterar a publicação ou executar migração em dados de produção.

## Conclusões objetivas

- Clientes pagantes: piloto acompanhado após os gates operacionais; ainda não há evidência para oferta multiempresa irrestrita e self-service.
- Código seguro/confiável: há boas barreiras e testes, com defeitos concretos corrigidos; nenhuma auditoria comprova segurança absoluta.
- Maiores riscos: runtime privilegiado, custo de IA sem orçamento por empresa, publicação inconsistente e conexão/backup sem prova operacional suficiente.
- Bugs principais: dados derivados remanescentes, mídia revogada acessível, promessas sem autorização,500 em conflito, navegação volátil e estado de conexão enganoso.
- Refatorar: centralização de rotas, DBindex e estados de UI à medida que fluxos mudarem; sem reescrita total.
- Otimizar: consultas/polling já ajustados; medir tokens, paginação, fila e storage antes de adicionar infraestrutura.
- Arquitetura: adequada ao piloto e crescimento medido;1000 empresas não homologadas.
- Testes faltantes: coexistência real elegível, recuperação de envio incerto com provedor, acessibilidade completa, carga/fairness, backup periódico e probes pós-deploy.
- Melhor coexistência: direta para independência, se aprovação Meta existir; TP Lite como alternativa condicionada, com custo/portabilidade explícitos.
- Painel: falta jornada coerente entre módulos e estados verificáveis; shell editorial atual é reaproveitável.
- Diferencial: transformar configuração e conversa em ação comercial segura, com controle do dono e gasto transparente.
- Sequência: fechar gate técnico→integrar conexão e jornada em paralelo→piloto mensurável→expansão por demanda.
- Cinco intervenções imediatas: credencial restrita+rollout; privacidade/promessas; conexão verificável; jornada explicar/testar/ativar; orçamento de IA e próxima ação no inbox.

## Índice de cobertura e limitações

Os17 relatórios exigidos estão mapeados pelos títulos deste documento e os quatro anexos. “Auditoria concluída” descreve diagnóstico, correções autorizadas e registro dos limites; não significa coexistência homologada, redesign publicado, capacidade para1000clientes ou pentest concluído. Documentos de execução mantêm pendências materiais explícitas. Nenhuma limitação foi convertida em aprovação por ausência de acesso.
