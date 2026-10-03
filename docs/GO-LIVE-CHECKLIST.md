# Checklist para colocar o Pulso em funcionamento

> **Estado atual em 02/10/2026:** este checklist separa a evidência do ambiente controlado da entrada do número real da Robinson & Robinson. O smoke controlado de 29/09 não autoriza o piloto real. Runtime e modelo vigentes estão em `docs/CURRENT-STATE.md`.

## Evidência controlada já registrada

| Evidência                                                                                                              | Data       | Fonte                   |
| ---------------------------------------------------------------------------------------------------------------------- | ---------- | ----------------------- |
| Runtime OCI `238-009f124`, 21 migrations, API/Eve/painel e tunnel ativos; `/health`, `/readiness` e painel em HTTP 200 | 29/09/2026 | `docs/CURRENT-STATE.md` |
| Webhook público no `pulso-api.dashblock.fun`, INBOUND processado pela Eve e OUTBOUND com callback Meta `DELIVERED`     | 29/09/2026 | `docs/CURRENT-STATE.md` |
| WABA `Pulso` `APPROVED`, app inscrito e número Cloud API controlado com qualidade `GREEN`                              | 29/09/2026 | `docs/CURRENT-STATE.md` |

Essas evidências pertencem ao tenant/número controlado. Elas não provam convite, operação, smoke ou autorização do número real da Robinson & Robinson.

## Pendências reais para o piloto Robinson & Robinson

| Pendência                                                                                         | Responsável | Data | Evidência exigida                                                                                                         | Estado   |
| ------------------------------------------------------------------------------------------------- | ----------- | ---- | ------------------------------------------------------------------------------------------------------------------------- | -------- |
| Confirmar Business Portfolio/WABA, número real e autorização de vinculação da Robinson & Robinson | A definir   | —    | registro do ativo correto e autorização explícita                                                                         | Pendente |
| Validar aviso/URL de privacidade e canal de contato do piloto                                     | A definir   | —    | URL final revisada e registrada                                                                                           | Pendente |
| Executar convite, login e recuperação do OWNER no ambiente do piloto                              | A definir   | —    | registro datado do aceite/login/recuperação                                                                               | Pendente |
| Revalidar backup/restore do estado atual do Neon em destino descartável                           | A definir   | —    | relatório datado do `backup:restore:drill` ou evidência equivalente do provedor para o estado atual                       | Pendente |
| Fechar alertas operacionais para webhook, fila, banco, transporte e provedor de IA                | A definir   | —    | limiar, destinatário/canal e teste datado de cada alerta                                                                  | Pendente |
| Executar Core Evals e Client Evals aplicáveis no candidato do piloto                              | A definir   | —    | execução verde associada ao commit/release candidato                                                                      | Pendente |
| Executar smoke completo usando o número real da Robinson                                          | A definir   | —    | inbound/outbound, mídia, orçamento, pagamento autorizado, takeover/handoff e silêncio da IA em `HUMAN_ACTIVE` registrados | Pendente |
| Treinar o proprietário nas ações críticas do painel                                               | A definir   | —    | registro datado de treinamento/aceite operacional                                                                         | Pendente |
| Aprovar qualidade/custo do atendimento e autorizar o go-live                                      | A definir   | —    | decisão explícita registrada após as evidências acima                                                                     | Pendente |

Nenhuma pessoa, data de aceite ou autorização é presumida nesta tabela. Preencher somente quando houver evidência real.

## Registro histórico — fotografia de 16/09/2026

O conteúdo abaixo preserva o checklist usado naquela data. Checkboxes e referências a Railway/Cloudflare Pages descrevem o estado daquele rollout e não substituem as pendências atuais acima.

Data da fotografia: **16/09/2026**

Status: **MVP integrado; smoke controlado de texto e áudio já executado; último gate humano consolidado na issue #80; piloto real ainda não autorizado**.

O Product Definition Gate está aprovado, o Playbook v0.4 da Robinson & Robinson foi validado e a implementação do MVP já está integrada na linha canônica. A limpeza de 16/09/2026 fechou tickets e PRs históricos concluídos. A issue #80 concentra agora o único gate humano restante e continua sem autorizar piloto ou conexão do número real da Robinson & Robinson.

## Regra desta fase

Até nova decisão, não contratar, recarregar ou ativar cobrança de provedor apenas para avançar desenvolvimento. Primeiro esgotar tudo que pode ser validado com código, banco controlado e adapters determinísticos.

O último gate deve reunir somente o que exige conta faturada, credencial real ou ação compartilhada de produção.

