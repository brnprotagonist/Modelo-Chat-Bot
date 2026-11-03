# Kanban limpo e resposta imediata

Pedido do proprietário: remover a aba Contatos, filtros e faixa de sucesso do CRM; focar no Kanban. Card acompanha o ponteiro durante o arraste e encaixa com animação. Referência observada no Brave: https://botconversa.com.br/, seção CRM de vendas, demonstração animada com cartões entre colunas.

Causa do atraso: PUT seguido por recarga completa do quadro, com debounce adicional de 250 ms; durante o arraste somente a opacidade do card muda, sem camada flutuante.

Implementação: atualização visual imediata por cartão e confirmação pela resposta canônica da API existente; erro restaura a posição e reconcilia conflitos sem repetir a mutação. Pendência bloqueia apenas o cartão correspondente. Consultas antigas não sobrescrevem mudanças locais. Camada flutuante segue o ponteiro; placeholder indica destino, animação de encaixe e deslocamento respeitam redução de movimento. Sem dependência nova, migração, inferência ou alteração de estado financeiro.

Contatos continuam administráveis em Clientes, com o cadastro existente reutilizado. Configurações e exemplos ficam recolhidos. Apenas erros e pendências reais ficam visíveis; anúncios de teclado permanecem acessíveis.

Verificação: resposta lenta com PUT retido, rollback/409, persistência sem novo GET, movimentos concorrentes de cartões diferentes, overlay acompanhando mouse, cancelamento, toque, teclado, temas/mobile e continuidade da classificação automática. Reutilizar worktree do CRM; registrar Issue/PR, testes e prévia antes de nova publicação.
