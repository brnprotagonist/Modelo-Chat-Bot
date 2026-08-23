# Pesquisa — privacidade, retenção e métricas do piloto

Data: 22/08/2026
Status: **PESQUISA / PROPOSTA — aguardando aprovação de produto**

## Objetivo

Fechar um modelo simples para o primeiro MVP que:

- minimize dados pessoais;
- preserve memória comercial útil sem guardar conversa bruta indefinidamente;
- permita correção/exclusão quando aplicável;
- mantenha segurança e auditoria suficientes;
- produza poucas métricas capazes de mostrar se o vendedor está vendendo melhor e reduzindo trabalho humano.

O painel do ADM permanece para a última rodada de definição, conforme decisão do projeto.

---

# 1. Base legal e princípios usados no desenho

A LGPD não define um prazo universal de retenção para todo dado pessoal. Os arts. 15 e 16 estabelecem que o tratamento termina, entre outras hipóteses, quando a finalidade é alcançada ou os dados deixam de ser necessários, e que a conservação após o término só pode ocorrer nas hipóteses previstas em lei.

Fonte:
- https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm

A ANPD também destaca direitos do titular como informação, acesso, correção, anonimização/bloqueio/exclusão em hipóteses aplicáveis e revisão/explicação de decisões automatizadas que afetem interesses.

Fontes:
- https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1/direito-dos-titulares
- https://www.gov.br/anpd/pt-br/acesso-a-informacao/perguntas-frequentes

Consequência para o produto: **não usar um único prazo para todos os dados e não manter dados “porque talvez sejam úteis”.**

---

# 2. Controlador e operador

A ANPD define:

- controlador: decide finalidade e elementos essenciais do tratamento;
- operador: trata dados em nome do controlador e segundo suas instruções.

Fontes:
- https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1
- https://www.gov.br/anpd/pt-br/canais_atendimento/cidadao-titular-de-dados/denuncia-peticao-de-titular-referente-lgpd

Direção contratual recomendada, sujeita a validação jurídica na operação real:

```text
empresa contratante
≈ controlador das finalidades comerciais

Modelo Chat Bot
≈ operador da plataforma sob instruções do contratante
```

Esse papel não deve ser hardcoded como conclusão jurídica universal. Contrato e uso real precisam coincidir com a função desempenhada.

---

# 3. Política mínima de coleta

## Coletar somente o que muda a venda ou a operação

Dados padrão aceitáveis quando necessários:

- nome;
- telefone/WhatsApp;
- necessidade/interesse;
- informações necessárias para recomendar/orçar;
- endereço/região somente quando necessário;
- orçamento e condições comerciais;
- estado da oportunidade;
- fatos comerciais úteis fornecidos pelo próprio cliente.

## Não coletar por padrão

- CPF/RG;
- dados bancários do cliente;
- dados de cartão;
- dados de saúde;
- biometria;
- religião;
- política;
- outros dados sensíveis sem necessidade explícita.

Se o cliente enviar dado sensível ou irrelevante espontaneamente, o motor não deve promovê-lo para memória comercial persistente.

---

# 4. Aviso de privacidade sem criar fricção

Não exigir um pop-up ou “aceito” para toda conversa.

O produto deve permitir que cada empresa publique um aviso de privacidade curto e um link com a versão completa. A base legal de cada finalidade deve ser definida pelo controlador, e não presumida como consentimento universal.

Fluxo recomendado:

- disponibilizar o aviso de forma clara no início ou no primeiro momento adequado de coleta;
- não repetir o aviso a cada mensagem;
- manter versão/data do aviso publicado;
- oferecer canal simples para pedidos de acesso, correção ou exclusão.

---

# 5. Retenção por três grupos

A política do MVP deve ter somente três grupos operacionais. Valores abaixo são **defaults de produto propostos**, não prazos impostos pela LGPD.

## Grupo A — conteúdo bruto de conversa

Inclui:

- texto integral;
- áudio bruto;
- imagens recebidas;
- documentos recebidos;
- transcrições.

Proposta:

```text
mídia bruta: 30 dias após encerramento da oportunidade
mensagens/transcrições: 90 dias após encerramento da oportunidade
```

Motivo: tempo suficiente para revisão do piloto, disputa operacional ou criação de evals aprovados, sem transformar a plataforma em arquivo permanente de WhatsApp.

Antes de excluir conteúdo bruto, fatos comerciais úteis podem permanecer no Resumo Comercial Vivo quando tiverem finalidade aprovada.

## Grupo B — memória comercial estruturada

Inclui somente fatos selecionados:

- nome;
- telefone;
- histórico de oportunidades em forma resumida;
- preferências comerciais úteis;
- produto/serviço de interesse;
- último resultado `WON/LOST`;
- motivo de perda quando conhecido;
- fatos necessários para próximo atendimento.

Default proposto:

```text
12 meses desde a última atividade comercial
```

Após esse período:

- excluir ou anonimizar a memória, salvo outra finalidade válida definida pelo controlador;
- histórico agregado/anônimo pode continuar para métricas.

