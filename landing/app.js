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

  function escapeMarkup(value) {
    return String(value).replace(/[&<>"']/g, (character) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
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
    const buttons = [...document.querySelectorAll('.faq-toggle')];
    if (!buttons.length) return;

    const closeAll = () => {
      buttons.forEach((button) => {
        button.setAttribute('aria-expanded', 'false');
        const panel = document.getElementById(button.getAttribute('aria-controls'));
        if (panel) panel.hidden = true;
      });
    };

    buttons.forEach((button, index) => {
      button.addEventListener('click', () => {
        const willOpen = button.getAttribute('aria-expanded') !== 'true';
        closeAll();
        const panel = document.getElementById(button.getAttribute('aria-controls'));
        button.setAttribute('aria-expanded', String(willOpen));
        if (panel) panel.hidden = !willOpen;
      });

      button.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && button.getAttribute('aria-expanded') === 'true') {
          event.preventDefault();
          closeAll();
          return;
        }
        const jumps = { ArrowDown: 1, ArrowUp: -1, Home: -index, End: buttons.length - 1 - index };
        if (!(event.key in jumps)) return;
        event.preventDefault();
        const target = (index + jumps[event.key] + buttons.length) % buttons.length;
        buttons[target].focus();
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

  /* ---------- topo: header, menu e o celular atendendo ---------- */

  function initNav() {
    const nav = document.getElementById('nav');
    const burger = document.getElementById('burger');
    const links = document.getElementById('nav-links');
    if (!nav || !burger || !links) return;

    const setOpen = (open) => {
      nav.classList.toggle('open', open);
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', open ? 'Fechar o menu' : 'Abrir o menu');
    };

    burger.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
    links.addEventListener('click', (event) => {
      if (event.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setOpen(false);
    });
    document.addEventListener('pointerdown', (event) => {
      if (!nav.contains(event.target)) setOpen(false);
    });
  }

  const HERO_ICONS = {
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>',
    bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4Z"/><path d="M10 21h4"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  };

  function heroIcon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${HERO_ICONS[name] || ''}</svg>`;
  }

  const HERO_PHONE_HTML = `
    <div class="screen">
      <div class="ios-bar">
        <span>9:41</span>
        <span class="island" aria-hidden="true"></span>
        <span class="ics">
          <svg viewBox="0 0 18 12" fill="currentColor" aria-hidden="true"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>
          <svg viewBox="0 0 27 12" aria-hidden="true"><rect x="0.5" y="0.5" width="23" height="11" rx="3.5" fill="none" stroke="currentColor" stroke-opacity=".4"/><rect x="2" y="2" width="20" height="8" rx="2" fill="currentColor"/><rect x="24.5" y="4" width="2" height="4" rx="1" fill="currentColor" fill-opacity=".4"/></svg>
        </span>
      </div>
      <div class="ios-head">
        <span class="back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>12</span>
        <span class="av"></span>
        <span class="who"><strong></strong><span>Conta comercial</span></span>
        <span class="acts">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/></svg>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/></svg>
        </span>
      </div>
      <div class="wa-body"></div>
      <div class="ios-foot">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        <span></span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/></svg>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>
      </div>
      <span class="home-ind" aria-hidden="true"></span>
    </div>`;

  /* Conversas de demonstração. Sem preço: só o que a IA resolve sozinha e o
   * momento em que ela chama o dono. Números de horário são ilustrativos. */
  const HERO_DEMOS = [
    {
      name: 'Clínica Aurora',
      initials: 'CA',
      color: '#b5607e',
      steps: [
        { card: 'panel', time: '14:05', icon: 'chat', title: 'Nova conversa', sub: 'Ana Lima · a IA já está respondendo' },
        { dir: 'out', text: 'Oi! Vocês têm horário pra limpeza de pele essa semana?', time: '14:05' },
        { typing: 1100 },
        { dir: 'in', text: 'Oi, Ana! Tenho quinta às 10h e sexta às 15h. Qual fica melhor?', time: '14:05' },
        { card: 'panel', icon: 'tag', title: 'Respondeu com o seu catálogo', sub: 'Limpeza de pele · cerca de 1 hora' },
        { dir: 'out', text: 'Sexta às 15h', time: '14:06' },
        { card: 'agenda', icon: 'search', title: 'Consultando sexta à tarde', sub: 'Seus horários na agenda' },
        { typing: 1200 },
        { dir: 'in', text: 'Sexta às 15h está livre. Posso reservar pra você?', time: '14:06' },
        { dir: 'out', text: 'Pode!', time: '14:07' },
        { typing: 1000 },
        { dir: 'in', text: 'Prontinho, Ana! Sexta às 15h está marcada. Te espero na Clínica Aurora.', time: '14:07' },
        { card: 'agenda', icon: 'cal', title: 'Consulta marcada', sub: 'Sexta, 15h · Ana Lima · limpeza de pele', done: true },
      ],
    },
    {
      name: 'Arte Estofados',
      initials: 'AE',
      color: '#3f7a6a',
      steps: [
        { card: 'panel', time: '19:20', icon: 'chat', title: 'Nova conversa', sub: 'Marcos Souza · a IA já está respondendo' },
        { dir: 'out', text: 'Consegue fazer em 6x?', time: '19:20' },
        { typing: 1200 },
        { dir: 'in', text: 'Aqui a condição é até 3x. Vou confirmar com a equipe e já te falo!', time: '19:20' },
        { card: 'panel', icon: 'bell', title: 'A IA chamou você', sub: 'Marcos pediu 6x, fora da sua condição', action: true },
        { dir: 'in', text: 'Boa notícia, Marcos! Liberamos em 6x. Posso reservar?', time: '19:24' },
      ],
    },
  ];

  function heroCardMarkup(step) {
    const agenda = step.card === 'agenda';
    const head = agenda
      ? `<span class="gtile">${heroIcon('cal')}</span>Google Agenda`
      : '<img src="assets/pulso-mark.svg" alt="">Seu painel na Pulso';
    const time = step.time ? `<time>${step.time}</time>` : '';
    const slots = agenda && !step.done
      ? '<div class="slots"><span class="busy">9h</span><span>10h</span><span class="busy">11h</span><span>15h</span></div>'
      : '';
    const action = step.action
      ? '<div class="btns"><span>Ver</span><span class="pri">Aceitar 6x</span></div>'
      : '';
    const badge = step.done ? '<span class="stage-badge">Foi para a agenda</span>' : '';
    return `<div class="pc-top">${head}${time}</div>
      <div class="pc-row"><span class="ic ${agenda ? 'g' : ''}">${heroIcon(step.icon)}</span><span><strong>${step.title}</strong><small>${step.sub}</small></span></div>
      ${slots}${action}${badge}`;
  }

  function initHeroDemo() {
    const phone = document.getElementById('hero-phone');
    const seg = document.getElementById('seg');
    const col = document.getElementById('fcol');
    const caption = document.getElementById('f-cap');
    if (!phone || !seg || !col) return;

    phone.innerHTML = HERO_PHONE_HTML;
    const body = phone.querySelector('.wa-body');
    const nameEl = phone.querySelector('.who strong');
    const stateEl = phone.querySelector('.who span');
    const avatar = phone.querySelector('.av');
    const buttons = [...seg.querySelectorAll('button')];
    const ticks =
      '<svg viewBox="0 0 18 12" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 6 4 4 7-8"/><path d="m7 6 4 4 6-7"/></svg>';
    let timers = [];
    let current = 0;

    const stop = () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers = [];
    };
    const later = (fn, ms) => {
      timers.push(window.setTimeout(fn, ms));
    };
    const addMessage = (step) => {
      const el = document.createElement('div');
      el.className = 'wa-msg tail';
      el.dataset.dir = step.dir;
      el.innerHTML = `<span class="wa-text">${escapeMarkup(step.text)}</span><span class="wa-meta">${step.time || ''}${step.dir === 'out' ? ticks : ''}</span>`;
      body.appendChild(el);
      body.scrollTop = body.scrollHeight;
    };
    const typingBubble = () => {
      const el = document.createElement('div');
      el.className = 'wa-msg wa-typing tail';
      el.dataset.dir = 'in';
      el.innerHTML = '<i></i><i></i><i></i>';
      body.appendChild(el);
      body.scrollTop = body.scrollHeight;
      return el;
    };
    const setCard = (step) => {
      const html = heroCardMarkup(step);
      [col, caption].forEach((host) => {
        if (!host) return;
        host.innerHTML = '';
        const card = document.createElement('div');
        card.className = 'pcard';
        card.innerHTML = html;
        host.appendChild(card);
      });
    };
    const stepGap = (step) => {
      if (step.typing) return step.typing;
      if (step.card) return 1900;
      return step.dir === 'in' ? 2100 : 1400;
    };

    const play = (demo, index) => {
      if (index >= demo.steps.length) {
        later(() => setDemo((current + 1) % HERO_DEMOS.length), 3800);
        return;
      }
      const step = demo.steps[index];
      if (step.card) setCard(step);
      else if (!step.typing) addMessage(step);
      let bubble = null;
      if (step.typing) {
        bubble = typingBubble();
        stateEl.textContent = 'digitando…';
      }
      const gap = stepGap(step);
      later(() => {
        if (bubble) bubble.remove();
        if (step.typing) stateEl.textContent = 'Conta comercial';
        play(demo, index + 1);
      }, gap);
    };

    const renderStill = (demo) => {
      demo.steps.forEach((step) => {
        if (step.card) setCard(step);
        else if (!step.typing) addMessage(step);
      });
    };

    const setDemo = (index) => {
      stop();
      current = index;
      const demo = HERO_DEMOS[index];
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
      body.innerHTML = '';
      col.innerHTML = '';
      if (caption) caption.innerHTML = '';
      nameEl.textContent = demo.name;
      avatar.textContent = demo.initials;
      avatar.style.setProperty('--av', demo.color);
      stateEl.textContent = 'Conta comercial';
      if (reducedMotion) {
        renderStill(demo);
        return;
      }
      later(() => play(demo, 0), 280);
    };

    seg.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (button) setDemo(Number(button.dataset.i));
    });

    if (reducedMotion || !('IntersectionObserver' in window)) {
      setDemo(0);
      return;
    }

    const hero = document.querySelector('.site-hero');
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setDemo(current);
          else stop();
        });
      },
      { threshold: 0.12 },
    );
    if (hero) observer.observe(hero);
    else setDemo(0);
  }

  function initRotatingWord() {
    const rot = document.querySelector('.rot');
    if (!rot || reducedMotion) return;
    const words = [...rot.querySelectorAll('span')];
    if (words.length < 2) return;
    let index = 0;
    window.setInterval(() => {
      words[index].classList.remove('on');
      index = (index + 1) % words.length;
      words[index].classList.add('on');
    }, 2600);
  }

  const panelBaseFrame = { x: 560, y: 300, click: false, row: 0, btn: null, orc: 2, pag: 1, hum: 1, quentes: 3, vendas: 2, won: false, toast: null, paid: false, hold: 1500 };
  const panelRawFrames = [
    {},
    { x: 300, y: 367, row: 1, hold: 1100 },
    { x: 300, y: 367, row: 1, click: true, hold: 700 },
    { x: 920, y: 460, row: 1, btn: 'assumir', hold: 1100 },
    { x: 920, y: 460, row: 1, btn: 'assumir', click: true, hum: 2, toast: 'Conversa assumida por Daniel Prado', hold: 900 },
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

  /* ---------- como funciona: passos, celular e cartão do painel ---------- */

  /* Exemplos de conversa: sem preço, sem cliente real. O celular é rotulado
   * como exemplo na própria seção. */
  const HOW_STEPS = [
    {
      msgs: [
        { dir: 'in', text: 'Oi! Vocês atendem no sábado?', time: '09:12' },
        { dir: 'out', text: 'Oi! Atendemos até 13h no sábado. Quer marcar um horário?', time: '09:12' },
      ],
      card: { card: 'panel', time: '09:12', icon: 'chat', title: 'Nova conversa', sub: 'A Pulso respondeu na hora' },
    },
    {
      msgs: [
        { dir: 'in', text: 'Quanto custa a limpeza de pele?', time: '09:13' },
        { dir: 'out', text: 'O valor é o do nosso catálogo, com o desconto no Pix que a empresa definiu. Quer que eu reserve?', time: '09:13' },
      ],
      card: { card: 'panel', icon: 'tag', title: 'Respondeu pelo catálogo', sub: 'Preço e condição definidos pela empresa' },
    },
    {
      msgs: [
        { dir: 'in', text: 'Consigo parcelar em 6x?', time: '09:14' },
        { dir: 'out', text: 'Essa condição eu preciso confirmar com a equipe. Já te aviso por aqui.', time: '09:14' },
      ],
      card: { card: 'panel', icon: 'bell', title: 'A Pulso chamou você', sub: 'Pedido fora da regra · precisa da sua decisão', action: true },
    },
    {
      msgs: [
        { dir: 'in', text: 'Mandei o comprovante', time: '09:30' },
        { dir: 'out', text: 'Recebi! Vou pedir para conferirem e já te confirmo.', time: '09:30' },
      ],
      card: { card: 'panel', icon: 'check', title: 'Pagamento para conferir', sub: 'Comprovante recebido · aguarda uma pessoa autorizada' },
    },
  ];

  const EXAMPLE_DEMO = {
    name: 'Clínica Aurora',
    initials: 'CA',
    color: '#b5607e',
    msgs: [
      { dir: 'in', text: 'Oi! Vocês fazem limpeza de pele?', time: '09:12' },
      { dir: 'out', text: 'Fazemos sim! Tenho quinta às 10h e sexta às 15h. Qual fica melhor?', time: '09:12' },
      { dir: 'in', text: 'Sexta às 15h', time: '09:13' },
      { dir: 'out', text: 'Sexta às 15h está livre. Posso reservar pra você?', time: '09:13' },
      { dir: 'in', text: 'Pode!', time: '09:14' },
      { dir: 'out', text: 'Prontinho! Sexta às 15h está marcada. Te espero na Clínica Aurora.', time: '09:14' },
    ],
  };

  const WA_TICKS =
    '<svg viewBox="0 0 18 12" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 6 4 4 7-8"/><path d="m7 6 4 4 6-7"/></svg>';

  function waMessageMarkup(message) {
    const ticks = message.dir === 'out' ? WA_TICKS : '';
    return `<span class="wa-text">${escapeMarkup(message.text)}</span><span class="wa-meta">${message.time || ''}${ticks}</span>`;
  }

  function fillPhone(phone, messages) {
    const body = phone.querySelector('.wa-body');
    if (!body) return;
    body.innerHTML = '';
    messages.forEach((message) => {
      const element = document.createElement('div');
      element.className = 'wa-msg tail';
      element.dataset.dir = message.dir;
      element.innerHTML = waMessageMarkup(message);
      body.append(element);
    });
  }

  function initHowDemo() {
    const steps = document.getElementById('how-steps');
    const phone = document.getElementById('how-phone');
    const card = document.getElementById('how-card');
    if (!steps || !phone || !card) return;

    phone.innerHTML = HERO_PHONE_HTML;
    const nameEl = phone.querySelector('.who strong');
    const stateEl = phone.querySelector('.who span');
    const avatar = phone.querySelector('.av');
    const buttons = [...steps.querySelectorAll('[role="tab"]')];
    if (nameEl) nameEl.textContent = 'Clínica Aurora';
    if (stateEl) stateEl.textContent = 'Conta comercial';
    if (avatar) {
      avatar.textContent = 'CA';
      avatar.style.setProperty('--av', '#b5607e');
    }

    let current = -1;
    const render = (index) => {
      if (index === current) return;
      current = index;
      const data = HOW_STEPS[index];
      buttons.forEach((button, i) => button.setAttribute('aria-selected', String(i === index)));
      fillPhone(phone, data.msgs);
      card.innerHTML = `<div class="pcard">${heroCardMarkup(data.card)}</div>`;
    };

    steps.addEventListener('click', (event) => {
      const button = event.target.closest('[role="tab"]');
      if (button) render(Number(button.dataset.i));
    });
    steps.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) return;
      event.preventDefault();
      const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
      const next = (current + (forward ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
      render(next);
    });

    render(0);
  }

  function initExamplePhone() {
    const phone = document.getElementById('example-phone');
    if (!phone) return;
    phone.innerHTML = HERO_PHONE_HTML;
    const nameEl = phone.querySelector('.who strong');
    const stateEl = phone.querySelector('.who span');
    const avatar = phone.querySelector('.av');
    if (nameEl) nameEl.textContent = EXAMPLE_DEMO.name;
    if (stateEl) stateEl.textContent = 'Conta comercial';
    if (avatar) {
      avatar.textContent = EXAMPLE_DEMO.initials;
      avatar.style.setProperty('--av', EXAMPLE_DEMO.color);
    }
    fillPhone(phone, EXAMPLE_DEMO.msgs);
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

  initNav();
  prepareWordReveals();
  initLoader();
  initHeader();
  initReveal();
  initHeroDemo();
  initHowDemo();
  initExamplePhone();
  initRotatingWord();
  initSequenceReplay();
  initReferenceAdminPanel();
  initParallax();
  initWhatsAppCtas();
  initFaq();
  initDiagnosis();
}