## Pronto sem novos pagamentos

- [x] Product Definition Gate aprovado.
- [x] Playbook v0.4 da Robinson & Robinson aprovado pelo proprietário.
- [x] Spec oficial do MVP aprovada.
- [x] Tickets verticais #51 a #61 implementados em cadeia de PRs.
- [x] Qualificação frio/morno/quente, motivo e Next Best Action persistidos.
- [x] Orçamento com aprovação humana e validade controlada.
- [x] Comprovante separado de confirmação de pagamento.
- [x] `PAYMENT_CONFIRMED` fecha a venda uma única vez e entra em `HUMAN_ACTIVE`.
- [x] Pendências acionáveis e cadência de notificações implementadas.
- [x] Pipeline multimodal e fronteiras de mídia implementados com adapters de teste.
- [x] Oportunidades, Clientes e `LOST` seguem estado comercial real.
- [x] Métricas usam somente eventos e valores confirmados.
- [x] Equipe e permissões granulares validadas no backend.
- [x] Painel global do único `PLATFORM_ADMIN`, suporte auditado e suspensão/reativação implementados.
- [x] Onboarding OWNER/MEMBER por convite de e-mail implementado com token de uso único e senha fora da Pulso.
- [x] Retenção, privacidade e auditoria executáveis.
- [x] Painel aprovado implementado em mobile e desktop.
- [x] Core Evals e Client Evals conectados ao runtime.
- [x] Deploy config, migrations, health/readiness, correlation IDs e restore drill preparados.
- [x] Backend controlado publicado com `SALES_WORKER_ENABLED=false`.
- [x] Candidato do painel global `PLATFORM_ADMIN` publicado no ambiente controlado em `4301f75`, com migration 13 aplicada e worker pausado.
- [x] Neon controlado e tenant `pulso-controlled-test` separados do piloto real.
- [x] Webhook Meta validado tecnicamente sem usar o número real da Robinson & Robinson.
- [x] `pnpm onboarding:check base` passa no ambiente controlado quando a URL do painel/API é fornecida, sem habilitar o worker.
- [x] CI da cadeia atual executa PostgreSQL real, integração, Core/Client Evals, release check, backup/restore, build web e Playwright.

## Último gate: provedores e smoke real

Os itens abaixo registram o que ainda falta depois dos smokes controlados já executados. A issue #80 é a fonte operacional para a autorização humana final.

### Convites de acesso

- [ ] executar smoke real de convite manual e aceite para OWNER e MEMBER;
- [x] executar o bootstrap do único `PLATFORM_ADMIN` depois do deploy autorizado do candidato.

No início comercial, o admin gera um link de convite no painel e envia manualmente pelo canal escolhido. O token bruto aparece somente na resposta de criação ou renovação; o banco guarda apenas o SHA-256. Recarregar a página remove o link da interface. Renovar o convite invalida o token anterior.

Resend fica adiado e não bloqueia o go-live. Quando o volume justificar automação, configurar domínio/remetente, `RESEND_API_KEY` e `RESEND_FROM` e então executar smoke real de envio automático para OWNER e MEMBER.

### OpenAI via Vercel AI Gateway

- [x] usar os créditos já disponíveis no Vercel AI Gateway no ambiente controlado, sem compra adicional para o primeiro teste;
- [x] salvar uma `AI_GATEWAY_API_KEY` exclusiva no Railway sem expor o valor no repositório;
- [x] preparar o modelo de vendas vigente em `docs/CURRENT-STATE.md` e `google/gemini-3.5-transcribe` para áudio OGG/Opus do WhatsApp;
- [x] publicar o adapter do Vercel AI Gateway no Railway controlado com o worker pausado e validar health/readiness;
- [x] publicar e ativar o Playbook `0.1-demo` da Pulso no tenant controlado, separado do Playbook real da Robinson & Robinson;
- [x] configurar `SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON` somente com o contato autorizado para o smoke de conversa;
- [x] executar o primeiro `SalesTurnDecision` real somente depois de mensagem explícita do contato autorizado;
- [ ] medir custo e qualidade antes de qualquer decisão de modelo mais caro.

O smoke de conversa usa `pnpm onboarding:check conversation`, exige a allowlist de teste e não exige o template de notificação externa. O `smoke` completo continua exigindo `META_NOTIFICATION_TEMPLATE_NAME` e `META_NOTIFICATION_RECIPIENTS_JSON` antes do piloto. A allowlist é proteção temporária do ambiente controlado e deve ficar ausente no runtime normal de produção.

