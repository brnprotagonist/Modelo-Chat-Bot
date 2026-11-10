# Opções visuais do CRM — 29/10/2026

Propostas solicitadas pelo proprietário a partir da referência de Kanban enviada. Nenhuma altera o painel funcional nem publica código de produto.

- **A — Kanban simples:** quatro colunas, cartões com resumo, etiqueta, responsável e estado da IA. A mais próxima da referência, adaptada à identidade e ao tema da Pulso.
- **B — Kanban com ficha lateral:** mantém as etapas acessíveis por rolagem horizontal e oferece contexto, dados informados e acesso à conversa ao lado do quadro. A ficha desenhada é ilustrativa; os controles não estão conectados à API.
- **C — Kanban compacto:** cartões menores e resumo superior; indicado para acompanhar mais contatos.
- **A clara:** comparação de tema, preservando a estrutura do quadro.

Recomendação: estrutura A como padrão e ficha B ao abrir um cartão. A escolha final pertence ao proprietário antes da implementação visual e do deploy.

Abra `index.html` no Brave para alternar opções e tema. Dados, números e estados são ilustrativos, não representam a empresa nem prometem funcionalidades já publicadas. Não há chamadas de API, inferência, publicação ou envio de WhatsApp nesta prévia.

`node docs/design/crm-layout-options/render.mjs` gera as quatro imagens com Brave e Playwright já instalado no repositório. Verifica logo carregada, ausência de overflow desktop, alternância de opções/tema e busca local. Capturas em 1440 × 960. Layout mobile final será verificado na implementação escolhida.
