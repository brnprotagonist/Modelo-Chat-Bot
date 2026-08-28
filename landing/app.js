'use strict';

function buildDiagnosisResult(answers = []) {
  const selected = new Set(answers);
  const hasBudgetWork = selected.has('orcamento-manual')
    || selected.has('preco-variavel')
    || selected.has('preco-misto')
    || selected.has('orcamento-rotina');
  const hasSpeedWork = selected.has('demora')
    || selected.has('responder')
    || selected.has('lembrar-resposta');
  const hasPriorityWork = selected.has('qualificacao')
    || selected.has('acompanhar-intencao')
    || (selected.has('perco-mensagens') && (selected.has('volume-30-60') || selected.has('volume-mais-60')));
  const hasClosingWork = selected.has('fechamento')
    || selected.has('conduzir-fechamento');

  if (hasSpeedWork && hasBudgetWork) {
    return {
      focus: 'Resposta rápida + preparação de orçamento',
      title: 'Por onde a Pulso começaria no seu negócio',
      body: 'A Pulso pode responder na hora e, quando o valor depender de cada caso, coletar fotos, medidas, preferências e outras informações antes de chamar você para decidir o preço.',
    };
  }

  if (hasBudgetWork) {
    return {
      focus: 'Atendimento + preparação de orçamento',
      title: 'Por onde a Pulso começaria no seu negócio',
      body: 'Como o valor depende de cada caso, a Pulso pode coletar fotos, medidas, preferências e outras informações antes de chamar você. Quando chegar na sua mão, falta principalmente a decisão do valor.',
    };
  }

  if (hasPriorityWork) {
    return {
      focus: 'Priorizar quem está mais perto de comprar',
      title: 'Por onde a Pulso começaria no seu negócio',
      body: 'Com várias conversas acontecendo ao mesmo tempo, a Pulso pode continuar atendendo e destacar quem pediu orçamento, perguntou prazo, pagamento ou mostrou intenção de fechar.',
    };
  }

  if (hasClosingWork && (selected.has('preco-fixo') || selected.has('preco-misto'))) {
    return {
      focus: 'Atendimento + avanço até a compra',
      title: 'Por onde a Pulso começaria no seu negócio',
      body: 'Como boa parte dos seus preços já está definida, a Pulso pode responder dúvidas, informar valores aprovados e conduzir mais etapas sem depender da equipe a cada mensagem.',
    };
  }

  if (hasSpeedWork || selected.has('perco-mensagens')) {
    return {
      focus: 'Primeira resposta + continuidade da conversa',
      title: 'Por onde a Pulso começaria no seu negócio',
      body: 'Hoje seu maior gargalo parece estar no começo do atendimento. A Pulso pode responder na hora, entender o que o cliente precisa e continuar a conversa sem deixar tudo esperando por você.',
    };
  }

  return {
    focus: 'Atendimento + continuidade da conversa',
    title: 'Por onde a Pulso começaria no seu negócio',
    body: 'A Pulso pode assumir as etapas repetitivas do atendimento, manter o contexto e chamar sua equipe apenas quando aparecer uma decisão que realmente precise de uma pessoa.',
  };
}

function buildDiagnosisMessage(answers = []) {
  const selected = new Set(answers);
  const pain = [
    ['demora', 'demora para responder'],
    ['perco-mensagens', 'algumas mensagens acabam se perdendo'],
    ['orcamento-manual', 'fazer orçamento toma muito tempo'],
    ['qualificacao', 'é difícil saber quem realmente quer comprar'],
    ['fechamento', 'a conversa começa, mas nem sempre chega até a venda'],
  ].find(([value]) => selected.has(value))?.[1] || 'quero melhorar meu atendimento no WhatsApp';
  const volume = [
    ['volume-ate-10', 'até 10 contatos por dia'],
    ['volume-10-30', '10 a 30 contatos por dia'],
    ['volume-30-60', '30 a 60 contatos por dia'],
    ['volume-mais-60', 'mais de 60 contatos por dia'],
    ['volume-nao-sei', 'não sei dizer quantos contatos recebo por dia'],
  ].find(([value]) => selected.has(value))?.[1] || 'não informei meu volume diário';
  const pricing = [
    ['preco-fixo', 'meus preços já são definidos'],
    ['preco-variavel', 'meus valores dependem de orçamento'],
    ['preco-misto', 'tenho preços definidos e também faço orçamentos'],
  ].find(([value]) => selected.has(value))?.[1] || 'não informei como meus preços funcionam';
  const routine = [
    ['responder', 'responder as primeiras mensagens'],
    ['orcamento-rotina', 'coletar informações para orçamento'],
    ['acompanhar-intencao', 'acompanhar cada conversa para saber quem quer comprar'],
    ['lembrar-resposta', 'lembrar qual cliente precisa de resposta'],
    ['conduzir-fechamento', 'conduzir manualmente cada conversa até o fechamento'],
  ].find(([value]) => selected.has(value))?.[1] || 'tirar trabalho repetitivo da rotina';

  return `Oi! Fiz o diagnóstico da Pulso. Hoje meu principal problema é ${pain}, recebo ${volume}, ${pricing} e quero tirar da rotina: ${routine}. Queria entender como funcionaria no meu negócio.`;
}

