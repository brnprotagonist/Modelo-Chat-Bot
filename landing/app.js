'use strict';

function buildDiagnosisResult(answers = []) {
  const selected = new Set(answers);

  if (selected.has('perco-mensagens') && (selected.has('qualificacao') || selected.has('equipe'))) {
    return {
      focus: 'Triagem + priorização de leads',
      title: 'Seu gargalo parece estar em separar atendimento de oportunidade.',
      body: 'O bot pode responder a fila, manter contexto e destacar quem demonstra intenção real de compra para sua equipe entrar com prioridade.',
    };
  }

  if (selected.has('orcamento-manual') || selected.has('preco-variavel')) {
    return {
      focus: 'Atendimento + pré-orçamento',
      title: 'Seu maior ganho tende a aparecer antes do orçamento chegar no proprietário.',
      body: 'O bot pode atender na hora, coletar as informações que realmente mudam o preço e chamar o humano apenas quando a decisão de valor for necessária.',
    };
  }

  if (selected.has('demora')) {
    return {
      focus: 'Primeira resposta + continuidade',
      title: 'Seu primeiro ganho tende a ser velocidade sem perder contexto.',
      body: 'O bot assume as perguntas iniciais, entende o que o cliente precisa e continua a conversa até existir uma próxima ação clara.',
    };
  }

  return {
    focus: 'Atendimento + qualificação',
    title: 'Seu fluxo pode começar pelo atendimento e evoluir conforme o piloto medir resultado.',
    body: 'A V1 pode responder dúvidas, manter contexto e registrar sinais de intenção sem tentar automatizar decisões que ainda precisam de alguém da empresa.',
  };
}

function resolveTheme(storedTheme, prefersDark = false) {
  if (storedTheme === 'light' || storedTheme === 'dark') return storedTheme;
  return prefersDark ? 'dark' : 'light';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildDiagnosisResult, resolveTheme };
}

