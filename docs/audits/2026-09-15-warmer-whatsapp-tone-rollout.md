# Warmer WhatsApp tone rollout — 15/09/2026

Status: publicado no backend canônico e no Playbook ativo do Pulso Demo.

## Feedback real

Em conversa de teste no WhatsApp, a Pulso respondeu de forma correta, porém fria e técnica. Exemplos observados incluíram `triagem inicial`, `orienta o próximo passo`, `encaminha o atendimento`, `contexto do cliente` e `sem inventar diagnóstico`.

O objetivo aprovado foi manter respostas curtas, mas com mais simpatia, proximidade e qualidade percebida. Dúvidas, medo, frustração e objeções devem receber uma reação humana curta antes da explicação quando isso fizer sentido.

## Alteração

A PR `#118` adicionou regras globais de calor humano ao Motor, suavização determinística das expressões frias observadas, regressões baseadas na conversa real e o Playbook `0.7-demo` com orientação específica para oficina mecânica.

A linguagem continua sujeita aos limites de segurança, tamanho, conhecimento autorizado e ações sensíveis já existentes.

## Drift de Playbook encontrado

Durante o rollout, o banco de produção mostrou que o tenant `pulso-controlled-test` ainda estava com `0.5-demo` ativo. O repositório já continha `0.6-demo`, mas essa versão não havia sido publicada no tenant.

Isso significava que parte das instruções de conversa mais recentes existia no código e no repositório, mas não no Playbook realmente usado pelo Pulso Demo. O rollout atual corrigiu esse drift diretamente ao publicar a versão `0.7-demo` depois do novo runtime entrar em serviço.

## Produção

- PR funcional: `#118`;
- commit da alteração: `e6bdc05858e3806486bae1b3701ebcdf5d68f7b8`;
- merge em `main`: `19290119e6348315bbd5e928ae76fdc9f4ce25cb`;
- deployment Railway: `e2461b7f-69ec-467e-a12a-182053294563`;
- status do deployment: `SUCCESS`;
- Playbook ativo: `0.7-demo`;
- publicação do Playbook: `pulso-operator`;
- `GET /health`: `{"status":"ok"}`;
- `GET /readiness`: `{"status":"ready","database":"ok"}`;
- `SALES_WORKER_ENABLED=true`.

Nenhuma mensagem sintética foi enviada a um contato real durante a validação. O teste funcional seguinte deve usar a conversa normal do WhatsApp.

## Regra operacional

Sempre que `docs/clients/pulso-demo/PLAYBOOK.md` mudar de versão, o rollout só está completo quando a mesma versão aparecer como ativa no tenant `pulso-controlled-test`. Merge e deploy do backend, sozinhos, não publicam uma nova versão imutável do Playbook no banco.
