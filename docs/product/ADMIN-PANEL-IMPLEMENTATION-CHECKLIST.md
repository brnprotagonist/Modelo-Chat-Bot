# Checklist de implementação do Painel ADM

Data: 26/08/2026
Status: **HARDENING CONTROLADO CONCLUÍDO; comparação visual e smoke real ainda pendentes**
Referência funcional/visual: `docs/product/ADMIN-PANEL.md`
Infraestrutura: registro do wiki PM-20261110-b2f6186d (Backend e webhook passam à OCI gratuita com Cloudflare Tunnel)

> O Product Definition Gate foi aprovado em 28/08/2026 e a spec oficial está em `docs/specs/2026-08-28-pulso-mvp-pilot.md`. Este checklist continua como mapa de cobertura; a execução real deve seguir os tickets verticais publicados a partir da spec.
>
> Registro histórico até 10/11/2026. Os itens concluídos descrevem o desenho daquele período. As menções a Oportunidade, `WON`, `LOST` e takeover nesses itens são históricas. O vocabulário vigente está em `CONTEXT.md`.

## 0. Gate antes do código

- [x] validação formal de Daniel Prado sobre o Playbook v0.4 recebida em 28/08/2026;
- [x] regra de publicação do Playbook fechada; `LOST` e a cadência de notificações também estão decididos;
- [x] Product Definition Gate aprovado em 28/08/2026, registro do wiki PM-20261110-b0a30437 (Product Definition Gate aprovado com Playbook v0.4 liberou a implementação);
- [x] spec oficial gerada em `docs/specs/2026-08-28-pulso-mvp-pilot.md` usando Railway + Neon + Cloudflare;
- [x] gerar tickets verticais/tracer bullets a partir da spec;
- [x] seams de teste definidos na spec: HTTP Fastify + adapters externos + Playwright + smoke real;
- [x] plano antigo substituído pela spec oficial pós-gate;
- [x] plano histórico da fundação multi-tenant permanece somente como referência no Git; não será retomado literalmente.

## 1. Frontend

### 1.1 Base do painel

- [x] escolher na spec o runtime/framework web mínimo compatível com Cloudflare Pages e o monorepo TypeScript;
- [x] criar uma única aplicação web para todos os tenants;
- [x] implementar shell responsivo compartilhado entre todas as telas;
- [x] implementar sidebar desktop exatamente na ordem aprovada:
  - [x] Hoje;
  - [x] Conversas;
  - [x] Oportunidades;
  - [x] Clientes;
  - [x] Métricas;
  - [x] Configurações;
- [x] implementar navegação mobile equivalente, sem remover funções;
- [x] implementar cabeçalho com busca, notificações, avatar, nome, papel e menu da conta;
- [x] implementar card de status do WhatsApp no rodapé/menu;
- [x] garantir que nenhum componente dependa de tenant escolhido livremente pelo navegador.

### 1.2 Tela `Hoje`

- [x] quatro cards superiores, na ordem e posição aprovadas:
  - [x] Orçamentos aguardando valor;
  - [x] Pagamentos para confirmar;
  - [x] Atendimento humano;
  - [x] Leads quentes sem próximo passo;
- [x] linha de números rápidos:
  - [x] Conversas;
  - [x] Oportunidades;
  - [x] Orçamentos;
  - [x] Vendas;
- [x] lista de conversas com filtros `Todos`, `Quentes`, `Aguardando ADM`, `Humano`, `IA`;
- [x] busca de conversas;
- [ ] chat central com mensagens, mídia, campo de resposta e ações contextuais;
- [x] painel lateral do contato com interesse, resumo da IA, motivo, próxima ação, oportunidade e estado;
- [x] ações `Assumir conversa` e `Devolver para IA`, sempre condicionadas ao backend;
- [x] card de orçamento com as ações aprovadas;
- [x] card de verificação de pagamento com as ações aprovadas;
- [x] resumo do funil com `Em conversa`, `Orçamento`, `Aguardando decisão`, `WON`;
- [x] cada card de pendência deve abrir o contexto já filtrado, sem dashboard decorativo separado.

