# Painel claro e movimento — Pulso

## Direção
Em 06/11/2026, o proprietário aprovou o conceito branco 05 do PR #290 e pediu animações em praticamente toda a interface, mantendo profissionalismo e usando a logo oficial. Esta proposta detalha a aplicação; ainda não houve alteração funcional.

## Aparência
Somente tema claro, inclusive quando houver preferência escura salva ou sistema operacional escuro. Remover seletor de tema e a paleta escura forçada de Clientes. Branco nas superfícies, cinza muito suave no fundo, separadores discretos, verde reservado às ações e seleções. Preservar responsividade e alvos de toque.

Usar os SVGs oficiais existentes: /pulso-wordmark-light.svg nos fundos claros e /pulso-mark.svg no favicon. Não recriar a marca da imagem gerada. Sidebar, login, convites e estados de sessão devem usar as referências oficiais existentes. A arte aprovada é uma referência de composição, não fonte da logo.

## Movimento proposto
- Botões, links, abas, filtros e campos: transições de cor, borda e sombra entre 120 e 180 ms; pressionamento discreto.
- Navegação entre telas e abertura de painéis, menus e avisos: entrada de opacidade e deslocamento de no máximo 6 px, até 220 ms.
- Conversas e mensagens: entrada discreta ao abrir/receber, sem repetir em cada atualização nem deslocar a rolagem manual.
- CRM: preservar drag and drop existente, animar realce de destino e encaixe; não colocar transformações concorrentes nos cartões arrastados.
- Detalhes expansíveis: abertura suave onde houver suporte, com conteúdo imediatamente acessível e fallback nativo.
- Carregamento: indicadores somente enquanto houver atividade real. Nenhuma animação decorativa contínua.
- prefers-reduced-motion: desativar entradas, deslocamentos, transições e rolagem animada em todas as telas, incluindo assistente e CRM.
- Nenhuma ação depende do término da animação. Não animar tamanho de campos durante digitação, nem ocultar erros/permissões.

## Conteúdo principal
Conservar Conversas, CRM, Clientes e Meu Assistente; manter Hoje como fila de ações. Configurações e métricas ficam acessíveis de forma secundária. Só retirar duplicações comprovadas; não apagar campos personalizados ou informações comerciais por falta de espaço. Resumo e próxima ação ficam visíveis; detalhes secundários podem ser recolhidos. Preservar confirmações de orçamento, pagamento, controle humano e permissões.

## Abordagem
Escolha técnica proposta: CSS nativo e componentes React existentes, sem nova biblioteca de animação. Uma biblioteca dedicada acrescentaria dependência sem necessidade para estes efeitos. Efeitos chamativos e animações longas foram descartados pelo pedido de profissionalismo.

## Validação
Verificar navegador desktop e mobile, uso por teclado, preferência escura antiga e sistema escuro, movimento normal/reduzido, identidade visual e carregamento de SVGs. Tipagem, lint, build e testes focados devem passar. Testes existentes que exigem alternância escura precisam acompanhar a decisão de tema único.

Base funcional inspecionada: feat/clientes-288 em 39e41e7, cuja publicação está registrada em docs/engineering/CLIENTES-FICHA.md. A main local 9a4e6b2 está atrás dessas entregas; implementação precisa partir da base funcional correta, sem sobrescrever trabalho recente.

## Limites
Sem mudanças de backend, runtime da IA, banco, dados de clientes ou envio WhatsApp. Merge e deploy continuam separados. A implementação começa após revisão desta proposta.
