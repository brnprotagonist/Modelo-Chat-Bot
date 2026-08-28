# Especialização do Esqueleto por Playbook Comercial

Status: **DECIDIDO — processo padrão de onboarding funcional**
Data: 22/08/2026

## Objetivo

Transformar o esqueleto padrão do Modelo Chat Bot em um vendedor especialista de uma empresa real usando informações fornecidas e confirmadas pelo contratante.

## Processo padrão

```text
Empresa contrata
      ↓
Pesquisa pública inicial
      ↓
Questionário/onboarding com proprietário
      ↓
Respostas e materiais recebidos
      ↓
Validação das informações
      ↓
Playbook Comercial preenchido
      ↓
Esqueleto + Playbook
      ↓
Bot especialista da empresa
      ↓
Revisão/piloto
```

### 1. Pesquisa pública

Pode ajudar a preparar o onboarding e levantar hipóteses, mas informação pública não confirmada não deve automaticamente virar promessa comercial do bot.

### 2. Respostas do contratante

As respostas do proprietário/equipe passam a ser a principal fonte para definir:

- escopo real de serviços/produtos;
- materiais;
- operação;
- regras comerciais;
- argumentos de venda;
- diferenciais;
- políticas;
- limites da IA.

### 3. Evidências e materiais

Quando útil, o contratante pode fornecer:

- catálogo;
- tabela de produtos;
- fotos;
- vídeos;
- PDFs;
- políticas;
- avaliações;
- casos reais;
- perguntas frequentes;
- mensagens comerciais já utilizadas.

Esses materiais devem ser organizados como conhecimento da empresa e não confundidos com regras globais do motor.

### 4. Playbook

O Playbook transforma informação bruta em regras que o bot consegue usar com segurança.

Ele precisa indicar claramente:

- **CONFIRMADO:** pode ser usado pelo bot;
- **CONDICIONAL:** pode ser usado somente quando determinada condição for verdadeira;
- **HUMANO:** precisa de aprovação/decisão humana;
- **PROIBIDO:** o bot não pode prometer ou realizar;
- **PENDENTE:** ainda precisa de confirmação da empresa.

### 5. Especialização

O motor continua sendo o mesmo. A especialização ocorre carregando:

- identidade;
- conhecimento;
- regras;
- tom de voz;
- checklist comercial;
- política de orçamento;
- gatilhos de handoff;
- políticas de pagamento/logística;
- evidências de confiança;
- objetivos comerciais.

### 6. Validação antes de produção

Nenhum Playbook entra em produção apenas porque um questionário foi respondido.

Antes do piloto, validar:

- contradições;
- campos pendentes;
- afirmações que exigem humano;
- informações que podem gerar promessa financeira/operacional;
- exemplos de conversa;
- respostas para dúvidas e objeções principais.

---

## Robinson & Robinson — estado atual

A Robinson & Robinson é o primeiro Playbook real usado para validar este processo.

Estado atual:

```text
Pesquisa pública: concluída
Questionário: respondido em áudios 1–7
Consolidação operacional: concluída no Playbook v0.4
Política de preço: estimativa e valor final sempre aprovados por humano
Materiais e catálogo: fornecedores, origens, regra de prévia e conjunto oficial de referências confirmados
Perfil de voz: consolidado a partir dos áudios originais
Especialização final: pendente apenas de validação formal; endereço, exemplos e Client Evals definidos
```

O conteúdo operacional dos áudios já foi consolidado no Playbook v0.4. Os exemplos finais e Client Evals específicos estão definidos. O documento ainda não está autorizado para produção porque falta a validação formal do proprietário. O CNPJ foi adiado para cadastro posterior e não é bloqueio funcional do Playbook.

Próximo fluxo acordado:

```text
respostas do proprietário
→ consolidar e validar o Playbook da Robinson & Robinson
→ criar/ajustar Client Evals específicos
→ revisar o Product Definition Gate e pendências restantes
→ revisar spec e tickets verticais
→ retomar a integração do bot com o código
```

## Publicação e versionamento no primeiro piloto

O conteúdo validado não é editado diretamente em produção pelo tenant.

Fluxo aprovado:

```text
proprietário solicita alteração
→ Pulso revisa fonte/regra e impacto
→ nova versão é preparada
→ versão é validada
→ Pulso publica
→ versão anterior permanece no histórico
```

Regras:

- versão publicada é imutável;
- correção gera nova versão;
- o painel mostra a versão ativa e as fontes autorizadas;
- rollback, quando necessário, é feito pela operação interna da Pulso para uma versão previamente aprovada;
- não existe editor de prompt/Playbook nem rollback self-service para o tenant no primeiro MVP.