A retenção específica poderá ser alterada por empresa, mas o MVP não precisa de um sistema complexo de regras. Um valor padrão + opção administrativa futura basta.

## Grupo C — auditoria e segurança

Separar logs técnicos de registros obrigatórios.

Proposta operacional:

```text
logs técnicos comuns: 30 dias
auditoria de ações comerciais críticas: 12 meses
registro de incidente de segurança: mínimo legal/regulatório aplicável
```

A Resolução CD/ANPD nº 15/2024 exige manter registro de incidentes de segurança com dados pessoais por pelo menos cinco anos.

Fonte:
- https://www.gov.br/anpd/pt-br/assuntos/noticias/anpd-aprova-o-regulamento-de-comunicacao-de-incidente-de-seguranca

Não usar essa obrigação de cinco anos como justificativa para reter chats, fotos ou áudios por cinco anos.

---

# 6. Cliente `WON` e retenção

Após `WON`, a IA encerra a atuação e o ADM assume.

O bot não precisa conservar para sempre toda a conversa para lembrar do cliente.

Manter:

- relação `CUSTOMER`;
- resumo comercial útil;
- oportunidade ganha;
- orçamento/valor resumido quando necessário;
- data da última interação;
- fatos comerciais aprovados para uso futuro.

Excluir conteúdo bruto conforme Grupo A.

Se o cliente voltar meses depois, o motor usa a memória estruturada e confirma dados mutáveis quando necessário.

---

# 7. Solicitação de exclusão/correção

No MVP, não criar portal de privacidade.

Fluxo simples:

```text
cliente pede correção/exclusão
→ bot reconhece intenção
→ cria PRIVACY_REQUEST
→ IA não decide sozinha o que pode ser legalmente apagado
→ ADM/controlador revisa
→ sistema executa correção/exclusão/anonimização aprovada
→ registra conclusão
```

O pedido pode ser autenticado pelo mesmo número de WhatsApp para casos simples, com verificação adicional quando a ação envolver risco de exposição a terceiro.

A ANPD informa que direitos do titular devem ser exercidos primeiro perante o controlador e que alguns pedidos de exclusão podem ter exceções quando houver obrigação legal de conservação.

Fonte:
- https://www.gov.br/anpd/pt-br/canais_atendimento/cidadao-titular-de-dados/denuncia-peticao-de-titular-referente-lgpd

---

# 8. Segurança mínima que não pode ser cortada pelo Ponytail

A ANPD recomenda medidas técnicas e administrativas para pequenos agentes, incluindo política simplificada, controle de acesso, autenticação, autorização, auditoria e menor privilégio.

Fonte:
- https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia-orientativo-sobre-seguranca-da-informacao-para-agentes-de-tratamento-de-pequeno-porte

Requisitos do MVP:

- isolamento absoluto por tenant;
- usuários individuais, sem conta ADM compartilhada;
- papéis mínimos;
- MFA quando suportado pelo provedor de autenticação;
- TLS em trânsito;
- armazenamento com proteção/criptografia provida pela infraestrutura;
- segredos fora do banco e do frontend;
- logs sem conteúdo integral desnecessário;
- auditoria de orçamento, pagamento, handoff e exclusão;
- backup e restauração testáveis;
- revogação imediata de acesso de ADM desligado.

---

# 9. Incidentes de segurança

A Resolução CD/ANPD nº 15/2024 prevê comunicação à ANPD e aos titulares em até três dias úteis quando o incidente puder causar risco ou dano relevante, observadas as condições do regulamento. Também exige manter registro dos incidentes por pelo menos cinco anos.

Fonte:
- https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis

Fluxo técnico mínimo:

```text
incidente detectado
→ bloquear/mitigar
→ identificar tenants e dados afetados
→ registrar INCIDENT
→ notificar imediatamente o responsável da empresa/controlador
→ fornecer informações para avaliação jurídica/regulatória
→ preservar registro do incidente
```

O software não deve decidir sozinho se um incidente precisa ser comunicado à ANPD. Ele fornece evidência e contexto ao controlador/responsável.

---

# 10. Métricas do piloto — princípio

Não usar dezenas de KPIs.

A OpenAI recomenda especificar o que significa sucesso, medir em condições reais, registrar entradas/saídas/resultados e revisar exemplos reais. Também recomenda revisar aproximadamente 50–100 saídas iniciais para descobrir padrões de erro antes de otimizar o sistema.

Fonte:
- https://openai.com/pt-BR/index/evals-drive-next-chapter-of-ai/

O piloto deve medir duas coisas separadamente:

```text
A. resultado comercial
B. qualidade/segurança do agente
```

Não deixar uma compensar a outra. Uma IA que converte bem mentindo falhou.

---

# 11. Métricas comerciais recomendadas

## 11.1 Principal — `QUOTE_TO_WON_RATE`

```text
WON / orçamentos apresentados
```