function buildWhatsAppUrl(message, number = '') {
  const digits = String(number).replace(/\D/g, '');
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(message)}`;
}

function resolveTheme(storedTheme, prefersDark = false) {
  if (storedTheme === 'light' || storedTheme === 'dark') return storedTheme;
  return prefersDark ? 'dark' : 'light';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildDiagnosisResult, buildDiagnosisMessage, buildWhatsAppUrl, resolveTheme };
}

if (typeof document !== 'undefined') {
  const diagnosisSteps = [
    {
      question: 'O que mais te dá trabalho no WhatsApp hoje?',
      help: 'Escolha o que mais pesa na sua rotina.',
      options: [
        ['demora', 'Demoro para responder'],
        ['perco-mensagens', 'Algumas mensagens acabam se perdendo'],
        ['orcamento-manual', 'Fazer orçamento toma muito tempo'],
        ['qualificacao', 'É difícil saber quem realmente quer comprar'],
        ['fechamento', 'A conversa começa, mas nem sempre chega até a venda'],
      ],
    },
    {
      question: 'Em um dia normal, mais ou menos quantas pessoas chamam vocês no WhatsApp?',
      help: 'Uma faixa aproximada já é suficiente.',
      options: [
        ['volume-ate-10', 'Até 10'],
        ['volume-10-30', 'De 10 a 30'],
        ['volume-30-60', 'De 30 a 60'],
        ['volume-mais-60', 'Mais de 60'],
        ['volume-nao-sei', 'Não sei dizer'],
      ],
    },
    {
      question: 'Como funciona o preço do que você vende?',
      help: 'Isso mostra até onde o atendimento pode avançar sem pedir uma decisão.',
      options: [
        ['preco-fixo', 'Os preços já são definidos'],
        ['preco-variavel', 'O valor depende de cada caso'],
        ['preco-misto', 'Temos preços definidos e também fazemos orçamentos'],
      ],
    },
    {
      question: 'O que você mais gostaria de tirar da sua rotina?',
      help: 'Escolha o trabalho que você gostaria de deixar de acompanhar manualmente primeiro.',
      options: [
        ['responder', 'Ter que responder as primeiras mensagens'],
        ['orcamento-rotina', 'Ficar coletando informações para orçamento'],
        ['acompanhar-intencao', 'Acompanhar cada conversa para saber quem quer comprar'],
        ['lembrar-resposta', 'Ter que lembrar qual cliente precisa de resposta'],
        ['conduzir-fechamento', 'Conduzir manualmente cada conversa até o fechamento'],
      ],
    },
  ];

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function initLoader() {
    const loader = document.getElementById('site-loader');
    if (!loader) {
      document.body.classList.add('ready');
      return;
    }

    requestAnimationFrame(() => {
      loader.classList.add('is-drawing');
      window.setTimeout(() => document.body.classList.add('ready'), reducedMotion ? 0 : 260);
      window.setTimeout(() => loader.classList.add('is-done'), reducedMotion ? 0 : 820);
    });
  }

  function initHeader() {
    const header = document.getElementById('site-header');
    if (!header) return;
    const update = () => header.classList.toggle('is-scrolled', window.scrollY > 30);
    update();
    window.addEventListener('scroll', update, { passive: true });
  }

  function initTheme() {
    const buttons = [...document.querySelectorAll('[data-theme-choice]')];
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    let storedTheme = null;

    try {
      storedTheme = window.localStorage.getItem('modelo-theme');
    } catch (_) {
      storedTheme = null;
    }

    const initial = resolveTheme(storedTheme || document.documentElement.dataset.theme, media.matches);

    const applyTheme = (theme) => {
      document.documentElement.dataset.theme = theme;
      buttons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme)));
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = theme === 'dark' ? '#0a0a0a' : '#f8f7f3';
    };

    applyTheme(initial);

    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        const theme = resolveTheme(button.dataset.themeChoice, media.matches);
        applyTheme(theme);
        try {
          window.localStorage.setItem('modelo-theme', theme);
        } catch (_) {
          // Theme still applies for this visit when storage is blocked.
        }
      });
    });
  }

  function prepareWordReveals() {
    document.querySelectorAll('[data-word-reveal]').forEach((element) => {
      const text = element.textContent.trim().replace(/\s+/g, ' ');
      if (!text) return;
      if (!element.hasAttribute('aria-label')) element.setAttribute('aria-label', text);
      const fragment = document.createDocumentFragment();
      text.split(' ').forEach((word, index, words) => {
        const shell = document.createElement('span');
        shell.className = 'word-shell';
        shell.setAttribute('aria-hidden', 'true');
        const inner = document.createElement('span');
        inner.textContent = word;
        inner.style.setProperty('--word-index', index);
        shell.append(inner);
        fragment.append(shell);
        if (index < words.length - 1) fragment.append(document.createTextNode(' '));
      });
      element.replaceChildren(fragment);
    });
  }

  function initReveal() {
    const targets = [...document.querySelectorAll('[data-reveal], [data-word-reveal]')];
    targets.forEach((target) => {
      const delay = Number(target.dataset.delay || 0);
      target.style.setProperty('--delay', `${delay}ms`);
    });

    if (reducedMotion || !('IntersectionObserver' in window)) {
      targets.forEach((target) => target.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        entry.target.classList.toggle('is-visible', entry.isIntersecting);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -36px' });

    targets.forEach((target) => observer.observe(target));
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
      items.forEach((item, index) => {
        const strength = Number(item.dataset.parallax || 20);
        const direction = index % 3 === 1 ? -1 : 1;
        item.style.setProperty('--px', `${x * strength * direction * 0.45}px`);
        item.style.setProperty('--py', `${y * strength * 0.24}px`);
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

  function initWhatsAppCtas() {
    const whatsAppNumber = document.body.dataset.whatsappNumber || '';
    const message = 'Oi! Vi a Pulso e queria entender como funcionaria no meu negócio.';
    const url = buildWhatsAppUrl(message, whatsAppNumber);
    document.querySelectorAll('[data-whatsapp-cta]').forEach((link) => {
      link.href = url;
    });
  }

  function initFaq() {
    document.querySelectorAll('.faq-question').forEach((button) => {
      button.addEventListener('click', () => {
        const willOpen = button.getAttribute('aria-expanded') !== 'true';
        document.querySelectorAll('.faq-question').forEach((other) => {
          const panel = document.getElementById(other.getAttribute('aria-controls'));
          other.setAttribute('aria-expanded', 'false');
          if (panel) panel.hidden = true;
        });
        const panel = document.getElementById(button.getAttribute('aria-controls'));
        button.setAttribute('aria-expanded', String(willOpen));
        if (panel) panel.hidden = !willOpen;
      });
    });
  }

  function initDiagnosis() {
    const app = document.getElementById('diagnosis-app');
    if (!app) return;

    const answers = new Array(diagnosisSteps.length).fill(null);
    let stepIndex = 0;

    const render = () => {
      const step = diagnosisSteps[stepIndex];
      const count = app.querySelector('#diagnosis-count');
      const label = app.querySelector('#diagnosis-label');
      const question = app.querySelector('#diagnosis-question');
      const help = app.querySelector('#diagnosis-help');
      const options = app.querySelector('#diagnosis-options');
      const back = app.querySelector('#diagnosis-back');
      const next = app.querySelector('#diagnosis-next');
      const bars = [...app.querySelectorAll('.diagnosis-progress-bars i')];

      count.textContent = `${String(stepIndex + 1).padStart(2, '0')} / ${String(diagnosisSteps.length).padStart(2, '0')}`;
      label.textContent = `Pergunta ${String(stepIndex + 1).padStart(2, '0')}`;
      question.textContent = step.question;
      help.textContent = step.help;
      options.setAttribute('aria-label', step.question);
      options.replaceChildren();

      bars.forEach((bar, index) => {
        bar.classList.toggle('is-done', index < stepIndex);
        bar.classList.toggle('is-current', index === stepIndex);
      });

      step.options.forEach(([value, text]) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.setAttribute('role', 'radio');
        option.setAttribute('aria-checked', String(answers[stepIndex] === value));
        option.dataset.value = value;
        option.textContent = text;
        option.addEventListener('click', () => {
          answers[stepIndex] = value;
          options.querySelectorAll('button').forEach((item) => item.setAttribute('aria-checked', String(item === option)));
          next.disabled = false;
        });
        options.append(option);
      });

      back.disabled = stepIndex === 0;
      next.disabled = !answers[stepIndex];
      next.innerHTML = stepIndex === diagnosisSteps.length - 1
        ? 'Ver diagnóstico <span aria-hidden="true">›</span>'
        : 'Próximo <span aria-hidden="true">›</span>';

      back.onclick = () => {
        if (stepIndex > 0) {
          stepIndex -= 1;
          render();
        }
      };

      next.onclick = () => {
        if (!answers[stepIndex]) return;
        if (stepIndex < diagnosisSteps.length - 1) {
          stepIndex += 1;
          render();
          return;
        }
        renderResult();
      };
    };

    const renderResult = () => {
      const selectedAnswers = answers.filter(Boolean);
      const result = buildDiagnosisResult(selectedAnswers);
      const whatsAppNumber = document.body.dataset.whatsappNumber || '';
      const whatsAppUrl = buildWhatsAppUrl(buildDiagnosisMessage(selectedAnswers), whatsAppNumber);
      app.innerHTML = `
        <div class="diagnosis-result">
          <span class="result-focus">${result.focus}</span>
          <h3>${result.title}</h3>
          <p>${result.body}</p>
          <div class="diagnosis-result-cta">
            <strong>Quer ver isso funcionando no seu negócio?</strong>
            <span>A gente já sabe um pouco sobre seu atendimento. Agora podemos te mostrar como a Pulso entraria na sua operação.</span>
          </div>
          <div class="result-actions">
            <a class="button" href="${whatsAppUrl}" target="_blank" rel="noopener">Quero ver funcionando no meu negócio <span aria-hidden="true">›</span></a>
            <button class="text-button" id="diagnosis-restart" type="button">Refazer diagnóstico</button>
          </div>
        </div>`;
      app.querySelector('#diagnosis-restart').addEventListener('click', () => {
        app.innerHTML = `
          <div class="diagnosis-progress-bars" aria-hidden="true"><i><b></b></i><i><b></b></i><i><b></b></i><i><b></b></i></div>
          <div class="diagnosis-meta"><div><span id="diagnosis-label"></span><h3 id="diagnosis-question"></h3></div><b id="diagnosis-count"></b></div>
          <p id="diagnosis-help"></p>
          <div class="diagnosis-options" id="diagnosis-options" role="radiogroup"></div>
          <div class="diagnosis-actions"><button class="text-button" id="diagnosis-back" type="button">Voltar</button><button class="button" id="diagnosis-next" type="button">Próximo <span aria-hidden="true">›</span></button></div>`;
        answers.fill(null);
        stepIndex = 0;
        render();
      });
    };

    render();
  }

  const referenceChatScript = [
    { side: 'in', text: 'oi, vocês reformam sofá de canto?' },
    { side: 'out', text: 'Oi! Reformamos sim 😊 Se quiser, me manda uma foto dele e a medida aproximada.' },
    { side: 'in', text: 'tem uns 2,80m. quero trocar o tecido' },
    { side: 'out', text: 'Boa! Você já tem algum tecido em mente ou quer que eu te ajude a escolher?' },
    { side: 'in', text: 'queria linho' },
    { side: 'out', text: 'Perfeito. Com essas informações já consigo encaminhar seu orçamento.' },
    { side: 'in', text: 'gostei, pode mandar o Pix' },
    { side: 'out', text: 'Claro! Vou te mandar os dados para pagamento por aqui.' },
    { side: 'out', text: 'Pagamento confirmado ✅ A partir daqui uma pessoa da nossa equipe continua com você para combinar os próximos detalhes.' },
  ];

  function initReferenceHeroChat() {
    const chatAreas = [...document.querySelectorAll('[data-reference-chat-area]')];
    if (!chatAreas.length) return;

    chatAreas.forEach((area) => {
      const typing = area.querySelector('[data-reference-typing]');
      if (!typing) return;

      let n = 0;
      let timer;

      const clearMessages = () => area.querySelectorAll('.reference-message').forEach((message) => message.remove());
      const appendMessage = (message) => {
        const bubble = document.createElement('div');
        bubble.className = `reference-message ${message.side === 'out' ? 'reference-message-bot' : 'reference-message-customer'}`;
        bubble.textContent = message.text;
        area.insertBefore(bubble, typing);
        area.scrollTop = area.scrollHeight;
      };
      const reset = () => {
        clearMessages();
        n = 0;
        typing.hidden = false;
        tick();
      };
      const tick = () => {
        if (n >= referenceChatScript.length) {
          timer = setTimeout(reset, 3800);
          return;
        }

        typing.hidden = false;
        timer = setTimeout(() => {
          appendMessage(referenceChatScript[n]);
          n += 1;
          typing.hidden = n >= referenceChatScript.length;
          timer = setTimeout(tick, 1500);
        }, n === 0 ? 500 : 1100);
      };

      if (reducedMotion) {
        referenceChatScript.forEach(appendMessage);
        typing.hidden = true;
        return;
      }

      tick();
    });
  }

  const panelBaseFrame = { x: 560, y: 300, click: false, row: 0, btn: null, orc: 2, pag: 1, hum: 1, quentes: 3, vendas: 2, won: false, toast: null, paid: false, hold: 1500 };
  const panelRawFrames = [
    {},
    { x: 300, y: 367, row: 1, hold: 1100 },
    { x: 300, y: 367, row: 1, click: true, hold: 700 },
    { x: 920, y: 460, row: 1, btn: 'assumir', hold: 1100 },
    { x: 920, y: 460, row: 1, btn: 'assumir', click: true, hum: 2, toast: 'Conversa assumida por Roberto Silva', hold: 900 },
    { x: 304, y: 628, row: 1, btn: 'orc', toast: null, hold: 1200 },
    { x: 304, y: 628, row: 1, btn: 'orc', click: true, orc: 1, toast: 'Valor enviado · R$ 1.200. Pulso continuou o atendimento', hold: 900 },
    { x: 592, y: 628, row: 1, btn: 'pag', toast: null, hold: 1200 },
    { x: 592, y: 628, row: 1, btn: 'pag', click: true, pag: 0, paid: true, toast: 'Pagamento confirmado · R$ 600', hold: 900 },
    { x: 950, y: 566, row: 1, paid: true, won: true, vendas: 3, quentes: 2, toast: 'Venda confirmada. Atendimento passou para a equipe', hold: 1800 },
    { x: 560, y: 300, row: 0, paid: true, won: true, vendas: 3, quentes: 2, toast: null, hold: 1400 },
  ];
  const panelFrames = panelRawFrames.reduce((frames, frame, index) => {
    const previous = index === 0 ? panelBaseFrame : frames[index - 1];
    frames.push({ ...previous, click: false, toast: null, hold: 1500, ...frame });
    return frames;
  }, []);

  function initReferenceAdminPanel() {
    const stage = document.querySelector('[data-panel-sequence]');
    const viewport = stage?.querySelector('[data-panel-viewport]');
    const canvas = stage?.querySelector('[data-panel-canvas]');
    if (!stage || !viewport || !canvas) return;

    const panelWidth = 1104;
    const panelHeight = 800;
    const cursor = stage.querySelector('[data-panel-cursor]');
    const toast = stage.querySelector('[data-panel-toast]');
    const toastText = toast?.querySelector('span');
    const activeName = stage.querySelector('[data-panel-active-name]');
    const activeInitials = stage.querySelector('[data-panel-active-initials]');
    const detailHeading = stage.querySelector('[data-panel-detail-heading]');
    const humanSub = stage.querySelector('[data-panel-human-sub]');
    const humanTag = stage.querySelector('[data-panel-human-tag]');
    const nextAction = stage.querySelector('[data-panel-next-action]');
    const state = stage.querySelector('[data-panel-state]');
    const paymentValue = stage.querySelector('[data-panel-payment-value]');
    const paymentStatus = stage.querySelector('[data-panel-payment-status]');
    const paymentButton = stage.querySelector('[data-panel-payment-button]');
    const movingCard = stage.querySelector('[data-panel-moving-card]');
    const wonCard = stage.querySelector('[data-panel-won-card]');
    const wonColumn = stage.querySelector('[data-panel-funnel-won]');
    const decisionCount = stage.querySelector('[data-panel-decision-count]');
    const wonCount = stage.querySelector('[data-panel-won-count]');
    let frameIndex = 0;
    let timer;

    const fit = () => {
      const scale = Math.min(1, viewport.clientWidth / panelWidth);
      canvas.style.setProperty('--panel-scale', scale.toFixed(4));
      viewport.style.height = `${Math.round(panelHeight * scale)}px`;
    };

    const setText = (selector, value) => {
      const element = stage.querySelector(selector);
      if (element) element.textContent = String(value);
    };

    const render = (frame) => {
      setText('[data-panel-kpi="orc"]', frame.orc);
      setText('[data-panel-kpi="pag"]', frame.pag);
      setText('[data-panel-kpi="hum"]', frame.hum);
      setText('[data-panel-kpi="quentes"]', frame.quentes);
      setText('[data-panel-summary-orc]', frame.orc);
      setText('[data-panel-summary-vendas]', frame.vendas);

      const selected = frame.row === 1
        ? { name: 'Maria Souza', initials: 'MS' }
        : { name: 'João Silva', initials: 'JS' };
      stage.querySelectorAll('[data-panel-conversation]').forEach((row) => {
        row.classList.toggle('selected', Number(row.dataset.panelConversation) === frame.row);
      });
      if (activeName) activeName.textContent = selected.name;
      if (activeInitials) activeInitials.textContent = selected.initials;
      if (detailHeading) detailHeading.textContent = `${selected.name.split(' ')[0]} está perto de fechar`;

      const humanActive = frame.hum > 1;
      if (humanSub) humanSub.textContent = humanActive ? 'Roberto atendendo' : 'Pulso atendendo';
      if (humanTag) {
        humanTag.textContent = humanActive ? 'Humano' : 'Morno';
        humanTag.classList.toggle('human', humanActive);
      }
      if (nextAction) nextAction.textContent = frame.orc < 2 ? 'Aguardar resposta do cliente' : 'Informar o valor';
      if (state) state.textContent = humanActive ? 'Equipe atendendo' : 'Pulso atendendo';

      stage.querySelectorAll('[data-panel-card],[data-panel-action]').forEach((element) => {
        const key = element.dataset.panelCard || element.dataset.panelAction;
        element.classList.toggle('is-target', key === frame.btn);
      });

      if (paymentValue) paymentValue.classList.toggle('mint-text', frame.paid);
      if (paymentStatus) {
        paymentStatus.textContent = frame.paid ? 'Confirmado' : 'Aguardando';
        paymentStatus.classList.toggle('mint-text', frame.paid);
      }
      if (paymentButton) {
        paymentButton.textContent = frame.paid ? 'Pagamento confirmado' : 'Confirmar pagamento';
        paymentButton.classList.toggle('is-paid', frame.paid);
      }

      if (decisionCount) decisionCount.textContent = frame.won ? '1' : '2';
      if (wonCount) wonCount.textContent = frame.won ? '3' : '2';
      movingCard?.classList.toggle('is-moved', frame.won);
      wonCard?.classList.toggle('is-won', frame.won);
      wonColumn?.classList.toggle('is-won', frame.won);

      if (toast && toastText) {
        toast.hidden = !frame.toast;
        toastText.textContent = frame.toast || '';
      }
      if (cursor) {
        cursor.style.left = `${frame.x}px`;
        cursor.style.top = `${frame.y}px`;
        cursor.classList.toggle('is-clicking', frame.click);
      }
    };

    fit();
    if ('ResizeObserver' in window) new ResizeObserver(fit).observe(viewport);
    else window.addEventListener('resize', fit, { passive: true });

    if (reducedMotion) {
      render(panelFrames[panelFrames.length - 1]);
      if (cursor) cursor.hidden = true;
      return;
    }

    const tick = () => {
      const frame = panelFrames[frameIndex];
      render(frame);
      timer = window.setTimeout(() => {
        frameIndex = (frameIndex + 1) % panelFrames.length;
        tick();
      }, frame.hold);
    };

    tick();
    window.addEventListener('pagehide', () => window.clearTimeout(timer), { once: true });
  }

  function initSequenceReplay() {
    const sequences = [...document.querySelectorAll('[data-chat-sequence], [data-panel-sequence]')];
    if (!sequences.length) return;

    if (reducedMotion || !('IntersectionObserver' in window)) {
      sequences.forEach((sequence) => sequence.classList.add('is-playing'));
      return;
    }

    const sequenceObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        entry.target.classList.toggle('is-playing', entry.isIntersecting);
      });
    }, { threshold: 0.18, rootMargin: '0px 0px -48px' });

    sequences.forEach((sequence) => sequenceObserver.observe(sequence));
  }

  initTheme();
  prepareWordReveals();
  initLoader();
  initHeader();
  initReveal();
  initReferenceHeroChat();
  initSequenceReplay();
  initReferenceAdminPanel();
  initParallax();
  initWhatsAppCtas();
  initFaq();
  initDiagnosis();
}
