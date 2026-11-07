# Revisão independente da auditoria

Escopo: issue299, base36389b0, implementaçãof21e16f, PR300. Responsável principal reteve diagnóstico, implementação e decisões. Auxiliares fizeram revisão estática delimitada e não alteraram o computador, código ou produção.

## Padrões e qualidade — Wegener

Achados iniciais confirmados:
- P1: “Recebemos seu Pix” escapava da rejeição de confirmação de pagamento.
- P2: “A entrega será na sexta-feira” escapava da rejeição de prazo.
- P2: LIMIT antes de adiarSENDING podia bloquear contatos posteriores na retenção.

Resposta: regressões reproduzidas, detector monetário compartilhado também no restante após preço autorizado, verbos/prazos/disponibilidade cobertos e seleção excluiSENDING antes doLIMIT. Lote1 com contato antigoSENDING e posterior elegível passou. Leitura global de jobs foi adicionada ao lifecycle; escritas permanecem tenant+erase-only.

Ressalvas posteriores:
- Visibilidade de conversations: hipótese refutada pela política conversations_lifecycle_read já existente na migration0012. Ainda assim foi incluído teste com NOBYPASSRLS, dois tenants e batch1, aprovado.
- GUC não é autorização de usuárioSQL: qualificado como modelo de backend confiável. Identidade e SQL não são expostos ao usuário final; workers globais já existiam. Separar pools/roles porworker permanece defesa adicional, sem exploração ou necessidade de redesign demonstrada.

Parecer auxiliar final: nenhum achado crítico/bloqueante confirmado pelas evidências fornecidas; encerrar revisão estática e manter suíte completa como gate. A implementação exata da última policy outbound foi enviada ao segundo revisor.

## Aderência ao escopo — Harvey

Hipóteses iniciais:
- Worker poderia enviar após exclusão.
- CRM com decisão carregada poderia reaplicar dados após exclusão.
- Faltavam formulações comerciais, validação do hosting publicado e preservação de callbacks.

Resposta:
- beginSalesSend e exclusão usam lock da conversa; AI_ACTIVE, geração,decision_generation eclaim_token impedem envio novo com decisão antiga. EnvioSENDING impede a exclusão. Hipótese de corrida refutada.
- CRM e exclusão usam a mesma chaveadvisory crm:tenant. SeCRM concluir antes, a exclusão limpa depois; seexclusão concluir antes, nãoháeventoPENDING elegível. Hipótese refutada.
- Casos comerciais ampliados e testados; cabeçalhos de produção explicitamente pendentes de deploy; callbacks ficam sob E2E completo doCI, sem declarar homologação por dois testes de navegação.

Risco residual concreto: envio indefinidamenteSENDING/UNCERTAIN exige investigação do provedor/recuperação antes de excluir ou reenviar. Não afirmar duplicação segura sem reconciliar entrega externa.

Parecer final sobre migration0034 e runtime-role.ts exatos: nenhum novo risco comprovável ou bloqueador; políticas correspondem às necessidades dos workers confiáveis; credencial e cabeçalhos reais de produção continuam pendentes.

## Verificação do responsável

O responsável confirmou os achados reproduzidos e refutou as hipóteses com código e testes.400/400 testes completos semskips no ambiente isolado corrigido; teste restrito adicional7/7. Revisores receberam esses resultados, não executaram a suíte independentemente. CI noGitHub fornece a execução em checkoutlimpo e os resultados deevals,restore,E2E.

A revisão é amostrada e não certifica ausência de defeitos. Erros inicialmente apontados e depois refutados foram mantidos neste registro para impedir que reapareçam como fatos no relatório.
