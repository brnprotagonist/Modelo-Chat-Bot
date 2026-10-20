# Neon: validação da retomada

Verificado em 20/10/2026, aproximadamente 21:20–21:28 UTC, usando Gate e a sessão existente do Brave. Escopo somente leitura; nenhum dado, endpoint, plano ou runtime foi alterado.

## Evidência atual

| Ambiente | Resultado observado | Limite da conclusão |
| --- | --- | --- |
| OCI | Release `20261006-6c5624c`; API, painel e túnel ativos; readiness `not-ready`, `database:error` | Serviço ativo não comprova operação funcional |
| Banco configurado na OCI | `pulso_controlled`; conexão recusada com PostgreSQL `53000`, quota excedida | Inventário SQL e tamanho por tabela não puderam ser obtidos |
| Console, organização | Dois projetos: `pulso-controlled` e `Modelo-Chat-Bot`; aviso explícito de suspensão do primeiro pela franquia mensal | Métricas do console podem ter atraso de uma hora e não atualizar projetos inativos |
| `Modelo-Chat-Bot` | Free, AWS Ohio, uma branch `production`, PostgreSQL 18; 34,29 MB, 0,11 CU-h, histórico 0 kB, transferência 248,95 kB | Não comprova migração dos dados antigos |
| Auth do destino | Better Auth configurado; origens confiáveis local e painel Pulso; email habilitado e verificação no cadastro desabilitada; localhost permitido | Revisar verificação de identidade e configuração de produção antes do corte |
| Recuperação do destino | Console mostra janela de seis horas e nenhum snapshot ou agendamento | Não foi criado nem restaurado backup nesta auditoria |
| API local, porta 3001 | HTTP 200, `status:ready`, `database:ok` | O destino dessa conexão ainda não foi demonstrado; não equivale ao smoke da OCI |

A evidência histórica da #251 registra 110,09/100 CU-h e 106,84 MB no legado. O console atual confirma suspensão, mas não foi obtida nova medição individual do legado. A descrição antiga do destino como vazio está superada: a #254 relata Better Auth e 23 migrations aplicadas. Essa aplicação ainda não foi reconferida por consulta SQL independente nesta auditoria.

## GitHub e trabalho existente

- Epic #244, roadmap #245 e especificação #246 continuam referências do produto; #247 iniciou Meu Assistente.
- A candidata integrada #254 está em `fb5948b`, reunindo Meu Assistente, simulador e workers econômicos; os jobs remotos engineering e preflight estavam verdes na consulta. Os testes não foram reexecutados nesta auditoria documental.
- `main` permanece `2667a53`; a candidata não está no runtime observado da OCI. Não confundir CI verde com publicação validada.
- Foram inventariados os 305 arquivos tracked da candidata, incluindo 23 migrations, com leitura direcionada das instruções, contratos, schema, Auth, retenção e workers. Isso não representa revisão semântica de cada linha.

## Separação e economia

O bloqueio registrado é de computação. Dividir tabelas do mesmo tenant entre projetos exigiria redesenhar transações, FKs, joins e autorização: o código atual utiliza um único pool. A divisão recomendada é por ambiente, mantendo identidade, memberships, CRM e conversas consistentes em cada um:

1. Preservar o legado para recuperação e reconciliação.
2. Usar o destino novo como ambiente da retomada, sem presumir que contém o histórico antigo.
3. Executar testes/evals comuns em PostgreSQL local descartável; usar Neon para integrações que realmente o exigem.
4. Manter mídia bruta no armazenamento privado existente; PostgreSQL guarda referências e metadados.

Os limites públicos consultados são 100 CU-h por projeto/mês, 1 GB PostgreSQL por projeto e 20 GB agregados por conta. Branches compartilham a quota de computação do projeto. Mais projetos não reduzem automaticamente espaço e não recuperam dados suspensos. Fonte: [planos Neon](https://neon.com/docs/introduction/plans).

Otimizações existentes na candidata reduzem polling permanente dos workers, mas a economia real ainda precisa ser medida. O painel visível consulta a cada três segundos; `/readiness` executa SQL. Ambos podem manter o compute acordado quando chamados continuamente. Fonte: [otimização Neon](https://neon.com/docs/introduction/cost-optimization).

A política do produto prevê mídia bruta por 30 dias após encerramento, mensagens/transcrições por 90 dias, memória comercial por 12 meses, logs técnicos por 30 dias e auditoria crítica por 12 meses. O lifecycle anonimiza conteúdo, mas preserva linhas/índices. Medir `messages`, `message_media`, `audit_events`, `notification_attempts` e históricos antes de propor limpeza física. Não executar exclusão ou `VACUUM FULL` sem diagnóstico e recuperação verificada.

## Próximos critérios verificáveis

- Consultar apenas metadados no destino: migration ledger, tamanhos de tabelas/índices, schemas e contagens agregadas necessárias à consistência.
- Demonstrar qual projeto atende a API local; validar login, identidade do fundador e memberships sem ampliar privilégios por conveniência.
- Obter backup independente e comprovar restauração; o snapshot histórico interno do legado não comprova esse requisito.
- Definir continuidade dos dados e do Auth, binding Meta, smoke e rollback antes de trocar a OCI.
- Medir autosuspend e CU-h após corrigir fontes de consultas ociosas; só então considerar a economia comprovada.

Nenhum merge, deploy, mudança de plano, limpeza ou transferência de dados foi realizado nesta validação.
