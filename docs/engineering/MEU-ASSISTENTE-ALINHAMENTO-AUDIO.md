# Meu Assistente — áudio e configuração coerente

Solicitação do proprietário em 28/10/2026, continuação da Issue #280 / PR #281.

## Problemas observados

1. Gravações feitas pelo microfone do painel recebem “Não foi possível validar este áudio” antes da transcrição. A gravação é descartada pela interface após a falha. O proprietário confirmou que os arquivos foram gravados no próprio painel.
2. A conversa confirma consultoria de R$ 150 por unidade e treinamento de R$ 550 por curso completo de três dias, mas o teste ignora esses dados e pede orçamento humano.
3. A conversão da conversa para o rascunho salva somente identidade, objetivo e algumas orientações. Negócio e itens propostos ficam fora dele. O simulador usa o catálogo publicado anteriormente, enquanto o perfil e o catálogo são publicados de forma independente.

## Critérios de aceite

- Capturar áudio, normalizar localmente para PCM mono de 16 kHz e validar duração/tamanho no servidor antes de uma única transcrição. O limite de dois minutos cabe abaixo dos 4 MB existentes.
- Preservar a gravação temporariamente nesta tela em caso de erro, com reprodução, download e retry somente por ação explícita. Não enviar automaticamente a transcrição à configuradora. Transcrição longa deve ficar integralmente editável, sem corte silencioso; o envio continua limitado e validado.
- Não registrar áudio, transcrição ou credenciais nos logs. Registrar somente motivo técnico de rejeição, formato e quantidade de bytes para diagnóstico.
- Salvar a configuração completa em um snapshot versionado do rascunho: negócio, política comercial, serviços, preços, base de cobrança, escopo, duração, coleta e limites. Edições manuais precisam ser preservadas.
- O teste deve consumir exatamente o snapshot salvo, identificado como proposta de teste, sem autorizar preços de produção. Consultoria de R$ 150 e curso de R$ 550 por três dias precisam chegar à IA e ao validador de preço.
- Uma publicação confirmada pelo OWNER deve ativar perfil e catálogo do mesmo snapshot em uma transação. Rollback recupera o conjunto. O worker do WhatsApp deve usar o snapshot publicado e a mesma montagem de contexto do teste, preservadas as diferenças de canal e as ações externas proibidas no simulador.
- O catálogo no studio deve editar o rascunho; evitar uma segunda publicação independente que deixe perfil e preços divergentes. Compatibilidade dos dados antigos e fronteiras de permissão/revisão permanecem.
- A interface distingue conversa/proposta, rascunho salvo e configuração publicada. Não afirmar “cadastrei/publicado” quando só houver extração da IA.
- Reutilizar o runtime e o modelo comercial atuais. Luna somente na configuradora. Sem Astra, novas IAs de resumo, retries automáticos ou múltiplas chamadas por teste.

## Provas planejadas

1. Microfone do navegador real com mídia sintética no Brave; áudio resultante aceito pela API. PCM, limites, retry explícito, texto longo e troca de sessão cobertos.
2. Antes de publicar: o teste vê o snapshot salvo e o WhatsApp mantém a versão anterior. Depois da confirmação OWNER: o worker recebe o mesmo negócio, catálogo e regras. Conferir rollback, concorrência, tenant isolation e negação de preço fora das fontes válidas.
3. Smoke real limitado de transcrição em português e teste comercial com dados sintéticos, sem mensagens de WhatsApp ou mudanças comerciais reais.
4. Revisão independente, testes/evals/CI e backup restaurado antes do rollout autorizado.

## Evidência inicial de áudio

Uma gravação sintética curta do Brave em WebM foi aceita, mas a reprodução com fala portuguesa de aproximadamente 13 segundos falhou com `invalid_webm_depth`. Causa confirmada: Clusters WebM consecutivos com tamanho desconhecido eram interpretados como containers aninhados. A correção termina o Cluster no limite do próximo irmão, sem reduzir a proteção contra aninhamento realmente excessivo.

A mesma gravação passou após a correção: WebM de 13,501 s e 207.881 bytes, normalizado no Brave em WAV de 13,44 s e 430.124 bytes. A diferença vem da reserva conservadora de quadros do parser de contêiner versus duração das amostras decodificadas; não se usa a duração informada pelo cliente como fronteira de segurança. Testes estruturais reproduziram a falha antes da correção e passam depois, preservando o limite de duração e a proteção de profundidade.

## Validação da candidata em 28/10/2026

- 343 testes em 49 arquivos passaram; 32 testes de navegador passaram no Brave com banco limpo e sem retries.
- Tipos, lint, preflight e `git diff --check` aprovados. Uma falha de tipo no novo teste foi corrigida e a checagem da API foi repetida com sucesso.
- Smoke real isolado aprovado com exatamente três chamadas: uma transcrição, uma configuração Luna e uma resposta comercial. A fala sintética foi transcrita como consultoria de R$ 150 por unidade e treinamento de R$ 550 por curso completo de três dias. Luna extraiu esses valores e o atendimento respondeu R$ 550 pelo curso completo de três dias. Nenhuma escrita no banco ou mensagem externa nesse smoke.
- A descrição livre do serviço permanece em dados estruturados, sem ser interpolada no texto de instruções do Playbook. A regressão está coberta.
- O teste e o WhatsApp compartilham o snapshot e o montador de contexto; isso garante os mesmos dados e regras, não identidade literal das respostas geradas. O teste mantém isolamento de ações externas.
- CI integral aprovada: 343 testes, 37 evals e 71 E2E (70 diretos, um retry no teste preexistente de rolagem). Publicação autorizada concluída às 17h12 de Brasília; serviços ativos e quatro endpoints internos HTTP 200. Revisão e limites registrados no [relatório operacional](../audits/2026-10-28-assistant-alignment-production.md).
