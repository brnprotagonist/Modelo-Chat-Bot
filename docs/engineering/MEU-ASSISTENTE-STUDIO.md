# Meu Assistente — versão visual aprovada

O proprietário aprovou em 27/10/2026 a referência `images/meu-assistente-studio-v1.png`, criada nesta conversa. Esta entrega reorganiza o fluxo existente da Issue #276, sem novo serviço de IA ou catálogo paralelo.

## Comportamento esperado

- Abrir Meu Assistente entra diretamente na conversa, com o bloco inicial de informações essenciais da empresa visível desde o início. Coletar atividade, produtos/serviços/público, objetivo, política de preços, dados do cliente e encaminhamento/limites antes da personalização. Respostas desconhecidas ficam explicitamente pendentes; não se inventam dados nem se impede um rascunho incompleto.
- Depois, personalizar nome e tom do assistente. Mostrar as etapas Empresa, Personalização e Revisão.
- Tela principal clara e enxuta: chat à esquerda, prévia ao vivo à direita, sem formulário ou catálogo espalhado abaixo. No mobile, alternar entre conversa e prévia sem overflow.
- Adicionar serviço abre o catálogo existente em painel lateral. Dados da empresa abre o resumo. Mais ajustes contém o editor manual, orientações e detalhes de uso. Revisar e publicar mantém a revisão, confirmação OWNER e fluxos de histórico/rollback existentes.
- Mensagem enviada aparece imediatamente, com indicador de resposta e rolagem da conversa. Falhas/conflitos preservam o texto e não causam retry automático. Respeitar redução de movimento.
- A prévia determinística atualiza os dados locais sem nova chamada paga; teste com IA segue separado, limitado e dependente do rascunho salvo. Não apresentar a prévia como execução de instruções livres ou como atendimento já publicado.
- Instrumentar e medir autenticação, banco e provedor para otimizar latência sem remover revalidação OWNER/RLS, quotas, leases ou persistência. Não prometer tempo fixo nem disparar inferência por polling.

## Preservação

Luna somente na configuradora; modelo da Eve, Meta, Playbook, preços aprovados e atendimento ativo preservados. Não alterar números de WhatsApp, permissões ou dados comerciais no teste. Reutilizar as animações e os componentes existentes, sem dependência visual nova.

## Validação

Testar bloco inicial e transição de etapa, proposta retomada, envio imediato com resposta atrasada, erros e conflito, áudio editável, drawers com teclado/escape/foco, catálogo/publicação/histórico existentes, desktop/mobile e redução de movimento. Comparar captura do navegador com a referência e registrar medições reais separadas dos tempos de fixtures.

## Evidências de implementação — Issue #280

- Referência aprovada: [primeira versão](images/meu-assistente-studio-v1.png).
- Navegador real: [desktop](images/meu-assistente-studio-desktop.png) e [mobile](images/meu-assistente-studio-mobile.png).
- Bateria completa de unidade: 318 testes em 46 arquivos, PostgreSQL descartável. Após a última correção de retomada/progressão: 26 testes focados aprovados, incluindo um cenário adicional.
- Evals: 10 Core + 27 Client aprovados. Sem mudança de modelo/runtime da Eve.
- Typecheck, lint, formatação, preflight e compilação Python aprovados.
- Revisões independentes de interface e backend: preservação de edições manuais (incluindo sugestões), foco entre drawers, prévia gratuita após conflito no teste pago, defaults em sessões antigas e tempos em falhas corrigidos.

### Latência medida

O benchmark `scripts/benchmark-assistant-principal.ts` compara as quatro consultas anteriores com a função real `setTenantPrincipal`. Executado da OCI para o Neon em transações `READ ONLY`, com aquecimento e sete pares intercalados: mediana de 575,5 ms para quatro consultas e 144,0 ms para a consulta agrupada. Verifica os quatro valores de contexto. Isso mede somente a preparação do principal, não a resposta total da IA. O benchmark requer ativação explícita e não imprime credenciais.

O provedor recebe as seis mensagens recentes mais a configuração estruturada completa. Uma chamada, raciocínio baixo, timeout de 30 segundos e nenhum retry automático. Orçamento normal de saída de 2.500 tokens, ampliado conforme o tamanho da configuração até 8.000 para reduzir truncamento em sessões longas. Quotas e reserva financeira conservadora permanecem no backend.

### Limites conhecidos

A extração dos grupos respondidos, inclusive respostas explicitamente pendentes, é semântica e depende do modelo. Esses metadados controlam apenas a etapa visual; não aprovam preços, publicação ou ações comerciais. A proposta continua sujeita à revisão humana. Nenhum teste com fixture demonstra disponibilidade ou latência garantidas do provedor real.

A suíte completa de navegador final passou com 65 cenários: 64 direto e um após retry no teste preexistente de rolagem do painel (`panel.spec.ts:217`, asserção na linha 271). O roteiro novo do simulador foi corrigido para navegar de Hoje a Meu Assistente depois de recarregar; a falha era do teste, que procurava o simulador na página Hoje. Os novos cenários passaram sem retry.

Auditoria final: 0 vulnerabilidades altas/críticas, 7 moderadas e 5 baixas. Atualização focada de `brace-expansion` para 5.0.11 elimina dois novos alertas altos na cadeia do lint; lint e instalação congelada aprovados após o ajuste.

Publicação autorizada concluída e verificada no painel canônico; [registro operacional e smoke real](../audits/2026-10-27-assistant-studio-production.md). O PR permanece aberto, sem merge.