### 1.3 Tela `Conversas`

- [x] reutilizar os mesmos componentes da tela `Hoje`;
- [x] lista e filtros em área ampliada;
- [x] histórico completo suportado pelo MVP;
- [x] preview de imagens, áudio/documento conforme capacidades do Multimodal Sales Core;
- [x] resumo comercial vivo;
- [x] temperatura + motivo;
- [x] Next Best Action;
- [x] estado `AI_ACTIVE` / `HUMAN_ACTIVE`;
- [x] resposta humana somente quando a ação for autorizada;
- [ ] auditoria relevante visível sem criar um painel de logs genérico.

### 1.4 Tela `Oportunidades`

- [x] board visual coerente com o funil aprovado;
- [x] cards mostram contato, interesse, temperatura, valor quando houver, última atividade e pendência;
- [x] abrir conversa/contato a partir do card;
- [x] suportar estados necessários ao domínio sem transformar a tela em CRM genérico;
- [x] não incluir reativação/campanhas no MVP;
- [x] incluir ação `LOST` apenas depois da decisão específica registrada no item 10.2.

### 1.5 Tela `Clientes`

- [x] listar contatos cuja relação com o tenant é `CUSTOMER`/Cliente;
- [x] busca e filtro simples;
- [x] abrir histórico comercial;
- [x] permitir iniciar/abrir nova oportunidade sem reutilizar automaticamente preço ou escopo antigo;
- [x] não criar cadastro CRM com campos arbitrários no MVP.

### 1.6 Tela `Métricas`

- [x] seletor de período, padrão `Este mês`;
- [x] mesmos indicadores no desktop e mobile;
- [x] quatro cards principais:
  - [x] Clientes atendidos no mês;
  - [x] Fecharam com a gente;
  - [x] Valor confirmado;
  - [x] Orçamentos aguardando aprovação;
- [x] métricas secundárias:
  - [x] taxa orçamento → venda;
  - [x] tempo até Quote Ready;
  - [x] pagamentos pendentes;
  - [x] handoffs humanos;
  - [x] principais motivos de perda;
  - [x] leads quentes sem próximo passo quando houver dados;
- [x] não exibir tendência falsa enquanto não existir histórico suficiente;
- [x] desktop usa grade larga;
- [x] mobile reorganiza os mesmos dados, sem esconder métricas.

### 1.7 Tela `Configurações`

- [x] seção Geral;
- [x] preferência de tema;
- [x] integração WhatsApp;
- [x] equipe, convites por e-mail e permissões;
- [x] Playbook publicado e versão;
- [x] fontes de conhecimento aprovadas;
- [ ] templates de WhatsApp;
- [ ] política de retenção;
- [ ] integrações ativas quando existirem;
- [x] não expor editor de prompt ou workflow builder no MVP.

## 2. Backend/API do painel

### 2.1 Princípios

- [ ] um backend Railway compartilhado entre tenants;
- [ ] resolver o tenant permitido a partir da identidade autenticada/membership;
- [ ] nunca aceitar `tenant_id` do navegador como prova de autorização;
- [ ] validar permissão no momento de toda ação sensível;
- [ ] respostas de API devem conter somente dados do tenant autorizado;
- [ ] todas as ações críticas devem ser idempotentes quando puderem receber retry.

### 2.2 Leituras necessárias

- [ ] resumo da tela `Hoje` em uma leitura/coleta simples;
- [ ] lista paginada de conversas + filtros;
- [ ] conversa e mensagens;
- [ ] contexto comercial do contato e a Etapa;
- [ ] orçamento atual e histórico necessário;
- [ ] verificações de pagamento pendentes;
- [ ] contatos por Etapa;
- [ ] clientes;
- [ ] métricas por período;
- [ ] equipe/memberships/permissões;
- [ ] status da integração WhatsApp;
- [ ] versão publicada do Playbook e fontes autorizadas.

### 2.3 Ações necessárias

