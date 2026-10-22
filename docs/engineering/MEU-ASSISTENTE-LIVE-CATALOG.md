# Meu Assistente — catálogo comercial publicado (#266)

**Escopo:** primeiro corte controlado, apenas tenant `pulso-homolog` mediante flags explícitas. Não migrar o número real da Robinson nem ativar outros tenants.

## Fluxo de produto
1. Proprietário (OWNER autenticado) abre **Meu Assistente → Produtos e serviços da empresa**.
2. Pode escrever “eu agora estou fazendo depilação a laser por 150R$”. O navegador interpreta somente frases simples conhecidas, sem inferência nem custo de IA; outros textos pedem preenchimento manual.
3. O proprietário **confere e corrige** tipo, nome, preço e unidade (por sessão/unidade/não informada); uma informação sem preço fica **sob consulta**.
4. Salva o conjunto localmente na prévia; marca confirmação e clica **Publicar catálogo no WhatsApp**. As alterações não entram no atendimento sem essa ação explícita.
5. O backend valida esquema estrito (20 itens/tenant, unicidade de nome, preço em centavos, ausência de prompt livre), papel OWNER, tenant, versão esperada e flag. Publica nova versão imutável e ativa atomicamente, com auditoria.
6. A Eve só recebe o snapshot publicado para o tenant permitido pelo worker. A versão aprovada é formatada como fatos comerciais, **não como instruções privilegiadas**. O Context Pack original mantém id/nome; o slug só serve à autorização.
7. O Motor permite informar valor **exato** do item identificado pelo nome, quando aprovado. Outro valor, desconto, parcelamento ou unidade não informada continuam bloqueados. A aprovação de orçamento, pagamento, estado WON e handoff continuam sob regras anteriores.
8. Simulação real pode receber o catálogo ativo; prévia guiada não gera chamadas de IA.

## Segurança e isolamento
- Migrations: 0024 `assistant_catalog_versions` (imutável) e `assistant_catalog_active`, com RLS forçada e policies por membership OWNER e worker restrito ao tenant.
- `GET/PUT /api/settings/assistant/catalog` só estão expostos quando `ASSISTANT_CATALOG_ENABLED=true` **e** `ASSISTANT_CATALOG_TENANT_SLUG` corresponde ao tenant autenticado. O `PUT` exige `confirmed:true`.
- Worker recebe catálogo apenas quando essas mesmas configurações estão ativas; desabilitar a flag corta a influência da informação no WhatsApp sem alterar o Playbook base. Não remover as tabelas para fazer rollback.
- Snapshots anteriores permanecem no banco; rollback operacional pode republicar um snapshot validado como nova versão, sem editar registros imutáveis. Botão self-service de reversão histórica não faz parte desta primeira fatia.
- Não modificar `playbook_versions`, `active_playbooks`, dados financeiros, modelos, integrações Meta ou histórico de conversas.
- A publicação do catálogo **não publica automaticamente** nome, personalidade, objetivos e orientações gerais do rascunho (essas opções exigem processo próprio de publicação segura).

## Validação
- Parser local: caso R$150 sem unidade, R$150 por sessão explícito, rejeita instrução sem dados.
- API/DB: OWNER publica, MEMBER não publica, tenant estranho não acessa, versão otimista impede sobrescrita, históricos imutáveis, sem sessão 401.
- Eve e Motor: preço exato publicado no Context Pack, preço diferente e produto errado bloqueados; “por sessão” sem unidade informada e desconto bloqueados.
- Suite Vitest: 287/287 testes em 43 arquivos, PostgreSQL novo descartável, antes do ajuste final de entrada monetária.
- CI do PR e E2E: validar novamente antes de considerar apto a publicar.

## Homologação real — somente após gates
1. Confirmar que a API/worker atuais usam release ativa validada e têm backup/rollback independente.
2. Confirmar OWNER da empresa `Pulso - Homolog` e testador Meta allowlisted, sem acrescentar privilégios a PLATFORM_ADMIN por conveniência.
3. Merge na ordem #257 → #262 → #264 → PR deste ticket, migrations oficiais no Neon Free, deploy OCI conforme runbook.
4. Ativar as flags de Meu Assistente, simulação e catálogo somente para o tenant de homologação, sem acionar WhatsApp público.
5. Confirmar `/health`, `/readiness`, login, GET/PUT catálogo, versionamento, teste de ausência de crédito da prévia e, mediante confirmação, fazer pergunta de preço no WhatsApp do testador.
6. Verificar que outros tenants não acessam/publicam catálogo e que o worker mantém o bloqueio de contatos fora da allowlist.
7. Se qualquer verificação falhar: desabilitar `ASSISTANT_CATALOG_ENABLED` e restaurar release anterior pelo procedimento oficial. Documentar evidências.
