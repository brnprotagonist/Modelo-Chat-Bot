# Pesquisa: prévia de tecidos no WhatsApp

Data: 26/08/2026
Cliente: Robinson & Robinson Tapeçaria
Status: pesquisa de apoio ao Playbook

## Pergunta

É viável usar referências de catálogos online para dar uma prévia de tecidos ao cliente pelo WhatsApp, deixando a apresentação principal para a visita?

## Fontes primárias consultadas

### Antuarte

A Antuarte foi confirmada pelo contratante como fornecedor.

O site oficial possui catálogo público de tecidos com categorias, imagens, páginas individuais e preço publicado. Na consulta de 26/08/2026, a página de tecidos informava 609 itens e organizava linhas como Bergamo, Capri, Corano, Genova, Livorno, Mediterraneo, Roma e outras.

Fontes:

- https://antuarte.com/tecidos.html
- https://antuarte.com/

### Wiler-K Tecidos

A Wiler-K Tecidos foi confirmada pelo contratante como fornecedor.

O site oficial possui catálogo público de tecidos para sofá e estofados, com imagens e filtros por aplicação e característica. O próprio site também mantém um canal de vendas para profissionais.

Fontes:

- https://www.wiler.com.br/tecidos-para-sofa/wiler-k?map=category-1%2Cbrand
- https://www.wiler.com.br/

## Conclusão para o MVP

A prévia no WhatsApp é tecnicamente viável sem criar uma integração automática com fornecedor no primeiro MVP.

A solução mais simples é manter uma seleção de referências e assets aprovados pela Robinson & Robinson e usar esse material quando ele ajudar o cliente a entender opções de tecido, cor, textura ou aplicação.

O catálogo enviado no WhatsApp não deve substituir a visita. A decisão aprovada pelo projeto é:

```text
WhatsApp = prévia e direcionamento
Visita = apresentação principal e escolha com mais contexto
```

## Regras para o bot

- Pode apresentar uma prévia de opções no WhatsApp quando isso ajudar a conversa.
- Deve priorizar materiais, imagens e links previamente aprovados pela Robinson & Robinson.
- Não deve despejar catálogo inteiro no cliente. A IA seleciona poucas opções coerentes com a necessidade apresentada.
- Não deve afirmar que um item mostrado está em estoque ou disponível para aquele serviço sem confirmação.
- Não deve usar preço exibido pelo fornecedor como preço do serviço da Robinson & Robinson.
- A escolha visual pelo WhatsApp é apenas uma referência. A apresentação principal continua sendo feita na visita.
- O MVP não precisa de scraping, sincronização automática de estoque ou integração direta com os sites dos fornecedores.

## Limite desta pesquisa

Esta pesquisa confirma que os fornecedores citados possuem material público que permite montar uma prévia. Ela não confirma autorização para copiar e redistribuir qualquer imagem externa de forma irrestrita. Para produção, o conjunto de imagens e links usado pelo bot deve ser aprovado pela empresa e, quando necessário, pelo titular do material.

Os áudios originais permitiram versionar as empresas citadas pelo proprietário como fabricantes ou origens de catálogo:

- Karsten, associada a Aquablock;
- Cipatex, associada a corano e corino;
- Nobeltex, associada a linhas de veludo.

Fontes oficiais consultadas para existência e catálogo:

- https://www.karstensa.com.br/
- https://cipatex.com.br/
- https://www.nobeltex.com.br/
- https://www.nobeltex.com.br/produtos

A Nobeltex se apresenta publicamente como importadora de tecidos para estofados, embora o proprietário a tenha agrupado como fabricante. Essa diferença não interfere na prévia comercial. Para evitar afirmação incorreta, o bot deve tratar essas empresas como marcas ou origens de catálogo e só usar uma classificação empresarial quando houver necessidade e fonte aprovada.


## Curadoria oficial aprovada em 26/08/2026

Após nova pesquisa nas fontes citadas pelo proprietário, foi criado o conjunto controlado `docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md`.

A curadoria confirmou, entre outras referências:

- Karsten Acquablock Lisato: impermeável/antimancha e destinado a mobiliário interno/externo, com cuidados específicos contra exposição climática contínua;
- Karsten Acquablock Interno Garbo: impermeável/antimancha para áreas internas e externas cobertas;
- Wiler-K Acqua Summer: impermeável, resistente a umidade/manchas, para estofados internos/externos, com restrição de exposição climática contínua;
- Wiler-K Stone/All Colours: referência Pet Friendly impermeabilizada, sem promessa de resistência a arranhões;
- Wiler-K Courvin Náutico Marine: base PVC, impermeável e fácil de limpar, para aplicações internas/externas/náuticas;
- Antuarte Carmel Pet Friendly: repelente à água, secagem rápida, UV, antimicrobiano e anti-pilling segundo a página do produto;
- Antuarte Livorno: 93% algodão e aplicação em tapeçaria/estofados;
- Cipatex Corano® e Facto®: revestimentos sintéticos para decoração/estofados;
- Nobeltex Velluto: 100% poliéster, 1,40 m, voltado a estofados, cadeiras e poltronas.

A decisão do piloto é **não espelhar automaticamente as imagens externas**. O bot usa a curadoria como conhecimento e pode compartilhar páginas oficiais como prévia. Imagens próprias ou arquivos com autorização explícita podem ser incorporados mais tarde ao storage do produto.

Isso fecha a pendência funcional de "quais referências de catálogo o bot pode usar", sem presumir licença de redistribuição das imagens dos terceiros.
