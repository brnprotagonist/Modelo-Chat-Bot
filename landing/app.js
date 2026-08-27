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
  const diagnosisSteps = [
    {
      question: 'O que mais pesa no seu WhatsApp hoje?',
      help: 'Marque só uma.',
      options: [
        ['demora', 'Demoro para responder'],
        ['perco-mensagens', 'Perco mensagens no meio do movimento'],
        ['orcamento-manual', 'Faço orçamento manualmente'],
        ['qualificacao', 'Não sei quais clientes estão prontos para comprar'],
      ],
    },
    {
      question: 'Quem atende os clientes hoje?',
      help: 'Isso mostra onde a fila realmente trava.',
      options: [
        ['solo', 'Eu mesmo faço praticamente tudo'],
        ['equipe', 'Tenho uma pequena equipe atendendo'],
        ['varias-pessoas', 'Várias pessoas entram nas conversas'],
      ],
    },
    {
      question: 'Como funciona o preço do que você vende?',
      help: 'O bot precisa saber quando pode responder e quando deve pedir uma decisão.',
      options: [
        ['preco-fixo', 'Tenho preços fixos ou tabelados'],
        ['preco-variavel', 'O valor depende de cada caso'],
        ['preco-misto', 'Tenho os dois modelos'],
      ],
    },
    {
      question: 'O que você mais gostaria que o bot resolvesse primeiro?',
      help: 'Escolha o primeiro gargalo que vale tirar da sua rotina.',
      options: [
        ['responder', 'Responder clientes na hora'],
        ['qualificacao', 'Qualificar e priorizar leads'],
        ['orcamento-manual', 'Preparar o caminho para orçamento'],
        ['fluxo-completo', 'Atender, qualificar e conduzir até o fechamento'],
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

  function initBilling() {
    const buttons = [...document.querySelectorAll('[data-billing]')];
    const note = document.getElementById('billing-note');
    if (!buttons.length || !note) return;

    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        const annual = button.dataset.billing === 'annual';
        buttons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        note.textContent = annual
          ? 'Valores anuais serão publicados quando a operação do piloto estiver medida. Nenhum desconto foi definido ainda.'
          : 'Valores mensais serão publicados quando a operação do piloto estiver medida.';
      });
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
      const result = buildDiagnosisResult(answers.filter(Boolean));
      app.innerHTML = `
        <div class="diagnosis-result">
          <span class="result-focus">${result.focus}</span>
          <h3>${result.title}</h3>
          <p>${result.body}</p>
          <div class="result-actions">
            <a class="button" href="#precos">Ver como começar <span aria-hidden="true">›</span></a>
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
    { side: 'out', text: 'Oi! Reformamos sim 🙌 Me manda uma foto do sofá e a medida aproximada?' },
    { side: 'in', text: 'tem uns 2,80m. quero trocar o tecido' },
    { side: 'out', text: 'Perfeito. Em linho fica R$ 1.480 com espuma nova, prazo de 12 dias. Quer que eu reserve a agenda?' },
    { side: 'in', text: 'quero sim, pode mandar o Pix' },
    { side: 'out', text: 'Mandei a chave aí em cima. Assim que cair eu te confirmo por aqui ✅' },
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

  const panelBaseFrame = { x: 560, y: 300, click: false, row: 0, btn: null, orc: 4, pag: 2, hum: 1, quentes: 3, vendas: 2, won: false, toast: null, paid: false, hold: 1500 };
  const panelRawFrames = [
    {},
    { x: 300, y: 367, row: 1, hold: 1100 },
    { x: 300, y: 367, row: 1, click: true, hold: 700 },
    { x: 920, y: 460, row: 1, btn: 'assumir', hold: 1100 },
    { x: 920, y: 460, row: 1, btn: 'assumir', click: true, hum: 2, toast: 'Conversa assumida por Roberto Silva', hold: 900 },
    { x: 304, y: 628, row: 1, btn: 'orc', toast: null, hold: 1200 },
    { x: 304, y: 628, row: 1, btn: 'orc', click: true, orc: 3, toast: 'Orçamento #1042 enviado · R$ 1.200', hold: 900 },
    { x: 592, y: 628, row: 1, btn: 'pag', toast: null, hold: 1200 },
    { x: 592, y: 628, row: 1, btn: 'pag', click: true, pag: 1, paid: true, toast: 'Pagamento confirmado · R$ 600', hold: 900 },
    { x: 950, y: 566, row: 1, paid: true, won: true, vendas: 3, quentes: 2, toast: 'Reforma sofá movida para WON', hold: 1800 },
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
    const detailName = stage.querySelector('[data-panel-detail-name]');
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
      if (detailName) detailName.textContent = selected.name;

      const humanActive = frame.hum > 1;
      if (humanSub) humanSub.textContent = humanActive ? 'Roberto atendendo' : 'IA atendendo';
      if (humanTag) {
        humanTag.textContent = humanActive ? 'Humano' : 'Morno';
        humanTag.classList.toggle('human', humanActive);
      }
      if (nextAction) nextAction.textContent = frame.orc < 4 ? 'Aguardar aceite do cliente' : 'Informar preço';
      if (state) state.textContent = humanActive ? 'HUMANO_ATIVO · #1042' : 'IA_ACTIVE · #1042';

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
  initBilling();
  initFaq();
  initDiagnosis();
}
