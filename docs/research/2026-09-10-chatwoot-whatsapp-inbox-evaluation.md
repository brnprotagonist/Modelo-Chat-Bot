# Avaliação do Chatwoot para inbox humana do WhatsApp

Data: 2026-09-10

## Pergunta

Avaliar se o Chatwoot pode ser usado pelo Pulso para que o proprietário/ADM veja e responda às conversas do WhatsApp Business Platform sem depender do aplicativo WhatsApp Business, preferencialmente com hospedagem própria e sem licença paga no MVP.

## Resposta curta

Sim. O Chatwoot tem uma Community Edition self-hosted de US$ 0 por agente/mês, descrita pelo próprio fornecedor como "free forever". Pode ser instalada em servidor Linux ou Docker e oferece a inbox de atendimento que o usuário procura.

O Chatwoot também possui integração com WhatsApp Cloud API e mecanismos de API/webhooks e Agent Bots que permitem, tecnicamente, colocar o Motor Pulso atrás da inbox do Chatwoot.

Apesar disso, a recomendação para o MVP Pulso é **não transformar o Chatwoot em dependência central neste momento**. O painel Pulso já foi especificado e implementado para mostrar a conversa, permitir resposta humana e controlar `AI_ACTIVE`/`HUMAN_ACTIVE`. Colocar o Chatwoot no meio duplicaria conversa, autenticação, permissões, retenção, webhooks e estado de handoff.

O uso mais seguro do Chatwoot é como alternativa operacional ou experimento isolado, não como nova fonte de verdade do MVP sem uma decisão arquitetural explícita.

## 1. Planos e custo

A página oficial de preços self-hosted do Chatwoot lista:

- **Community Edition:** US$ 0/agente/mês, "Free forever", hospedada na própria infraestrutura;
- **Premium Support:** US$ 19/agente/mês, faturado anualmente;
- **Enterprise Edition:** US$ 99/agente/mês, faturado anualmente.

A Community Edition não inclui recursos como Captain AI, chamadas de voz, custom branding, agent capacity, roles & permissions avançados, SSO/SAML, SLA policies e priority support.

Premium Support adiciona, entre outros itens, custom branding, roles & permissions e suporte prioritário.

Fonte primária: https://chatwoot.com/pricing/self-hosted-plans

A FAQ oficial dessa página informa ainda que Community Edition recebe suporte pela comunidade via Discord/GitHub e que é possível começar na edição Community e fazer upgrade depois mantendo dados/configurações.

## 2. Licença

O repositório oficial informa que o código fora do diretório `enterprise/` é disponibilizado sob MIT Expat. O diretório `enterprise/` tem licença própria e exige licença Enterprise válida para uso em produção desses recursos proprietários.

Fontes primárias:

- https://github.com/chatwoot/chatwoot
- https://raw.githubusercontent.com/chatwoot/chatwoot/develop/LICENSE
- https://raw.githubusercontent.com/chatwoot/chatwoot/develop/enterprise/LICENSE

Isso permite rodar e modificar a Community Edition self-hosted sem pagar licença do Chatwoot, respeitando a licença MIT e sem habilitar recursos proprietários do diretório Enterprise sem licença.

## 3. Hospedagem própria

A documentação oficial suporta implantação em:

- Linux VM;
- Docker;
- Kubernetes;
- provedores de nuvem.

A documentação de self-hosting informa como mínimo aproximado:

- 2 CPU cores;
- 4 GB de RAM;
- 20 GB SSD.

Para produção, a documentação recomenda aproximadamente:

- 4+ CPU cores;
- 8+ GB RAM;
- 50+ GB SSD;
- PostgreSQL;
- Redis;
- reverse proxy;
- serviço SMTP;
- object storage quando necessário.

Fontes primárias:

- https://developers.chatwoot.com/self-hosted
- https://developers.chatwoot.com/self-hosted/deployment/architecture
- https://developers.chatwoot.com/self-hosted/deployment/docker

Portanto, **dá para hospedar em VPS**, desde que a VPS tenha capacidade suficiente. Não há especificação de CPU/RAM da VPS atual registrada na versão canônica do repositório; é necessário conferir antes de instalar.

## 4. WhatsApp Cloud API

O Chatwoot suporta WhatsApp Cloud e documenta fluxo de WhatsApp Embedded Signup em instalações self-hosted.

Na configuração self-hosted, o administrador pode informar valores como:

- `WHATSAPP_APP_ID`;
- `WHATSAPP_CONFIGURATION_ID`;
- `WHATSAPP_APP_SECRET`;
- versão da API.

O fluxo documentado permite selecionar/criar a WhatsApp Business Account e criar uma inbox de WhatsApp Cloud dentro do Chatwoot.