- [ ] aprovar/rejeitar orçamento;
- [ ] informar valor e condições aprovadas;
- [ ] enviar orçamento pelo card;
- [ ] confirmar pagamento;
- [ ] marcar pagamento não identificado com motivo;
- [x] convidar/revogar integrante por e-mail conforme onboarding aprovado;
- [ ] conceder/revogar permissões;
- [ ] registrar nova compra para cliente existente;
- [ ] demais ações somente quando estiverem explicitamente aprovadas na spec.

## 3. Banco de dados Neon

### 3.1 Identidade e tenant

- [ ] identidade de autenticação separada das regras de domínio;
- [ ] tenants/empresas;
- [ ] memberships entre usuário e tenant;
- [ ] proprietário imutável pela permissão comum `GERENCIAR_EQUIPE`;
- [ ] permissões vigentes por membership;
- [ ] índices/constraints que impeçam associação inválida entre tenants.

### 3.2 Comercial

- [ ] contatos;
- [ ] relação do contato com o tenant;
- [ ] conversas;
- [ ] mensagens;
- [ ] referências de mídia, sem armazenar bruto no PostgreSQL quando o object storage privado estiver configurado;
- [ ] Etapa e etiquetas do contato;
- [ ] temperatura/motivo/Next Best Action atual;
- [ ] memória comercial estruturada;
- [ ] solicitações de orçamento;
- [ ] versões/histórico de aprovação de orçamento;
- [ ] solicitações de verificação de pagamento;
- [ ] estado de controle da conversa;
- [ ] auditoria crítica.

### 3.3 Métricas

- [ ] não criar um data warehouse ou subsistema paralelo de analytics;
- [ ] registrar eventos/estados de negócio suficientes para reconstruir as métricas oficiais;
- [ ] calcular agregações do MVP com consultas SQL simples sobre eventos/estados existentes;
- [ ] garantir que `Valor confirmado` some somente pagamentos `CONFIRMED`;
- [ ] garantir que `Comprou` venha só do botão **Confirmar pagamento**, não de mero comprovante;
- [ ] registrar timestamps necessários para `MEDIAN_TIME_TO_QUOTE_READY`;
- [ ] registrar origem/tipo dos handoffs para diferenciar esperado de inesperado;
- [ ] registrar o motivo informado em `Pagamento não identificado`.

### 3.4 Retenção

- [ ] mídia bruta expira 30 dias após o contato chegar a `Comprou` ou `Sem interesse`;
- [ ] mensagens/transcrições expiram em 90 dias;
- [ ] memória comercial estruturada expira em 12 meses desde última atividade;
- [ ] logs técnicos comuns expiram em 30 dias;
- [ ] auditoria crítica mantém 12 meses, salvo obrigação superior;
- [ ] exclusão/correção respeita tenant isolation.

## 4. Autenticação e sessão

- [x] Neon Managed Better Auth;
- [x] login por e-mail + senha;
- [ ] recuperação de senha;
- [ ] verificação/fluxo mínimo exigido pelo provedor na spec;
- [x] mapear identidade autenticada para membership do Pulso;
- [x] OWNER inicial por convite; Robinson permanece sem criação pública de conta;
- [ ] logout;
- [ ] sessão expirada deve voltar ao login sem expor dados antigos;
- [ ] não versionar segredo, token ou connection string.

## 5. Permissões e segurança

### 5.1 Permissões obrigatórias

- [x] `ASSUMIR_CHAT`;
- [x] `APROVAR_PAGAMENTOS`;
- [x] `VISUALIZAR_ORCAMENTOS`;
- [x] `APROVAR_REJEITAR_ORCAMENTOS`;
- [x] `GERENCIAR_EQUIPE`.

### 5.2 Regras

- [x] usuário sem permissão não executa ação mesmo manipulando requisição manualmente;
- [x] esconder/desabilitar botão é UX, não segurança;
- [x] revogação tem efeito imediato no backend;
- [x] `GERENCIAR_EQUIPE` não permite substituir/remover o proprietário;
- [x] orçamento e pagamento usam permissões separadas;
- [x] tenant isolation testado nas rotas e policies do painel, incluindo `PLATFORM_SUPPORT`;
- [x] auditar tenant, usuário, ação e horário em ação crítica e suporte de plataforma;
- [x] validar inputs na fronteira da API.

