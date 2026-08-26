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

Também ficou registrado na conversa que um grupo citado no item 3 da validação é composto por fabricantes. Os nomes correspondentes a esse item não estão versionados atualmente no repositório, então esta pesquisa não associa fabricantes específicos por suposição.
