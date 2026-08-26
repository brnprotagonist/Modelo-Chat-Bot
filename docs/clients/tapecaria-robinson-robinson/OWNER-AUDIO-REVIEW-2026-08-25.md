# Consolidação dos áudios do proprietário

Data da análise: 25/08/2026
Cliente: Robinson & Robinson Tapeçaria
Fontes: áudios 1, 2, 3, 4, 5, 6 e 7, analisados nessa ordem
Status: respostas recebidas e consolidação parcial confirmada

## Objetivo

Registrar no repositório as decisões que vieram da análise dos áudios do contratante e das respostas complementares dadas depois da análise.

Este arquivo funciona como trilha de origem. As regras executáveis devem aparecer também em `PLAYBOOK.md`.

## Confirmações complementares

Depois da análise dos sete áudios, foram confirmados estes pontos:

1. Antuarte é fornecedor.
2. Wiler-K Tecidos é fornecedor.
3. O grupo referido no item 3 da validação é composto por fabricantes.
4. Foi solicitada pesquisa nos sites relacionados para verificar a possibilidade de usar material de catálogo como apoio ao atendimento.
5. A IA pode dar uma prévia pelo WhatsApp, mas o foco da apresentação dos tecidos deve ser a visita.

A pesquisa do item 4 está registrada em `docs/research/2026-08-26-tapecaria-catalog-preview.md`.

## Regra comercial derivada

O bot não deve tentar substituir a experiência presencial de apresentação de tecidos com um catálogo enorme no WhatsApp.

Fluxo aprovado:

```text
cliente demonstra necessidade
→ IA entende uso, estilo e preferência
→ IA pode mostrar uma prévia curta no WhatsApp
→ IA direciona a conversa para a visita quando a escolha de tecido/material for relevante
→ apresentação principal acontece na visita
```

A prévia serve para reduzir dúvida e dar direção. Ela não deve virar promessa de estoque, preço, disponibilidade ou correspondência final do material.

## Fornecedores confirmados

### Antuarte

Classificação confirmada: fornecedor.

Há catálogo público online com linhas, imagens e páginas de produtos. O bot só deve usar referências que forem aprovadas para a operação da Robinson & Robinson.

### Wiler-K Tecidos

Classificação confirmada: fornecedor.

Há catálogo público online com tecidos e filtros por aplicação/característica. O bot só deve usar referências que forem aprovadas para a operação da Robinson & Robinson.

## Fabricantes

Foi confirmado que os nomes tratados no item 3 da validação são fabricantes. Os nomes ligados a esse item não estão presentes nos arquivos atuais do repositório.

Regra de segurança: não associar uma empresa ou marca específica ao papel de fabricante por inferência. A associação precisa ser versionada com o nome exato antes de virar conhecimento do bot.

## Tom de voz do proprietário

A conversa de 25/08/2026 também aprovou o trabalho de padronizar o bot a partir do modo de fala observado nos áudios.

Os arquivos de áudio e a transcrição detalhada não estão disponíveis no checkout atual do Gate nem estavam versionados no repositório. Por isso, este commit não reconstrói adjetivos, expressões ou exemplos de fala por memória. Isso evitaria transformar uma lembrança incompleta em regra de produção.

Até o perfil completo ser versionado a partir da fonte original, `PLAYBOOK.md` mantém o tom candidato já existente e não o marca como confirmado pelos áudios.

## O que já pode virar regra do Playbook

- Antuarte e Wiler-K Tecidos são fornecedores.
- O WhatsApp pode mostrar uma prévia curta de tecidos/opções.
- A apresentação principal de tecidos deve acontecer na visita.
- Material externo precisa ser aprovado antes de virar asset padrão do bot.
- Preço de fornecedor nunca vira preço do serviço da tapeçaria.
- Estoque e disponibilidade não podem ser inferidos pelo bot a partir de catálogo público.

## O que ainda não deve ser inventado

- nomes exatos dos fabricantes citados no item 3, enquanto não forem versionados;
- expressões e vícios de linguagem específicos do proprietário sem a transcrição/fonte original;
- disponibilidade atual de tecidos;
- preço final do serviço;
- regra de desconto, prazo ou logística que ainda não esteja confirmada no Playbook.