## 6. Integração WhatsApp no painel

- [ ] status conectado/desconectado visível no painel;
- [ ] mostrar somente o número comercial do tenant;
- [ ] webhook oficial Meta Cloud API;
- [ ] validar autenticidade do webhook;
- [ ] deduplicar mensagens/eventos por ID externo;
- [ ] persistir mensagem antes de atualizar a UI;
- [ ] refletir mensagens novas no painel sem exigir reload manual quando a arquitetura da spec permitir;
- [ ] envio humano usa o mesmo canal oficial;
- [ ] respeitar janela/template da Meta;
- [ ] mídia recebida mantém referência segura e política de retenção;
- [ ] pendência de Handoff aberta bloqueia o envio da IA antes do envio efetivo;
- [ ] após `PAYMENT_CONFIRMED`, o painel reflete o contato em `Comprou`, a relação de Cliente e a pendência resolvida.

## 7. Orçamentos e pagamentos

### 7.1 Orçamento

- [ ] criar solicitação somente com contexto mínimo do Playbook;
- [ ] status rastreável;
- [ ] ADM autorizado informa valor/condições;
- [ ] registrar quem aprovou e quando;
- [ ] validade de 7 dias da Robinson & Robinson;
- [ ] mudança relevante de escopo invalida/reabre aprovação conforme Playbook;
- [ ] desconto nunca automático no piloto;
- [ ] parcelamento/juros nunca calculados pela IA;
- [ ] ação padrão do painel: `Enviar orçamento`.

### 7.2 Pagamento

- [ ] comprovante gera `PENDING_VERIFICATION`;
- [ ] comprovante isolado nunca vira pago;
- [ ] `Confirmar pagamento` exige `APROVAR_PAGAMENTOS`;
- [ ] suportar `AMOUNT_MISMATCH`;
- [ ] suportar `NOT_FOUND`;
- [ ] guardar verificador e horário;
- [ ] `PAYMENT_CONFIRMED` atualiza os indicadores financeiros;
- [ ] `PAYMENT_CONFIRMED` conclui a venda conforme Close Policy do piloto;
- [ ] depois de `Comprou`, a IA continua disponível para uma nova necessidade do contato.

## 8. Métricas

### 8.1 Definições do painel

- [ ] Clientes atendidos = regra única e documentada na spec, sem dupla contagem no mesmo período;
- [ ] Fecharam com a gente = contatos em `Comprou` no período;
- [ ] Valor confirmado = soma do valor realmente confirmado no período, não valor de orçamento;
- [ ] Orçamentos aguardando aprovação = solicitações atualmente pendentes;
- [ ] `QUOTE_TO_SALE_RATE` usa orçamentos apresentados como denominador;
- [ ] `MEDIAN_TIME_TO_QUOTE_READY` continua sendo a métrica oficial de tempo, mesmo que a UI use rótulo mais simples;
- [ ] pagamentos pendentes não entram em receita confirmada;
- [ ] `Sem interesse` vem da Etapa real do contato;
- [ ] dados sempre filtrados por tenant e período.

### 8.2 Baseline Robinson & Robinson

- [ ] sem backfill;
- [ ] sem estimativa de histórico;
- [ ] primeiro período do piloto cria baseline;
- [ ] minigráficos só aparecem quando houver pontos reais suficientes;
- [ ] primeiras 50–100 conversas/saídas relevantes recebem revisão manual intensiva.

## 9. Tema claro, escuro e responsividade

### 9.1 Tema

- [x] `Claro`;
- [x] `Escuro`;
- [x] `Automático do sistema` usando preferência nativa do dispositivo;
- [x] mesma estrutura e funções em todos os temas;
- [ ] contraste acessível;
- [ ] verde permanece ação principal/sucesso;
- [ ] azul informativo;
- [ ] amarelo/laranja atenção;
- [ ] vermelho urgência/erro;
- [ ] tema escuro usa grafite/azul-marinho, não preto puro como superfície predominante;
- [x] preferência de tema pode começar local ao dispositivo no MVP; persistência entre dispositivos só entra se a spec exigir.

