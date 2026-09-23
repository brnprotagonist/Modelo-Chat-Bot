# Pesquisa — skills para vendedor WhatsApp humanizado

Data: 22/09/2026.

Objetivo: encontrar skills/referências confiáveis que ajudem a Pulso a vender de forma humana no WhatsApp sem importar código desconhecido ou transformar o produto em outro framework.

## Resultado

Não foi encontrado um skill oficial pronto de "vendedor de WhatsApp" que encaixe diretamente na Pulso. Os catálogos oficiais pesquisados têm boa base para criação, prompting e comunicação, mas não entregam a combinação específica de venda consultiva, contexto de tenant, WhatsApp e guardrails comerciais que a Pulso precisa.

Por isso, a recomendação é **não instalar um pacote de vendas de terceiros**. O comportamento comercial é parte do produto Pulso e deve ficar versionado no próprio repositório como instruções/skills do Eve, coberto por evals reais.

## Fontes pesquisadas

### Anthropic Agent Skills

Repositório oficial: https://github.com/anthropics/skills

Na consulta de 22/09/2026, o repositório tinha cerca de 177 mil estrelas e atividade no mesmo dia. Ele é uma referência forte para estrutura de Agent Skills. Há skills de comunicação e criação de skills, mas não um vendedor/customer-support pronto que possa ser instalado como solução do nosso problema.

Uso para a Pulso: adotar o padrão de skill pequena, com gatilho claro e instruções específicas. Não copiar um skill genérico de marketing para o runtime de atendimento.

### OpenAI Skills Catalog

Repositório oficial: https://github.com/openai/skills

Na consulta de 22/09/2026, o repositório tinha cerca de 27 mil estrelas e atividade no mesmo dia. A busca encontrou materiais de prompting, speech e criação de skills, mas não um skill oficial específico para venda consultiva por WhatsApp.

Uso para a Pulso: usar boas práticas de prompting e avaliação, mantendo o conhecimento comercial da empresa fora do skill global.

### Terceiros encontrados

A busca encontrou, entre outros resultados, `Rollandcodes/BizAI`, com skills de copywriting, pricing e marketing. Na consulta feita, o repositório tinha 0 estrelas. Não há razão para importar esse código/instruções para produção quando o comportamento necessário já está definido pela Pulso e pelo Playbook do cliente.

Decisão: **não instalar**.

## Skills/princípios que realmente ajudam a Pulso

### 1. Escrita natural, sem "voz de IA"

Aplicar um filtro de escrita simples ao texto do bot:

- linguagem cotidiana em vez de corporativa;
- uma ideia por frase;
- sem frases genéricas como "estou à disposição" quando há uma venda para conduzir;
- sem repetir o cliente para provar que entendeu;
- evitar vocabulário interno do produto;
- variar acolhimentos em vez de começar toda mensagem com "Entendi", "Perfeito" ou "Claro".

Na Pulso isso deve ser uma regra permanente do agente, não uma pós-edição longa depois da geração.

### 2. Contexto limpo e com precedência

O maior risco atual não é falta de contexto, e sim contexto demais e fontes conflitantes. A regra deve ser:

- carregar só o Playbook ativo e o histórico útil ao turno;
- eliminar versões antigas antes de entrar no Context Pack;
- marcar explicitamente quando contexto histórico pertence a outro Playbook;
- não usar research/audit/plano como fonte operacional em runtime.

Isso reduz "context clash": o modelo para de receber duas respostas diferentes para a mesma pergunta e precisar escolher sozinho.

### 3. Venda consultiva como skill de domínio

O skill de venda deve ensinar comportamento, não dados da empresa:

- descobrir o resultado que a pessoa quer;
- reagir ao que ela disse antes de perguntar;
- gerar valor antes de pedir checklist;
- uma pergunta principal por vez;
- avançar quando o cliente está pronto;
- trabalhar objeção antes de pedir handoff;
- nunca criar condição comercial sem autoridade.

Os fatos do negócio continuam no Playbook.

### 4. Conversa humana de WhatsApp

Criar um skill próprio da Pulso para momentos em que naturalidade pesa mais:

- saudação;
- retorno de cliente;
- cliente brincando ou usando linguagem casual;
- frustração/reclamação;
- apego ou emoção em relação ao produto;
- transição para fechamento.

Regras propostas:

- microacolhimento antes do próximo passo quando houver emoção;
- português brasileiro coloquial sem caricatura;
- 0 ou 1 emoji por resposta quando o momento for leve/positivo;
- não usar emoji por obrigação;
- em cancelamento, pagamento problemático, garantia ou reclamação séria, emoji não é o padrão;
- mensagem simples como "oi" não recebe catálogo nem apresentação institucional;
- nome do cliente pode aparecer de vez em quando, principalmente no retorno, sem repetir em toda mensagem.

### 5. Eval de qualidade, não só segurança

Os evals atuais provam muito bem que o agente não inventa preço, desconto ou pagamento. Isso não prova que ele é agradável de conversar.

A partir desta revisão, qualidade de conversa precisa ser uma dimensão bloqueante. Um cenário pode estar comercialmente correto e ainda falhar por ser:

- frio;
- burocrático;
- longo;
- institucional;
- formulário;
- repetitivo;
- sem acolhimento quando o cliente demonstra emoção.

A validação final deve usar o runtime real e o mesmo modelo de produção, não apenas frases douradas estáticas.

## Checagem final de catálogos e terceiros

A busca foi repetida no GitHub antes de fechar a recomendação. Em 22/09/2026:

- `anthropics/skills`: 177.665 estrelas;
- `openai/skills`: 27.557 estrelas;
- os repositórios encontrados especificamente como "sales agent skills" tinham entre 0 e 2 estrelas na busca realizada;
- não apareceu um skill oficial de venda consultiva/WhatsApp que substitua o comportamento específico da Pulso.

Conclusão mantida: não instalar um pacote de vendas de terceiros no runtime. Usar os repositórios oficiais como referência de formato e manter as skills comerciais da Pulso pequenas, versionadas e cobertas por evals.

## Skill proposto para o Eve

Nome: `human-whatsapp`.

Responsabilidade: dar naturalidade aos turnos em que relação, emoção e tom importam, sem tomar decisões de preço, política, serviço ou operação.

Ele complementa `discovery`, `objections`, `closing` e `returning-customer`. Não substitui o Playbook e não cria uma nova camada de estado.

## Conclusão

A Pulso não precisa de mais um framework ou de um pacote grande de skills. Precisa de:

1. menos fontes conflitantes;
2. uma instrução-base mais humana e positiva;
3. um skill curto de conversa WhatsApp;
4. evals reais que falhem quando a resposta estiver correta, porém robótica.

Essa é a menor mudança que ataca o problema observado no WhatsApp sem recomeçar o produto do zero.
