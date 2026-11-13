# Privacidade e retenção

Status: **APROVADO PARA O PRIMEIRO MVP EM 22/08/2026**

## Princípio

> **Guardar somente o que possui finalidade operacional ou comercial clara, pelo menor tempo útil para essa finalidade.**

Os prazos abaixo são defaults do produto para o primeiro MVP. Eles não são apresentados como prazos universais impostos pela LGPD. Obrigações legais e contratuais específicas podem exigir tratamento diferente e devem prevalecer quando aplicáveis.

## Coleta mínima

O bot pode persistir, quando necessário para atendimento e venda:

- nome;
- telefone/WhatsApp;
- necessidade e interesse;
- dados necessários para recomendar ou orçar;
- região/endereço quando necessário;
- orçamento e condições comerciais;
- Etapa do contato;
- fatos comerciais úteis fornecidos pelo cliente.

Não entram na memória comercial por padrão:

- CPF/RG;
- dados bancários do cliente;
- dados de cartão;
- biometria;
- saúde;
- religião;
- opinião política;
- outros dados sensíveis ou sem finalidade comercial clara.

Se um dado sensível ou irrelevante for enviado espontaneamente, o motor não deve promovê-lo automaticamente para memória comercial persistente.

## Aviso de privacidade

O texto curto padrão do MVP está definido em `docs/product/PRIVACY-NOTICE.md`.

O produto deve permitir que a empresa publique:

- um aviso curto e claro no atendimento;
- um link para a política completa;
- versão e data da política vigente;
- um canal para pedidos de acesso, correção ou exclusão.

O sistema não presume que "consentimento" seja a base legal universal para todo tratamento. A empresa contratante deve definir a finalidade e a base legal aplicável à sua operação.

## Defaults de retenção

### Grupo A: conteúdo bruto

```text
fotos, áudios e documentos brutos: 30 dias após o contato chegar a `Comprou` ou `Sem interesse`
mensagens e transcrições: 90 dias após o contato chegar a `Comprou` ou `Sem interesse`
```

Antes da exclusão, somente fatos com finalidade comercial aprovada podem permanecer no Resumo Comercial Vivo.

### Grupo B: memória comercial estruturada

```text
12 meses desde a última atividade comercial
```

Inclui somente informação útil, como:

- relação do contato com a empresa;
- resumo de atendimentos anteriores;
- preferências comerciais relevantes;
- serviço/produto de interesse;
- última Etapa registrada;
- motivo de perda conhecido;
- fatos necessários para próximo atendimento.

Ao atingir o prazo padrão, a memória deve ser excluída ou anonimizada, salvo outra finalidade válida definida pela empresa.

### Grupo C: auditoria e segurança

```text
logs técnicos comuns: 30 dias
auditoria de ações comerciais críticas: 12 meses
registro de incidente de segurança: prazo regulatório aplicável
```

No desenho aprovado em 22/08/2026, a referência regulatória pesquisada para registros de incidentes com dados pessoais é de pelo menos cinco anos. Esse prazo se aplica ao registro do incidente, não à retenção geral de chats ou mídias.

## Cliente

Depois de *Comprou*, o sistema não precisa manter toda a conversa bruta para reconhecer o cliente no futuro.

Pode permanecer, dentro da retenção aprovada:

- relação `CUSTOMER`;
- Resumo Comercial Vivo;
- venda concluída em forma estruturada;
- informações comerciais necessárias;
- data da última atividade.

Conteúdo bruto continua sujeito aos prazos do Grupo A.

## Correção e exclusão

O primeiro MVP não precisa de portal de privacidade.

Fluxo aprovado:

```text
cliente pede acesso/correção/exclusão
→ PRIVACY_REQUEST
→ ADM/controlador recebe a solicitação
→ sistema reúne os dados relacionados ao contato naquele tenant
→ ADM decide a ação aplicável
→ sistema corrige, exclui ou anonimiza conforme aprovado
→ conclusão fica auditada
```

A IA não decide sozinha se um dado deve ser legalmente eliminado.

## Segurança mínima obrigatória

Privacidade não pode ser simplificada pelo Ponytail.

O MVP precisa de:

- isolamento absoluto por tenant;
- usuários ADM individuais;
- menor privilégio;
- MFA quando suportado pelo provedor de autenticação;
- TLS em trânsito;
- proteção de dados em repouso fornecida pela infraestrutura;
- segredos somente no servidor;
- logs sem conteúdo sensível desnecessário;
- auditoria de orçamento, pagamento, handoff, alterações administrativas e pedidos de privacidade;
- backup e restauração testáveis;
- revogação de acesso de usuários desligados.

## Incidentes

Fluxo mínimo:

```text
incidente detectado
→ conter/mitigar
→ identificar tenants e dados afetados
→ registrar INCIDENT
→ avisar o responsável da empresa/controlador
→ fornecer contexto para avaliação jurídica/regulatória
→ preservar o registro pelo prazo aplicável
```

O software não decide sozinho se um incidente deve ser comunicado à ANPD ou aos titulares.

## Papel controlador/operador

O produto deve suportar o cenário comum em que a empresa contratante define as finalidades comerciais e a plataforma trata dados sob suas instruções.

A qualificação jurídica definitiva de controlador, operador ou outro papel não será hardcoded no software e deve refletir contrato e operação reais.