if (typeof document !== 'undefined') {
  document.documentElement.classList.add('js');

  const diagnosisSteps = [
    {
      question: 'O que mais pesa no seu WhatsApp hoje?',
      help: 'Marque a opção que mais se aproxima da sua rotina.',
      options: [
        ['demora', 'Demoro para responder'],
        ['perco-mensagens', 'Perco mensagens no meio do movimento'],
        ['orcamento-manual', 'Faço orçamento manualmente'],
        ['qualificacao', 'Não sei quais clientes estão prontos para comprar'],
      ],
    },
    {
      question: 'Quem atende os clientes hoje?',
      help: 'Isso ajuda a entender se o gargalo está no dono ou na operação da equipe.',
      options: [
        ['solo', 'Eu mesmo faço praticamente tudo'],
        ['equipe', 'Tenho uma pequena equipe atendendo'],
        ['varias-pessoas', 'Várias pessoas entram nas conversas'],
      ],
    },
    {
      question: 'Como funciona o preço do que você vende?',
      help: 'O bot precisa saber quando pode responder e quando deve pedir uma decisão humana.',
      options: [
        ['preco-fixo', 'Tenho preços fixos ou tabelados'],
        ['preco-variavel', 'O valor depende de cada caso'],
        ['preco-misto', 'Tenho os dois modelos'],
      ],
    },
    {
      question: 'O que você mais gostaria que o bot resolvesse primeiro?',
      help: 'A primeira versão deve atacar um problema claro antes de tentar fazer tudo.',
      options: [
        ['responder', 'Responder clientes na hora'],
        ['qualificacao', 'Qualificar e priorizar leads'],
        ['orcamento-manual', 'Preparar o caminho para orçamento'],
        ['fluxo-completo', 'Atender, qualificar e conduzir até o fechamento'],
      ],
    },
  ];

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function initTheme() {
    const buttons = [...document.querySelectorAll('[data-theme-choice]')];
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    let storedTheme = null;

    try {
      storedTheme = window.localStorage.getItem('modelo-theme');
    } catch (_) {
      storedTheme = null;
    }

    const applyTheme = (theme) => {
      document.documentElement.dataset.theme = theme;
      buttons.forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme));
      });
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.content = theme === 'dark' ? '#0f1110' : '#f5f3ec';
    };

    applyTheme(resolveTheme(storedTheme, media.matches));

    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        const theme = resolveTheme(button.dataset.themeChoice, media.matches);
        applyTheme(theme);
        try {
          window.localStorage.setItem('modelo-theme', theme);
        } catch (_) {
          // The preference still applies for this visit when storage is blocked.
        }
      });
    });
  }

  function initLoaderAndHero() {
    const loader = document.getElementById('site-loader');
    const words = document.querySelectorAll('.hero-title .word > span');
    words.forEach((word, index) => word.style.setProperty('--i', index));

    requestAnimationFrame(() => {
      document.body.classList.add('hero-ready');
      if (loader) window.setTimeout(() => loader.classList.add('is-done'), reducedMotion ? 0 : 650);
    });
  }

  function initHeader() {
    const header = document.getElementById('site-header');
    if (!header) return;
    const update = () => header.classList.toggle('is-scrolled', window.scrollY > 28);
    update();
    window.addEventListener('scroll', update, { passive: true });
  }

  function initReveal() {
    const items = document.querySelectorAll('.metric-card, .product-card, .flow-track article, .scenario-card, .security-grid article, .pilot-card');
    items.forEach((item) => item.classList.add('reveal'));

    if (reducedMotion || !('IntersectionObserver' in window)) {
      items.forEach((item) => item.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        entry.target.classList.toggle('is-visible', entry.isIntersecting);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px' });

    items.forEach((item, index) => {
      item.style.setProperty('--reveal-delay', `${Math.min(index % 4, 3) * 70}ms`);
      observer.observe(item);
    });
  }

  function initParallax() {
    const stage = document.querySelector('.hero-stage');
    if (!stage || reducedMotion || !window.matchMedia('(pointer: fine)').matches) return;
    const items = [...stage.querySelectorAll('[data-parallax]')];
    let frame = 0;
    let pointerX = 0;
    let pointerY = 0;

    const render = () => {
      frame = 0;
      const rect = stage.getBoundingClientRect();
      const x = ((pointerX - rect.left) / rect.width - 0.5) * 2;
      const y = ((pointerY - rect.top) / rect.height - 0.5) * 2;
      items.forEach((item) => {
        const strength = Number(item.dataset.parallax || 10);
        item.style.setProperty('--px', `${x * strength}px`);
        item.style.setProperty('--py', `${y * strength * 0.55}px`);
      });
    };

    stage.addEventListener('pointermove', (event) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!frame) frame = requestAnimationFrame(render);
    });

    stage.addEventListener('pointerleave', () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      items.forEach((item) => {
        item.style.setProperty('--px', '0px');
        item.style.setProperty('--py', '0px');
      });
    });
  }

  function initFaq() {
    document.querySelectorAll('.faq-question').forEach((button) => {
      button.addEventListener('click', () => {
        const targetId = button.getAttribute('aria-controls');
        const panel = document.getElementById(targetId);
        const willOpen = button.getAttribute('aria-expanded') !== 'true';

        document.querySelectorAll('.faq-question').forEach((other) => {
          const otherPanel = document.getElementById(other.getAttribute('aria-controls'));
          other.setAttribute('aria-expanded', 'false');
          if (otherPanel) otherPanel.hidden = true;
        });

        button.setAttribute('aria-expanded', String(willOpen));
        if (panel) panel.hidden = !willOpen;
      });
    });
  }

  function initDiagnosis() {
    const app = document.getElementById('diagnosis-app');
    if (!app) return;

    const count = document.getElementById('diagnosis-count');
    const question = document.getElementById('diagnosis-question');
    const help = document.getElementById('diagnosis-help');
    const options = document.getElementById('diagnosis-options');
    const back = document.getElementById('diagnosis-back');
    const next = document.getElementById('diagnosis-next');
    const content = document.getElementById('diagnosis-content');
    const answers = new Array(diagnosisSteps.length).fill(null);
    let stepIndex = 0;

    function renderStep() {
      const step = diagnosisSteps[stepIndex];
      count.textContent = `${String(stepIndex + 1).padStart(2, '0')} / ${String(diagnosisSteps.length).padStart(2, '0')}`;
      question.textContent = step.question;
      help.textContent = step.help;
      options.replaceChildren();

      step.options.forEach(([value, label]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.value = value;
        button.textContent = label;
        button.classList.toggle('is-selected', answers[stepIndex] === value);
        button.addEventListener('click', () => {
          answers[stepIndex] = value;
          options.querySelectorAll('button').forEach((item) => item.classList.toggle('is-selected', item === button));
          next.disabled = false;
        });
        options.append(button);
      });

      back.disabled = stepIndex === 0;
      next.disabled = !answers[stepIndex];
      next.innerHTML = stepIndex === diagnosisSteps.length - 1 ? 'Ver diagnóstico <span aria-hidden="true">→</span>' : 'Próximo <span aria-hidden="true">→</span>';
    }

    function renderResult() {
      const result = buildDiagnosisResult(answers.filter(Boolean));
      count.textContent = 'RESULTADO';
      content.innerHTML = `
        <div class="diagnosis-result">
          <span class="result-focus">${result.focus}</span>
          <h3>${result.title}</h3>
          <p>${result.body}</p>
          <div class="result-actions">
            <a class="button" href="#piloto">Quero um bot para minha empresa <span aria-hidden="true">→</span></a>
            <button class="text-button" id="diagnosis-restart" type="button">Refazer diagnóstico</button>
          </div>
        </div>`;
      document.getElementById('diagnosis-restart').addEventListener('click', () => {
        answers.fill(null);
        stepIndex = 0;
        content.innerHTML = `
          <h3 id="diagnosis-question"></h3>
          <p id="diagnosis-help"></p>
          <div class="diagnosis-options" id="diagnosis-options"></div>
          <div class="diagnosis-actions">
            <button class="text-button" id="diagnosis-back" type="button" disabled>Voltar</button>
            <button class="button diagnosis-next" id="diagnosis-next" type="button" disabled>Próximo <span aria-hidden="true">→</span></button>
          </div>`;
        initDiagnosis();
      });
    }

    back.addEventListener('click', () => {
      if (stepIndex > 0) {
        stepIndex -= 1;
        renderStep();
      }
    });

    next.addEventListener('click', () => {
      if (!answers[stepIndex]) return;
      if (stepIndex === diagnosisSteps.length - 1) {
        renderResult();
        return;
      }
      stepIndex += 1;
      renderStep();
    });

    renderStep();
  }

  initTheme();
  initLoaderAndHero();
  initHeader();
  initReveal();
  initParallax();
  initFaq();
  initDiagnosis();
}