### 9.2 Desktop

- [ ] comparar visualmente a tela `Hoje` com o mockup aprovado;
- [x] sidebar fixa;
- [x] três colunas do workspace preservadas;
- [x] linha inferior preservada;
- [x] Métricas usa grade ampla equivalente ao mobile;
- [ ] tema escuro mantém exatamente a composição.

### 9.3 Mobile

- [x] touch targets adequados;
- [x] navegação inferior + `Mais`/menu conforme referência aprovada;
- [x] conversa em tela própria;
- [x] contexto comercial em tela própria;
- [x] orçamento/pagamento em cards verticais;
- [x] funil compacto;
- [x] métricas com o mesmo conteúdo do desktop;
- [ ] nenhuma ação aprovada desaparece no mobile.

## 10. Decisões pendentes do painel

Estes pontos precisam ser aprovados antes de virar comportamento de produção. Não inventar durante implementação.

### 10.1 Reativação manual — FECHADA FORA DO MVP

- [x] não existe follow-up automático;
- [x] não existe campanha manual dentro do painel;
- [x] não existe audiência, prévia ou disparo outbound no MVP;
- [x] se o cliente voltar por conta própria, o bot usa a memória permitida;
- [x] módulo de reativação fica para uma fase futura, depois da estrutura principal.

### 10.2 Marcar `LOST` — decisão histórica

> Decisão histórica de 2026, substituída pela regra de *Sem interesse* em `docs/product/ADMIN-PANEL.md`.

**A IA nunca marca `LOST` sozinha.** Ela pode sugerir a perda e o motivo, mas a decisão final fica com o proprietário ou usuário autorizado para a decisão comercial.

Ação no painel: `Marcar como perdida` dentro da oportunidade e também no contexto lateral da conversa. Ao tocar, abrir modal curto com um motivo obrigatório.

Motivos mínimos, alinhados às métricas já definidas:

- `Preço`;
- `Timing / adiou`;
- `Escolheu concorrente`;
- `Confiança`;
- `Sem orçamento / condição financeira`;
- `Sem fit`;
- `Sem resposta`;
- `Outro`, exigindo uma nota curta.

Marcar `LOST` quando houver evidência real de que aquela oportunidade não vai avançar, por exemplo cliente recusa, escolhe concorrente, informa que não consegue seguir, serviço não tem fit, ou o responsável decide encerrar por ausência de resposta.

Não marcar `LOST` só porque o cliente disse `vou pensar`, ficou algumas horas/dias sem responder, pediu desconto, teve pagamento não localizado, ou porque um orçamento venceu. Esses casos podem continuar pendentes/históricos até decisão humana.

Se o cliente voltar depois, o histórico permanece. O sistema pode criar uma nova oportunidade ou reabrir a anterior conforme o contexto, sem restaurar automaticamente preço/orçamento antigo.

### 10.3 Sino de notificações — DECIDIDO

- [x] toda pendência que exige humano para o cliente avançar gera alerta imediato;
- [x] toda verificação/decisão de pagamento gera alerta imediato;
- [x] orçamento/condição comercial notifica proprietário + quem pode aprovar orçamento;
- [x] pagamento notifica proprietário + quem tem `APROVAR_PAGAMENTOS`;
- [x] pedido de humano, reclamação, garantia/conflito e bloqueio técnico notificam proprietário + equipe apta a assumir;
- [x] falha crítica de envio/IA também gera alerta;
- [x] notificação continua pendente até a ação ser resolvida;
- [x] leitura do alerta não encerra a pendência;
- [x] deduplicar o mesmo evento para não gerar spam falso;
- [x] cadência aprovada: alerta imediato, novo alerta em 3 minutos, novo alerta em 10 minutos e, enquanto a pendência continuar aberta, novo alerta a cada 30 minutos;
- [x] a repetição para quando alguém assumir ou resolver a pendência;
- [x] o mesmo evento não cria várias pendências duplicadas.

