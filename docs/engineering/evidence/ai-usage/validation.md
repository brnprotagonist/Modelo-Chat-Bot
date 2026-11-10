# Evidência de consumo de IA — 07/11/2026

Candidata da issue #305, sobre #304. Laboratório PostgreSQL 18 descartável, autenticação e provedores fake; nenhuma chamada paga, envio ou escrita em produção.

- API de configurações: **9/9** com credenciais NOBYPASSRLS e gate de runtime ativo. Inclui autenticação, MEMBER/suporte somente leitura, isolamento, validação, auditoria, concorrência, conflito de revisão e empresa esperada após troca de sessão.
- Regressão de contexto: uma aba antiga alterava a empresa da sessão nova quando as revisões coincidiam (200). Depois da vinculação ao contexto exibido, 409 e nenhuma alteração na outra empresa.
- Regressões da revisão: duas chamadas podiam começar após timeout/cancelamento e tokens ausentes viravam zero. Os três cenários falharam antes da correção e passaram depois; **21/21** no recorte de deadline/configuradora.
- Suíte completa após as correções: **443/443** testes aprovados.
- Navegador Windows: **10/10** cenários de consumo; depois **30/30** na jornada integrada de consumo, simulador e configuradora, sem retries.
- Segunda revisão: três REDs no navegador confirmaram troca de login entre abas e suspensão em GET/PUT. Depois da correção, dados divergentes da empresa exibida são descartados e 423 limpa métricas/controles. Nova revisão independente sem bloqueadores.
- UI: pausa em zero e retomada pelo painel, alerta a 80%, custo ausente explícito, membro sem controles, 503 preservando cache, 403 limpando cache, primeira leitura indisponível sem inventar dados, 409 sem sobrescrita, PUT com resposta incerta exigindo leitura e resposta antiga descartada após nova sessão.
- Previews desktop 1280px e mobile 375px inspecionados; teclado, controles com pelo menos 44px e ausência de overflow horizontal verificados.
- Tipos de todos os pacotes, lint completo e preflight aprovados. Formato dos 543 arquivos versionáveis/relevantes aprovado em lotes; diagnósticos privados e ignorados de trabalhos anteriores foram preservados.
- Avaliações **37/37** e migração/readiness **35/35** aprovados. CI do commit ec807d7 aprovada em push e PR: **112/112 E2E Linux**, 35 migrações e restauração conferindo **41 tabelas**. [Execução do PR](https://github.com/brnprotagonist/Modelo-Chat-Bot/actions/runs/42412819209).

![Consumo desktop](desktop.png)

![Consumo mobile](mobile.png)

O histórico começa quando esta versão é ativada. Uma consulta da aplicação pode conter passos internos do provedor. Custo reportado é informativo, parcial quando há medições ausentes, e não constitui fatura ou teto financeiro estrito. Produção permanece na release registrada em CURRENT-STATE.