Fonte primária: https://developers.chatwoot.com/self-hosted/configuration/features/integrations/whatsapp-embedded-signup

O código atual do Chatwoot também contém o provider `whatsapp_cloud` e UI de configuração para WhatsApp Cloud. O recurso `api_and_webhooks` aparece habilitado por padrão no arquivo de features da base Community.

Fontes primárias:

- https://github.com/chatwoot/chatwoot/blob/develop/app/services/whatsapp/providers/whatsapp_cloud_service.rb
- https://github.com/chatwoot/chatwoot/blob/develop/config/features.yml

## 5. O que o cliente enxergaria

Com uma inbox de WhatsApp configurada, o Chatwoot funciona como uma central de atendimento. O cliente da Pulso poderia entrar no Chatwoot pelo navegador e:

- ver as conversas recebidas;
- abrir histórico;
- responder como humano;
- acompanhar status e contatos;
- trabalhar sem o WhatsApp Business App no mesmo número.

Isso resolve o problema operacional de um número cadastrado na WhatsApp Business Platform convencional não ficar sendo operado como uma sessão normal do WhatsApp Business App.

## 6. Integração com o Motor Pulso

Existem três arquiteturas possíveis.

### A. Meta -> Pulso -> painel Pulso

É a arquitetura atual e continua sendo a recomendada para o MVP.

```text
WhatsApp Cloud API
        |
        v
webhook Pulso
        |
        +--> Motor/IA
        |
        +--> banco Pulso
        |
        +--> painel Pulso
```

Vantagens:

- uma única fonte de verdade;
- `AI_ACTIVE`/`HUMAN_ACTIVE` continuam sob autoridade do Pulso;
- permissões, auditoria, retenção e tenant isolation permanecem no domínio que já foi testado;
- evita manter dois bancos de conversa e dois sistemas de usuários.

O `ADMIN-PANEL.md` já exige que a coluna central pareça uma inbox do WhatsApp, mostre histórico e mídias, permita resposta, takeover e devolução para IA.

### B. Meta -> Chatwoot -> AgentBot Pulso

É tecnicamente possível e é a opção mais interessante se decidirmos adotar Chatwoot no futuro.

O código Community atual possui `AgentBot`, `outgoing_url` e `AgentBotListener`. Em `message_created`, o Chatwoot consegue enviar eventos para o endpoint configurado do bot. O código também possui autenticação/token para Agent Bots e permite que o bot participe das conversas.

Fontes primárias no repositório oficial:

- `app/models/agent_bot.rb`
- `app/listeners/agent_bot_listener.rb`
- `app/controllers/api/v1/accounts/agent_bots_controller.rb`
- `app/javascript/dashboard/store/modules/agentBots.js`

Repositório: https://github.com/chatwoot/chatwoot

Fluxo conceitual:

```text
WhatsApp Cloud API
        |
        v
Chatwoot
        |
        +--> inbox para humano
        |
        +--> webhook AgentBot -> Motor Pulso
                              |
                              v
                       resposta via API
```

Isso é elegante como produto de atendimento, mas muda uma decisão importante: Chatwoot passa a ser parte crítica do caminho de cada mensagem.

Precisaríamos redesenhar e testar:

- idempotência entre Chatwoot e Pulso;
- autenticação dos webhooks do AgentBot;
- mapeamento de `account/inbox/conversation` para tenant Pulso;
- Conversation Lock;
- takeover humano e devolução para IA;
- mensagens enviadas pelo humano no Chatwoot;
- retenção e exclusão em dois bancos;
- mídia;
- falhas do Chatwoot;
- auditoria;
- reconciliação se um lado receber mensagem e o outro falhar.

### C. Embutir a interface completa do Chatwoot dentro do painel Pulso

Não é a direção recomendada.

O Chatwoot tem APIs e webhooks, mas a aplicação completa de agentes não é documentada como um componente de iframe white-label para outros painéis. No código atual, as exceções explícitas que removem `X-Frame-Options` aparecem em rotas específicas de widget/portal, não como contrato para embutir todo o dashboard de agentes.

Além disso, **custom branding não está incluído na Community Edition**. O plano Premium Support inclui custom branding e começa em US$ 19 por agente/mês.

Se quisermos a experiência "dentro do Pulso", é mais limpo manter nossa UI de Conversas e usar um backend único. Usar a API do Chatwoot apenas para reproduzir tudo no nosso próprio painel preservaria a marca, mas deixaria pouco benefício, porque continuaríamos mantendo a UI e ainda adicionaríamos sincronização com o Chatwoot.

## 7. Sobre usar o WhatsApp Business App no mesmo número

