# Prontidão de entrega ao Daniel — 28/09/2026

## Objetivo

Registrar o menor conjunto restante para entregar o primeiro produto da Pulso ao Daniel Prado no piloto Robinson & Robinson, reconciliando o gate oficial (#80), o rollout do tenant real (#143), a auditoria comercial (#201) e as issues concluídas desde 26/09.

## Estado já comprovado

- Product Definition Gate aprovado.
- Playbook Robinson & Robinson v0.4 aprovado pelo proprietário.
- Runtime atual em OCI gratuita + Cloudflare Tunnel, Neon e Cloudflare Pages.
- Eve 0.64.0 em modo econômico com `deepseek/deepseek-v4.1-flash`.
- API pública responde `/health` e `/readiness` com HTTP 200 em 28/09/2026.
- Os dois bloqueadores técnicos P0 da auditoria #201 sobre preview de mídia e falha final de entrega Meta foram tratados pelas issues #203, #204, #207 e #209, todas fechadas em 26/09.
- A issue #224 foi fechada em 28/09 com correção de rolagem inicial da conversa e verificação de pagamento por imagem. O merge está em `f910a4f`; a publicação dessa versão no ambiente canônico ainda precisa ser confirmada após a reautenticação de deploy.

## Bloqueadores reais antes do número comercial da Robinson

1. **Fechar o gate de release/testes atual.**
   - resolver #177 (fixtures DB-backed antigas rejeitadas pelos guardrails atuais);
   - resolver #178 (3 falhas Playwright: alvo de 44px e dois fetches E2E apontando para a SPA);
   - concluir #176 como fallback oficial, reproduzível e zero-custo quando GitHub Actions não iniciar por quota/billing.

2. **Eliminar o risco de mídia intermediária perdida (#166).**
   - a Robinson depende de fotos durante orçamento; uma mídia recebida durante geração em voo não pode ficar `PENDING` indefinidamente.

3. **Publicar e validar a release candidata.**
   - confirmar o deploy da #224 no painel/backend canônicos;
   - rodar health/readiness, login e smoke reduzido pós-deploy.

4. **Provar Daniel como operador OWNER.**
   - convite real + aceite no celular;
   - login e recuperação de acesso;
   - receber alerta real;
   - aprovar orçamento;
   - assumir/devolver conversa e entender retorno de 15 minutos;
   - confirmar pagamento;
   - conhecer contingência e suporte.

5. **Fechar provedores e ativos reais.**
   - WABA/número de produção legítimos e saudáveis;
   - template Meta de utilidade e destinatários internos;
   - `pnpm onboarding:check smoke` verde com worker pausado;
   - recuperação de Meta, Neon, Cloudflare/OCI e AI Gateway registrada fora do GitHub.

6. **Executar mídia e fluxo comercial completo em ambiente controlado.**
   - imagem e documento fim a fim + lifecycle de retenção da mídia bruta;
   - descoberta -> orçamento humano -> proposta aprovada -> comprovante -> confirmação humana -> `WON` -> Cliente -> `HUMAN_ACTIVE`;
   - provar idempotência / exatamente uma vez onde aplicável.

7. **Fechar operação, privacidade e custo.**
   - URL/aviso de privacidade final;
   - responsável por acesso/correção/exclusão;
   - procedimento de interrupção/retomada;
   - registrar custo e qualidade observados do smoke;
   - confirmar zero falhas críticas conhecidas e decidir estado final do worker.

8. **Ativar o tenant real (#143) somente no último passo.**
   - tenant, número Meta e Playbook corretos;
   - Playbook versionado/imutável;
   - Context Pack apenas com fontes aprovadas;
   - Core/Client Evals e isolamento entre tenants verdes no candidato;
   - registrar SHA, Playbook, modelo e evidências;
   - obter autorização explícita separada para conectar o número real e iniciar o piloto.

## Não bloqueadores para o primeiro produto

- CNPJ da Robinson permanece adiado.
- Resend/envio automático de convite por e-mail não é requisito do go-live.
- billing SaaS, onboarding self-service, campanhas, app mobile, CRM genérico, multiagentes e integração bancária automática continuam fora do MVP.
- A auditoria #201 já classificou #134–#138 como reconciliação/hardening, não cinco implementações completas obrigatórias para Daniel.
- #132 é preparação para futura comparação de modelos, não condição do piloto atual.
- #133 preserva equivalência e seam de avaliação para comparações futuras; não muda o comportamento de produção requerido para a entrega atual.

## Ordem recomendada

1. finalizar #176/#177/#178 e corrigir #166;
2. concluir autenticação de deploy e publicar a release candidata com #224;
3. executar convite/login/recuperação do Daniel;
4. configurar alerta Meta e ativos de produção;
5. rodar o smoke comercial + mídia completo;
6. revisar custo, privacidade, contingência e falhas críticas;
7. treinar Daniel;
8. pedir autorização final de cutover;
9. executar #143 e iniciar piloto limitado com revisão diária das primeiras conversas.