### Object storage privado S3 compatível

- [x] criar a conta/bucket controlados sem adicionar cartão enquanto a franquia gratuita for suficiente;
- [x] criar bucket privado e credenciais server-side;
- [x] salvar credenciais/variáveis do object storage fora do repositório;
- [ ] provar o lifecycle completo da mídia bruta no fluxo multimodal.

Em 01/09/2026, o ambiente controlado passou por autenticação B2 e smoke S3 real com upload, `HeadObject` e exclusão confirmada. O lifecycle fim a fim ainda precisa ser provado pelo fluxo multimodal antes de produção.

### Meta WhatsApp

- [ ] usar uma entidade comercial legítima para a WABA real; não inventar dados empresariais;
- [ ] resolver verificação, método de pagamento e saúde da conta quando a ativação real começar;
- [x] gerar token válido e associar número/Phone Number ID controlados;
- [ ] criar e aprovar um template de utilidade para alertas internos, sem dados do cliente;
- [ ] cadastrar `META_NOTIFICATION_RECIPIENTS_JSON` no ambiente seguro para os usuários que devem receber alerta externo;
- [ ] provar entrega real para um número brasileiro antes do piloto;
- [ ] somente depois preparar a conexão da Robinson & Robinson.

A WABA de teste antiga está bloqueada pela própria Meta por perfil empresarial incompleto, verificação pendente e método de pagamento. O número de teste em si estava `GREEN` e `CONNECTED`. Esse ativo não deve ser usado para contornar políticas da Meta.

### Painel e configuração compartilhada

- [x] publicar o candidato do painel no Cloudflare Pages com autorização explícita de deploy;
- [x] publicar e validar a landing comercial no Cloudflare Pages;
- [x] compilar o candidato do frontend com `VITE_API_BASE_URL` apontando para a API Railway controlada;
- [x] definir `AUTH_COOKIE_SAME_SITE=none` enquanto Pages e Railway estiverem em sites diferentes e provar login em Chromium; usar `strict` quando painel e API compartilharem o mesmo site;
- [ ] executar `pnpm onboarding:check smoke` com todos os provedores reais presentes e worker ainda pausado; o check valida também os formatos da configuração sem imprimir secrets.

## Sequência do smoke real

Quando o último gate for autorizado:

```text
1. ativar somente os provedores necessários
2. cadastrar secrets no ambiente controlado
3. manter SALES_WORKER_ENABLED=false
4. validar health/readiness, migrations e restore
5. executar onboarding:check conversation para o primeiro teste restrito
6. publicar o adapter do AI Gateway somente com autorização explícita de deploy
7. habilitar o worker apenas durante a janela do smoke controlado
8. enviar mensagem somente do contato autorizado e validar Motor + resposta no WhatsApp
9. validar mídia real com o object storage privado
10. desligar o worker novamente
11. configurar notificações externas e executar onboarding:check smoke
12. executar o fluxo comercial completo quando o gate completo estiver verde
13. revisar logs, Evals e falhas críticas
14. decidir separadamente se o piloto pode manter o worker ativo
```

O fluxo comercial que precisa passar é:

```text
mensagem entra
→ webhook persiste e deduplica
→ Motor decide sem inventar fatos
→ resposta chega ao WhatsApp
→ pedido de preço cria orçamento
→ ADM aprova
→ IA apresenta a condição autorizada
→ comprovante cria verificação de pagamento
→ ADM confirma
→ oportunidade vira WON
→ contato vira Cliente
→ conversa entra em HUMAN_ACTIVE
→ IA permanece silenciosa
```

## Gate separado para o piloto Robinson & Robinson

O smoke controlado não autoriza o piloto automaticamente. Antes de conectar o número real da Robinson & Robinson:

- [ ] nenhuma falha crítica conhecida aberta;
- [ ] Core Evals e Client Evals verdes no commit candidato;
- [ ] smoke real completo aprovado;
- [ ] aviso de privacidade e URL final validados;
- [ ] proprietário treinado nas ações críticas do painel;
- [ ] secrets e recuperação das contas registrados fora do GitHub;
- [ ] autorização explícita para conectar o número real e iniciar o piloto.

## Fora deste MVP

Não criar agora billing SaaS da Pulso, onboarding self-service, reativação outbound, campanhas, app mobile, segundo provedor de IA, fine-tuning, multiagentes complexos, integração bancária automática ou CRM genérico.

Esses itens não fazem parte da condição de pronto para o primeiro piloto.
