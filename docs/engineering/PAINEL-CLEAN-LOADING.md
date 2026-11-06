# Painel objetivo e carregamento por tela

Issue #294. Continuação da interface clara publicada na #291. Pedido: retirar Oportunidades, mover Configurações para engrenagem ao lado da empresa, reduzir textos repetidos e melhorar carregamento.

## Diagnóstico e mudança
O efeito global dependia de page e fazia cinco consultas em cada navegação: conversas, pendências, oportunidades, diretório comercial e configurações. O histórico selecionado também era atualizado fora de Hoje/Conversas. CRM e Assistente eram incluídos estaticamente no JavaScript inicial.

A nova jornada mantém Hoje, Conversas, Clientes, CRM, Meu Assistente e Métricas. Configurações fica no cabeçalho, com rótulo acessível e alvo de toque. A tela autônoma de Oportunidades e seu resumo duplicado foram retirados; os dados comerciais e endpoints do CRM continuam preservados.

O cabeçalho mostra a empresa uma vez. Faixas de proprietário da própria empresa e sincronização saudável foram removidas. Avisos de erro e de suporte a outra empresa continuam. O retorno à administração permanece acessível na própria empresa do fundador.

Consultas agora acompanham a tela. Hoje/Conversas usam conversas e pendências; Clientes usa seu histórico; as demais telas usam suas APIs próprias. Estado de conexão é carregado por sessão. Requisições de coleções e histórico em telas abandonadas são canceladas. As guardas de contexto e geração da sessão permanecem.

CRM, Assistente e Configurações são módulos sob demanda, via React.lazy/Suspense. Nenhuma biblioteca nova, cache de autenticação ou mudança de backend.

## Evidência local
Três testes falharam antes da mudança: cabeçalho redundante, cinco consultas gerais ao abrir CRM e consulta de oportunidades/clientes no atendimento inicial. Após a mudança, sete cenários de navegador passaram, incluindo menu, engrenagem, carregamento por tela, movimento reduzido e scroll mobile. Onze testes unitários do frontend, tipagem e lint passaram.

JavaScript de entrada: 358,34 KB → 252,11 KB, cerca de 30% menor. Gzip: 104,12 KB → 76,06 KB, cerca de 27% menor. O código das três áreas continua disponível em chunks separados. No teste de navegação CRM, cinco consultas gerais → zero; as APIs próprias do CRM continuam sendo consultadas.

Esses números não representam medição de latência do banco ou de autenticação. A leitura pública inicial de /api/me levou aproximadamente 2,35 s na observação desta sessão. O trabalho reduz payload e consultas redundantes, sem prometer eliminar o tempo de rede/banco.

## Validação final
CI, revisão e publicação serão registrados após conclusão. Testes de navegação legados acompanham a remoção explícita da tela de Oportunidades; testes de regras de negócio, isolamento e permissões permanecem.

Revisão independente tentada nesta entrega: indisponível por HTTP 429 no Codex Native2. Nenhum parecer independente aprovado. A revisão do autor e os testes de isolamento/sessão permanecem necessários.

## Ajustes encontrados pelo CI
A execução inicial aprovou banco, avaliações e recuperação, mas identificou uma regra antiga do estúdio que ocultava todo o cabeçalho; isso escondia a engrenagem e o retorno administrativo. A regra foi removida. Dois cenários locais reproduziram primeiro o problema do cabeçalho e a ausência de detecção de sessão expirada em telas sem coleções globais.

A sessão agora é revalidada por /api/me ao voltar à aba, com guarda de geração e descarte de resposta antiga, sem refazer consultas comerciais de telas alheias. Nove testes locais de navegador passaram após as correções. A expectativa de um texto de baseline explicitamente removido foi atualizada para sua ausência.

Publicação concluída e conferida. Resultado final: 365 testes, 37 avaliações e 88 cenários de navegador aprovados. Auditoria em ../audits/2026-11-06-painel-clean-production.md.
