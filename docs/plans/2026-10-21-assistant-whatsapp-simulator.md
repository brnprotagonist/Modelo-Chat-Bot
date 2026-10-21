# Meu Assistente — simulador WhatsApp econômico (#263)

Status: planejamento salvo em branch independente, sobre o PR #262 (não em produção).

## Objetivo e referência
Interface inspirada na imagem fornecida pelo usuário: editor de instruções à esquerda e um chat com aparência familiar de WhatsApp à direita, sem reutilizar marcas ou ativos de terceiros. O BotConversa descreve oficialmente a **Visualização** do construtor como simulador de conversa estilo WhatsApp; também recomenda testar antes de ativar um fluxo.
Fontes (21/10/2026):
- https://ajuda.botconversa.com.br/curso/dominando-automacoes/criando-meu-primeiro-fluxo
- https://ajuda.botconversa.com.br/aula/como-configurar-o-assistente-de-ia
- Imagem oficial de visualização: https://lfdfrrdzcfagillurinx.supabase.co/storage/v1/object/public/article-images/03-automacoes/criando-meu-primeiro-fluxo/passo-6.png

## Critérios da primeira fatia
1. No painel, **Meu Assistente** exibe orientações editáveis pelo OWNER e uma visualização de celular lado a lado no desktop; no mobile, empilha responsivamente.
2. Conversa de teste com bolhas, cabeçalho com nome do assistente, campo de texto, histórico separado e reinício.
3. **Prévia guiada sem IA**, 100% local: respostas determinísticas para alguns cenários comuns (saudação, orçamento, agendamento, humano), sem chamadas de rede para inferência. Rotular como prévia *ilustrativa*, não como prova de compreensão livre das instruções; perguntas desconhecidas mostram orientação explícita para teste real.
4. **Teste com IA real** opcional no simulador já existente, sujeito ao limite de 30 testes/hora por tenant e ao custo real do modelo. Depende de rascunho salvo, revision vigente, autorização OWNER e flag. Nenhuma chamada de IA ao digitar ou editar instruções.
5. Não enviar mensagens pela Meta, nem criar oportunidades, editar dados financeiros, gravar conversas comerciais, alterar Playbook publicado ou cobrar plano novo.
6. Não duplicar o motor: reaproveitar `AssistantSimulator`/endpoint e as permissões da issue #261.
7. Testar ambos os modos, mudança de revision/sessão, e ergonomia mobile e desktop. Qualquer erro deve manter texto do usuário.

## Limites e economia
- Sem IA não se reproduz com fidelidade o comportamento de um LLM arbitrário. O modo gratuito é demonstração de interface/roteiro, não validação de cumprimento de instruções complexas.
- Modelo local de IA poderia eliminar cobrança por token, mas consome CPU/GPU, manutenção e energia. Não provisionar isso neste ticket sem medição de custo/qualidade e autorização.
- Alterações de instruções permanecem no **rascunho**, não passam para o bot real. Publicação e rollback versionados são trabalho posterior (T3 de #244).
- Sem novas dependências, banco ou endpoints para modo guiado.

## Entregas verificáveis
Commit/PR draft dependente de #262, checks de TypeScript, lint, build, testes e, se viável, E2E isolado. Sem merge em branch compartilhada ou deploy sem autorização.

## Resultado desta implementação (21/10/2026)
- Editor OWNER e chat no mesmo workspace; layout adaptado para mobile.
- Modo gratuito usa apenas `guidedAssistantReply` no navegador, sem chamadas a IA ou Meta; mostra aviso de que e ilustrativo.
- Modo IA continua restrito ao draft salvo e ao endpoint existente; desativa quando o formulario diverge da revisao salva.
- Verificacoes locais: 7/7 testes Web e 34/34 testes focados de API, build Web, typecheck Web/API, ESLint, Prettier e preflight verdes.
- E2E Playwright: cenarios atualizados para os dois modos, mas execucao isolada pendente porque as portas 3001 e 5173 pertencem a processos locais preexistentes. Nenhum processo existente foi interrompido.
- Sem alteracao de banco, conexao Meta, Playbook ativo ou producao.
