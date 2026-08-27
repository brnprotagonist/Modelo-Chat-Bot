# Landing page V1

Primeira versão funcional da landing page comercial do Modelo Chat Bot, baseada na referência visual documentada em `docs/research/2026-08-27-landing-page-mimu-reference-chatbot.md`.

A V1 é estática e não precisa instalar dependências.

## Abrir localmente

Na raiz do repositório:

```bash
python3 -m http.server 4173 -d landing
```

Depois abra `http://127.0.0.1:4173/` no navegador.

## Validar

```bash
node --check landing/app.js
node --test landing/tests/site.test.js
```

## Escopo desta versão

- identidade visual Signal em marfim, preto e verde-limão;
- seletor de tema claro/escuro com preferência persistida no navegador;
- loader e header flutuante;
- hero com mockup de WhatsApp e cards em parallax;
- demonstração de atendimento, qualificação, orçamento, pagamento e handoff;
- cenários de uso sem depoimentos inventados;
- diagnóstico interativo em quatro perguntas;
- FAQ acessível;
- animações de entrada que reiniciam quando a seção sai e volta à viewport;
- layout responsivo;
- nenhuma precificação ou métrica comercial inventada.