A regra é ser agressivo com **bloqueio acionável**, não com toda mensagem recebida.

### 10.4 Publicação do Playbook — DECIDIDA

No primeiro piloto:

- [x] o proprietário pode solicitar alteração de Playbook;
- [x] integrantes do tenant não recebem permissão de publicação;
- [x] a equipe interna da Pulso publica a nova versão depois de validar a alteração;
- [x] o proprietário não edita prompt/Playbook diretamente no painel;
- [x] cada versão publicada é imutável; correções geram uma nova versão;
- [x] o painel mostra versão ativa, data de publicação e fontes aprovadas;
- [x] rollback é uma operação interna da Pulso para uma versão previamente aprovada; não existe botão de rollback para o tenant no MVP.

A ação visível para o proprietário pode ser `Solicitar alteração`. Ela cria contexto para atendimento da Pulso, mas não altera comportamento em produção até uma nova versão ser publicada. Isso evita editor de prompt, workflow builder e risco de mudança não validada durante o piloto.

## 11. Testes obrigatórios do painel

### 11.1 Segurança e domínio

- [x] isolamento entre tenants;
- [x] usuário sem permissão não aprova orçamento;
- [x] usuário sem permissão não confirma pagamento;
- [x] usuário sem permissão não assume conversa;
- [x] revogação de permissão entra em vigor imediatamente;
- [x] proprietário não pode ser removido por `GERENCIAR_EQUIPE`;
- [x] retry de webhook não duplica mensagem/orçamento/pagamento;
- [x] `HUMAN_ACTIVE` realmente silencia IA.

### 11.2 Fluxo vertical principal

- [x] cliente envia WhatsApp;
- [x] painel mostra conversa;
- [x] IA coleta contexto;
- [x] orçamento aparece como pendência;
- [x] ADM aprova;
- [x] IA apresenta orçamento;
- [x] cliente envia comprovante;
- [x] painel mostra verificação pendente;
- [x] ADM confirma;
- [x] valor entra em Métricas;
- [x] oportunidade vira `WON`;
- [x] contato vira Cliente;
- [x] conversa continua com a IA ativa;
- [x] só o pagamento fica com o dono; a IA segue o resto.

### 11.3 Visual e responsivo

- [ ] captura desktop claro comparada ao mockup;
- [ ] captura desktop escuro comparada ao mockup aprovado;
- [ ] captura mobile claro comparada ao mockup;
- [ ] captura mobile escuro comparada ao mockup;
- [x] 320px sem scroll horizontal global;
- [x] estados vazio/loading/erro não quebram composição;
- [x] teclado e foco básicos funcionam;
- [ ] contraste e labels dos controles verificáveis.

### 11.4 Métricas

- [x] pagamento pendente não aumenta Valor confirmado;
- [x] pagamento confirmado aumenta Valor confirmado exatamente uma vez;
- [x] retry não duplica receita;
- [x] `WON` contado uma vez;
- [x] filtros de período retornam dados do intervalo correto;
- [x] sem histórico, não mostrar porcentagem/tendência inventada.

## 12. Deploy e operação

- [ ] backend Railway configurado apenas depois do gate/tickets;
- [ ] Neon conectado via secrets do ambiente;
- [ ] Cloudflare Pages configurado para frontend;
- [ ] object storage privado configurado somente quando mídia/backups exigirem;
- [ ] Meta Cloud API configurada com número oficial;
- [ ] OpenAI configurada por secret;
- [ ] domínio/subdomínio e TLS;
- [ ] health check mínimo;
- [ ] logs de erro sem vazamento de dados sensíveis;
- [ ] backup/restore mínimo validado;
- [ ] smoke test real do WhatsApp antes do piloto.

## 13. Ordem recomendada de implementação

A ordem abaixo é vertical e evita construir telas bonitas sem fluxo real por trás.

### Fase 1 — identidade + isolamento

```text
login
→ identidade Neon Auth
→ membership/tenant
→ permissões
→ shell do painel
```

Critério: Daniel entra e só consegue acessar a Robinson & Robinson.

### Fase 2 — conversa real