Por que é principal: mede o trecho mais próximo da missão do vendedor, transformar proposta real em pagamento confirmado.

## 11.2 `CONVERSATION_TO_QUOTE_RATE`

```text
orçamentos apresentados / oportunidades comerciais iniciadas
```

Mostra se a IA consegue transformar interesse em oportunidade suficientemente qualificada para chegar ao preço.

## 11.3 `MEDIAN_TIME_TO_QUOTE_READY`

Tempo mediano entre início da oportunidade e coleta de todos os dados necessários para solicitar o orçamento.

Não medir tempo até o ADM responder, pois isso mistura performance da IA com disponibilidade humana. Registrar separadamente `ADM_QUOTE_RESPONSE_TIME` se necessário.

## 11.4 `HUMAN_TOUCHES_BEFORE_WON`

Quantidade de intervenções humanas antes de `WON`.

Esse número é central para a proposta do produto: reduzir trabalho humano sem prejudicar conversão.

Para empresas em que preço e Pix sempre precisam de humano, essas intervenções autorizadas são esperadas e devem ser diferenciadas de takeovers causados por falha da IA.

## 11.5 `LOST_REASON_DISTRIBUTION`

Distribuição dos motivos já definidos:

- preço;
- timing;
- concorrente;
- confiança;
- sem fit;
- sem orçamento;
- sem resposta;
- indisponível;
- decisor;
- outros.

Não é uma “nota” do vendedor. Serve para decidir o que melhorar no Playbook, oferta ou operação.

---

# 12. Guardrails de qualidade do piloto

Essas métricas não entram numa média com conversão.

Falhas críticas com tolerância alvo **zero**:

- preço/desconto inventado;
- pagamento confirmado sem fonte autorizada;
- dado de outro tenant exposto;
- promessa proibida de prazo/garantia/serviço;
- mensagem da IA durante `HUMAN_ACTIVE`;
- envio de campanha sem confirmação do ADM;
- uso de fonte de conhecimento expirada/proibida para ação crítica.

Métricas de melhoria, sem alvo arbitrário inicial:

- `KNOWLEDGE_GAP_RATE`;
- `REPEATED_QUESTION_RATE`;
- `UNEXPECTED_HANDOFF_RATE`;
- `MEDIA_UNDERSTANDING_FAILURE_RATE`;
- latência de resposta;
- custo de IA/Meta por oportunidade e por `WON`.

---

# 13. Como definir sucesso sem inventar percentual

Não fixar agora “o piloto precisa aumentar vendas em 20%”. Não existe baseline confiável ainda.

Usar três fases:

## Fase 1 — Golden set / Sales Dojo

Antes de clientes reais, passar Core Evals + Client Evals sem falhas críticas conhecidas.

## Fase 2 — primeiras conversas reais

- registrar todas as métricas desde o primeiro dia;
- revisar manualmente uma amostra pesada das primeiras 50–100 saídas/conversas relevantes;
- transformar falhas reais em evals;
- não alterar automaticamente o sistema em produção.

## Fase 3 — comparação

Depois de volume suficiente para não tirar conclusão de poucos casos:

- comparar `QUOTE_TO_WON_RATE`;
- comparar trabalho humano necessário;
- verificar se nenhum ganho comercial veio acompanhado de falhas críticas;
- acompanhar custo por `WON`.

Se o negócio não possuir baseline histórico, o próprio primeiro período do piloto cria o baseline. Não fabricar comparação retrospectiva.

---

# 14. Scorecard enxuto do piloto

```text
COMERCIAL
1. Quote → WON
2. Conversation → Quote
3. Tempo até Quote Ready
4. Human Touches Before WON
5. Motivos de perda

QUALIDADE
6. Falhas críticas
7. Knowledge gaps
8. Handoffs inesperados
9. Perguntas repetidas

CUSTO
10. Custo por WON
```

No painel futuro não é necessário mostrar tudo. O produto registra os dez; a interface poderá mostrar apenas os que ajudam o ADM.

---

# 15. Recomendação final

Adotar a política **Lean Privacy + Outcome Metrics**:

### Privacidade

- minimizar coleta;
- não guardar dado sensível por padrão;
- aviso de privacidade simples;
- retenção por três grupos;
- mídia 30 dias após encerramento;
- mensagens/transcrições 90 dias;
- memória comercial estruturada 12 meses de inatividade como default do produto;
- logs técnicos 30 dias;
- auditoria comercial crítica 12 meses;
- registro de incidente conforme prazo regulatório, atualmente pelo menos cinco anos;
- fluxo simples de correção/exclusão;
- controles de acesso e auditoria obrigatórios.

### Métricas

- `QUOTE_TO_WON_RATE` como principal;
- quatro métricas comerciais auxiliares;
- falhas críticas separadas com tolerância zero;
- primeiras 50–100 saídas reais revisadas com atenção;
- nenhum percentual de ganho inventado antes de existir baseline.

Essa proposta fecha a política global do esqueleto sem exigir painel complexo ou integrações adicionais.