Para o caminho convencional escolhido pelo Pulso, a regra continua: registrar o número diretamente na WhatsApp Business Platform / Cloud API e não depender do WhatsApp Business App no mesmo número.

A Meta possui fluxos separados de coexistência em alguns cenários, e o próprio Chatwoot tem código para caminhos de coexistência/transferência, mas o repositório Pulso já decidiu que coexistência não é dependência do primeiro MVP.

Portanto, o cliente não precisa do app para acompanhar as mensagens. O canal operacional é o painel web.

## 8. Recomendação para o Pulso

**Não instalar Chatwoot como parte do caminho crítico do primeiro smoke.**

O primeiro smoke deve provar exatamente o que já foi construído:

```text
WhatsApp -> webhook Pulso -> Motor -> resposta -> painel Pulso
```

A conversa já precisa aparecer no painel conforme `docs/engineering/META-WHATSAPP-ONBOARDING.md`.

Depois do smoke, vale fazer um experimento isolado de Chatwoot Community Edition se houver uma destas necessidades reais:

1. a inbox atual do Pulso estiver muito abaixo da qualidade operacional necessária;
2. precisarmos entregar rapidamente recursos maduros de atendimento humano que custariam muito para reproduzir;
3. quisermos comparar Chatwoot como inbox principal contra a UI própria antes de escalar para vários clientes.

Se o experimento for aprovado, a arquitetura a estudar é **Chatwoot como inbox + Pulso como AgentBot**, não um iframe do dashboard dentro do painel.

## 9. Custo real da opção gratuita

"US$ 0" significa zero licença Chatwoot Community, não custo total zero.

Continuam existindo:

- VPS/servidor;
- armazenamento/backups;
- SMTP quando usado;
- custos da Meta/WhatsApp;
- manutenção e atualização da instância;
- monitoramento;
- tempo de operação.

O Chatwoot publica atualizações frequentes e a documentação recomenda manter a instalação atualizada.

## Conclusão

O Chatwoot é uma opção válida e madura para dar ao proprietário uma inbox de WhatsApp sem usar o aplicativo WhatsApp Business. A Community Edition pode ser self-hosted gratuitamente e tem os componentes necessários para conversar com o Motor Pulso.

Para o estado atual do projeto, porém, adotá-lo agora criaria mais trabalho do que removeria. O painel Pulso já tem a inbox como requisito central e o smoke real ainda precisa provar esse caminho. A decisão de adotar Chatwoot deve vir depois do primeiro smoke, com uma comparação objetiva entre a nossa inbox e uma instalação Community isolada.

## 10. Verificação concreta da inbox Pulso em 10/09/2026

Foi revisada a implementação atual, não apenas a especificação.

A interface em `apps/web/src/app.tsx` já possui:

- carregamento de `/api/conversations`;
- abertura de `/api/conversations/:conversationId`;
- histórico visual de mensagens inbound e outbound;
- previews de imagem, áudio e documento quando há mídia;
- estado `AI_ACTIVE` / `HUMAN_ACTIVE`;
- ação `Assumir conversa`;
- ação `Devolver para IA`;
- compositor humano com envio de texto;
- navegação específica para a experiência mobile.

O backend em `apps/api/src/app.ts` já possui as rotas correspondentes para listar, abrir, assumir, devolver e enviar mensagem humana. O envio humano usa o `whatsappSender`, que em produção é ligado ao sender da Meta em `apps/api/src/server.ts` / `apps/api/src/sales/meta.ts`.

Também existem testes E2E de navegador que descrevem o fluxo completo. `e2e/login.spec.ts` injeta um webhook de WhatsApp, espera a nova conversa aparecer sem recarregar a página, abre a conversa no mobile, assume, responde pelo compositor, confirma a mensagem no histórico e devolve para a IA. `e2e/panel.spec.ts` cobre listagem, abertura e experiência mobile.

Validações executadas em 10/09/2026:

- `VITE_API_BASE_URL=http://127.0.0.1:3001 pnpm --filter @pulso/web run build`: passou;
- `pnpm --filter @pulso/api run typecheck`: passou;
- testes focados de `whatsapp-webhook.test.ts` e `human-takeover.test.ts`: arquivos passaram, porém os casos que exigem PostgreSQL real foram `skipped` porque `TEST_DATABASE_URL` não está disponível neste worktree/sessão.

Conclusão da verificação: a funcionalidade está implementada de ponta a ponta no código e existe cobertura E2E para o comportamento esperado. O que ainda falta para afirmar que o caminho real está validado em produção é executar o smoke com o novo eSIM + Meta Cloud API + banco/ambiente controlado. Até esse smoke, a afirmação correta é **implementado e automatizado, ainda não provado com o novo número real da Meta**.