```text
Meta webhook
→ persistência
→ lista de conversas
→ abrir conversa
→ responder como humano
→ ASSUMIR_CHAT / HUMAN_ACTIVE
```

Critério: mensagem real chega ao painel e o controle IA/humano funciona.

### Fase 3 — orçamento vertical

```text
conversa
→ Quote Request
→ card no Hoje
→ aprovação humana
→ IA recebe decisão
→ orçamento apresentado
```

Critério: fluxo de orçamento funciona sem preço inventado.

### Fase 4 — pagamento e WON

```text
comprovante
→ Payment Verification
→ card no Hoje
→ confirmação humana
→ PAYMENT_CONFIRMED
→ WON
→ Cliente
→ HUMAN_ACTIVE
```

Critério: pagamento nunca é confirmado só por comprovante e a venda fecha corretamente.

### Fase 5 — Oportunidades + Clientes

- [x] board de oportunidades;
- [x] cliente após WON;
- [x] histórico comercial;
- [x] ação `LOST` segue a decisão 10.2;
- [x] reativação não entra nesta fase.

### Fase 6 — Métricas

- [x] consultas agregadas usando eventos/estados já implementados;
- [x] tela desktop;
- [x] tela mobile;
- [x] validar números contra dados de teste conhecidos.

### Fase 7 — Configurações + equipe

- [x] equipe;
- [x] permissões;
- [x] integração/status;
- [x] tema;
- [x] versão do Playbook/fontes;
- [x] mostrar versão/fontes e ação `Solicitar alteração`; publicação/rollback permanecem exclusivos da operação Pulso conforme decisão 10.4.

### Fase 8 — fidelidade visual e hardening

- [x] ajustar claro/escuro;
- [x] ajustar mobile/desktop;
- [ ] comparação visual com mockups;
- [x] acessibilidade básica;
- [x] erros/loading/vazio;
- [x] Core + Client Evals;
- [ ] smoke test real;
- [ ] revisão de segurança;
- [ ] preparar piloto controlado.

## 14. Definição de pronto do Painel ADM

O painel só está pronto para o piloto quando:

- [ ] o visual aprovado está reproduzido em desktop e mobile;
- [x] claro/escuro/automático funcionam sem diferença funcional;
- [x] Daniel autentica e fica isolado no tenant correto;
- [ ] mensagens reais do WhatsApp aparecem e podem ser assumidas;
- [x] orçamento funciona de ponta a ponta;
- [x] pagamento funciona de ponta a ponta;
- [x] `PAYMENT_CONFIRMED → WON → CLIENTE → HUMAN_ACTIVE` funciona;
- [x] as métricas mostram somente dados reais do piloto;
- [x] permissões são validadas no backend;
- [ ] nenhuma falha crítica conhecida permanece;
- [ ] capturas visualmente comparadas aos mockups aprovados;
- [ ] smoke test com WhatsApp real passa.


## 11. Administração da Pulso e onboarding

- [x] `PLATFORM_ADMIN` separado de membership de tenant;
- [x] índice impede mais de um super-admin ativo no primeiro MVP;
- [x] painel global lista empresas e status operacional;
- [x] criação de empresa gera convite do primeiro OWNER sem criar membership antecipada;
- [x] modo suporte explícito e auditado, sem impersonar OWNER;
- [x] suporte limitado ao tenant selecionado por RLS;
- [x] OWNER/MEMBER entram por convite de e-mail e definem a própria senha no Neon Auth;
- [x] token bruto não é persistido, apenas SHA-256;
- [x] reenvio invalida token anterior e revogação/expiração bloqueiam aceite;
- [x] equipe escolhe permissões antes de enviar convite;
- [x] suspensão preserva dados e bloqueia operação comercial;
- [x] worker comercial não processa jobs de tenant suspenso;
- [x] bootstrap operacional cria/reativa somente o único `PLATFORM_ADMIN` permitido;
- [ ] conta/domínio Resend real configurados e smoke de entrega de convite executado;
- [ ] bootstrap do `PLATFORM_ADMIN` executado no ambiente controlado após o deploy autorizado do candidato.
