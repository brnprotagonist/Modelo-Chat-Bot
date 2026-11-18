/* Pulso · protótipo do painel (v2) — navegação, estados e animações. */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const isMobile = () => window.matchMedia('(max-width: 768px)').matches;
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const screenTitles = { hoje: 'Hoje', conversas: 'Conversas', assistente: 'Meu Assistente' };
  const screens = ['hoje', 'conversas', 'assistente'];

  const metricsByPeriod = {
    hoje: {
      conversas: '6',
      vendas: '1',
      conversao: '16,7%',
      ia: '7 s',
      humano: '18 min',
      pendencias: '3',
    },
    7: {
      conversas: '38',
      vendas: '6',
      conversao: '15,8%',
      ia: '8 s',
      humano: '24 min',
      pendencias: '3',
    },
    30: {
      conversas: '164',
      vendas: '27',
      conversao: '16,5%',
      ia: '9 s',
      humano: '31 min',
      pendencias: '3',
    },
  };

  // ---------- navegação ----------

  let currentScreen = 'hoje';

  function setScreen(name, { updateHash = true } = {}) {
    if (!screens.includes(name)) name = 'hoje';
    currentScreen = name;
    document.body.dataset.screen = name;
    screens.forEach((screen) => {
      const node = $(`#screen-${screen}`);
      if (node) node.hidden = screen !== name;
    });
    $$('[data-nav]').forEach((link) => {
      const active = link.dataset.nav === name;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const topbarTitle = $('#topbarTitle');
    if (topbarTitle) topbarTitle.textContent = screenTitles[name];
    document.title = `${screenTitles[name]} · Pulso`;
    document.body.dataset.mobileChat = 'no';
    if (name !== 'conversas') closeDrawer();
    if (isMobile()) setWorkspacePane('right', false);
    if (name !== 'conversas') stopCountdown();
    resetProtoState();
    if (updateHash && window.location.hash !== `#${name}`) {
      history.replaceState(null, '', `#${name}`);
    }
    window.scrollTo(0, 0);
  }

  function readHash() {
    const hash = window.location.hash.replace('#', '');
    return screens.includes(hash) ? hash : 'hoje';
  }

  $$('[data-nav]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const target = link.dataset.nav;
      setScreen(target);
      if (target === 'conversas') {
        closeDrawer();
      }
    });
  });

  window.addEventListener('hashchange', () => setScreen(readHash(), { updateHash: false }));

  // ---------- menu lateral / gaveta ----------

  function setMenuCollapsed(collapsed) {
    document.body.dataset.menu = collapsed ? 'collapsed' : 'expanded';
    const toggle = $('#menuToggle');
    if (toggle) {
      toggle.setAttribute('aria-label', collapsed ? 'Expandir menu' : 'Recolher menu');
      toggle.title = collapsed ? 'Expandir menu ([)' : 'Recolher menu ([)';
    }
    const stateButton = $('[data-proto-state="menu"]');
    if (stateButton && !$('#protoPanel').hidden) {
      stateButton.classList.toggle('is-active', collapsed);
      if (collapsed) {
        $$('[data-proto-state]').forEach((button) => {
          if (button.dataset.protoState !== 'menu') button.classList.remove('is-active');
        });
      }
    }
  }

  $('#menuToggle').addEventListener('click', () => {
    setMenuCollapsed(document.body.dataset.menu !== 'collapsed');
  });

  function openDrawer() {
    document.body.dataset.drawer = 'open';
    const scrim = $('#drawerScrim');
    scrim.hidden = false;
    requestAnimationFrame(() => scrim.classList.add('is-visible'));
  }

  function closeDrawer() {
    if (document.body.dataset.drawer !== 'open') return;
    document.body.dataset.drawer = 'closed';
    const scrim = $('#drawerScrim');
    scrim.classList.remove('is-visible');
    window.setTimeout(() => {
      scrim.hidden = true;
    }, 200);
  }

  $('#drawerOpen').addEventListener('click', openDrawer);
  $('#mobileMenu').addEventListener('click', openDrawer);
  $('#drawerScrim').addEventListener('click', closeDrawer);

  // ---------- Hoje: período ----------

  $$('[data-period]').forEach((button) => {
    button.addEventListener('click', () => {
      const period = button.dataset.period;
      $$('[data-period]').forEach((item) => {
        const active = item === button;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-pressed', String(active));
      });
      const values = metricsByPeriod[period];
      Object.entries(values).forEach(([key, value]) => {
        const node = $(`[data-metric="${key}"]`);
        if (node) node.textContent = value;
      });
    });
  });

  // ---------- Conversas: dados de exemplo ----------

  const conversations = {
    carla: {
      name: 'Carla Menezes',
      initials: 'CM',
      phone: '+55 11 98812-4470',
      avatarClass: '',
      etapa: 'Aguardando orçamento',
      temperature: 'Lead quente',
      interest: 'Portão basculante 3,20 m para garagem.',
      resumo:
        'Viu o anúncio no Instagram, tem o vão medido e quer instalação em Itaquaquecetuba. Pediu o valor e aguarda retorno.',
      motivo: 'Pediu preço, informou a medida e aceitou esperar o retorno humano.',
      next: '<strong>Definir o valor do orçamento</strong> e enviar pelo card do CRM.',
      tags: ['Aguardando orçamento', 'Garagem', 'Instagram'],
      state: 'pendencia',
      messages: [
        [
          'in',
          'Oi! Vi o anúncio de vocês no Instagram. Vocês instalam portão basculante em Itaquaquecetuba?',
          '09:12',
        ],
        [
          'out',
          'Oi, Carla! Instalamos sim. Para eu te passar um valor certo, me conta a largura do vão e se o portão é para carro ou caminhonete?',
          '09:12',
        ],
        ['in', 'O vão tem 3,20 m. É para um carro só.', '09:14'],
        [
          'out',
          'Perfeito. Para esse modelo eu preciso confirmar o valor com o Daniel. Já avisei ele aqui e te respondo ainda hoje.',
          '09:14',
        ],
        ['system', 'Pendência aberta · orçamento aguardando valor', '09:16'],
        ['in', 'Tá bom, fico no aguardo.', '09:16'],
      ],
    },
    jonas: {
      name: 'Jonas Ribeiro',
      initials: 'JR',
      phone: '+55 11 97420-1180',
      avatarClass: 'avatar-green',
      etapa: 'Comprovante enviado',
      temperature: 'Lead quente',
      interest: 'Portão de correr 4 m com motor.',
      resumo:
        'Fechou o orçamento de R$ 4.890 e enviou o comprovante do Pix. Aguarda confirmação de pagamento.',
      motivo: 'Aceitou o valor, combinou a instalação e enviou comprovante.',
      next: '<strong>Confirmar o pagamento</strong> no card do CRM antes de marcar Comprou.',
      tags: ['Comprovante enviado', 'Pix', 'Instalação'],
      state: 'pendencia',
      messages: [
        [
          'out',
          'Jonas, o orçamento do portão de correr 4 m com motor ficou em R$ 4.890, com instalação inclusa.',
          '08:20',
        ],
        ['in', 'Fechado. Vou fazer o Pix agora.', '08:31'],
        ['in', 'Enviei o comprovante do Pix.', '08:54'],
        ['system', 'Pendência aberta · pagamento aguardando verificação', '08:54'],
      ],
    },
    marina: {
      name: 'Marina Alves',
      initials: 'MA',
      phone: '+55 11 96233-5077',
      avatarClass: 'avatar-amber',
      etapa: 'Em atendimento',
      temperature: 'Lead morno',
      interest: 'Garantia do motor instalado em maio.',
      resumo:
        'O motor apresentou ruído e ela pediu atendimento humano. Quer falar sobre a garantia.',
      motivo: 'Assunto sensível de garantia exige decisão humana.',
      next: '<strong>Responder pelo WhatsApp</strong> sobre a garantia e registrar a resolução.',
      tags: ['Em atendimento', 'Garantia', 'Humano'],
      state: 'humano',
      messages: [
        ['in', 'Oi, o motor do portão começou a fazer um ruído estranho.', '08:35'],
        [
          'out',
          'Oi, Marina. Sinto muito por isso. Vou chamar uma pessoa da equipe para te ajudar com a garantia.',
          '08:36',
        ],
        ['in', 'Preciso falar com uma pessoa.', '08:41'],
        [
          'system',
          'Você assumiu pelo WhatsApp · a IA volta 15 min após sua última mensagem',
          '08:42',
        ],
        [
          'out',
          'Oi, Marina, sou o Daniel. Pode me mandar um vídeo do ruído? Vou resolver hoje.',
          '08:45',
        ],
      ],
    },
    rafael: {
      name: 'Rafael Souza',
      initials: 'RS',
      phone: '+55 11 95510-2244',
      avatarClass: '',
      etapa: 'Orçamento enviado',
      temperature: 'Lead morno',
      interest: 'Automação para portão existente.',
      resumo: 'Tem portão manual e quer automatizar. Recebeu o orçamento e ainda não respondeu.',
      motivo: 'Pediu automação, recebeu valor e segue avaliando.',
      next: '<strong>Aguardar resposta</strong> até amanhã; se não responder, a IA retoma com contexto.',
      tags: ['Orçamento enviado', 'Automação'],
      state: 'ia',
      messages: [
        ['in', 'Consigo automatizar um portão que já é manual?', 'Ontem'],
        [
          'out',
          'Consegue sim. Para um portão de até 3,5 m, a automação com motor fica em R$ 2.350 instalada.',
          'Ontem',
        ],
        ['out', 'Consigo instalar na sexta. Quer que eu reserve o horário?', 'Ontem'],
        ['in', 'Vou ver com a esposa e te falo.', 'Ontem'],
      ],
    },
    lu: {
      name: 'Luciana Serra',
      initials: 'LS',
      phone: '+55 11 93322-8899',
      avatarClass: 'avatar-blue',
      etapa: 'Comprou',
      temperature: 'Cliente',
      interest: 'Portão social 2,10 m.',
      resumo: 'Comprou o portão social e pagou via Pix. Instalação agendada para 22/11.',
      motivo: 'Pagamento confirmado pelo botão Confirmar pagamento.',
      next: '<strong>Acompanhar a instalação</strong> de 22/11.',
      tags: ['Comprou', 'Pix'],
      state: 'ia',
      messages: [
        ['in', 'Fechado, obrigada!', 'Ontem'],
        [
          'out',
          'Pagamento confirmado, Luciana. Instalação agendada para sexta, dia 22, entre 8h e 10h.',
          'Ontem',
        ],
        ['in', 'Perfeito, até sexta.', 'Ontem'],
      ],
    },
    pedro: {
      name: 'Pedro Matos',
      initials: 'PM',
      phone: '+55 11 94555-1212',
      avatarClass: 'avatar-blue',
      etapa: 'Orçamento enviado',
      temperature: 'Lead morno',
      interest: 'Portão basculante 2,80 m.',
      resumo: 'Recebeu o orçamento de R$ 4.200 e disse que vai pensar. Sem resposta desde ontem.',
      motivo: 'Pediu o valor e está comparando com outro fornecedor.',
      next: '<strong>Aguardar</strong>; a IA retoma amanhã sem repetir desconto.',
      tags: ['Orçamento enviado', 'Basculante'],
      state: 'ia',
      messages: [
        ['out', 'Pedro, o portão basculante de 2,80 m fica em R$ 4.200 com instalação.', 'Ontem'],
        ['in', 'Vou pensar e te aviso.', 'Ontem'],
      ],
    },
    ana: {
      name: 'Ana Nogueira',
      initials: 'AN',
      phone: '+55 11 98333-7001',
      avatarClass: 'avatar-amber',
      etapa: 'Sem interesse',
      temperature: 'Lead frio',
      interest: 'Portão basculante 3 m.',
      resumo: 'Disse que o valor ficou acima do orçamento dela e encerrou a conversa.',
      motivo: 'Recusou a compra de forma clara.',
      next: '<strong>Sem ação</strong>; a IA pode retomar se ela voltar com interesse.',
      tags: ['Sem interesse', 'Preço'],
      state: 'ia',
      messages: [
        ['out', 'O portão de 3 m com motor fica em R$ 4.890, instalação inclusa.', '2 dias'],
        ['in', 'Ficou acima do meu orçamento, sem interesse no momento.', '2 dias'],
      ],
    },
  };

  let currentConversation = 'carla';
  let currentState = 'pendencia';

  const stateCopy = {
    ia: {
      title: 'IA atendendo',
      text: 'A IA está conduzindo a conversa e responde em segundos.',
      side: 'Responde em ~8 s',
      details: 'AI_ACTIVE · IA atendendo',
    },
    pendencia: {
      title: 'Pendência aberta · responda pelo WhatsApp',
      text: 'A IA está em silêncio. Responda pelo app do WhatsApp Business.',
      side: 'Aguardando você há 12 min',
      details: 'HUMAN_ACTIVE · pendência aberta',
    },
    humano: {
      title: 'Você está atendendo · a IA volta em 12 min',
      text: 'Cada mensagem sua no app reinicia os 15 minutos.',
      side: '12:00',
      details: 'HUMAN_ACTIVE · você está atendendo',
    },
  };

  const pulseOrder = ['ia', 'pendencia', 'humano'];
  let countdownTimer = null;
  let countdownSeconds = 12 * 60;

  function messageHtml(kind, text, time) {
    if (kind === 'system') {
      const [chip, ...rest] = text.split(' · ');
      return `<div class="msg-system"><span class="chip chip-purple">${chip}</span><span>${rest.join(' · ')}</span></div>`;
    }
    const out = kind === 'out';
    return `<div class="msg ${out ? 'msg-out' : 'msg-in'}"><p>${text}</p><span class="msg-time">${time}${out ? ' <span class="msg-check">✓✓</span>' : ''}</span></div>`;
  }

  function renderConversation(id) {
    const data = conversations[id];
    if (!data) return;
    currentConversation = id;
    $$('.conv-item').forEach((item) =>
      item.classList.toggle('is-active', item.dataset.conv === id),
    );

    $('#chatName').textContent = data.name;
    $('#chatPhone').textContent = data.phone;
    const avatar = $('#chatAvatar');
    avatar.textContent = data.initials;
    avatar.className = `avatar ${data.avatarClass}`.trim();
    $('#chatEtapa').textContent = data.etapa;

    const detailsAvatar = $('#detailsAvatar');
    detailsAvatar.textContent = data.initials;
    detailsAvatar.className = `avatar avatar-lg ${data.avatarClass}`.trim();
    $('#detailsName').textContent = data.name;
    $('#detailsPhone').textContent = data.phone;
    $('#detailsTemp').textContent = data.temperature;
    $('#detailsInterest').textContent = data.interest;
    $('#detailsResumo').textContent = data.resumo;
    $('#detailsMotivo').textContent = data.motivo;
    $('#detailsNext').innerHTML = data.next;
    $('#detailsTags').innerHTML = data.tags
      .map(
        (tag, index) =>
          `<span class="chip ${index === 0 ? 'chip-purple' : 'chip-ghost'}">${tag}</span>`,
      )
      .join('');

    $('#chatScroll').innerHTML =
      '<div class="day-divider"><span>Hoje</span></div>' +
      data.messages.map(([kind, text, time]) => messageHtml(kind, text, time)).join('');

    setConversationState(data.state, { instant: true });
    if (isMobile()) {
      document.body.dataset.mobileChat = 'yes';
      setWorkspacePane('right', false);
    }
  }

  function stopCountdown() {
    if (countdownTimer) {
      window.clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function setConversationState(state, { instant = false } = {}) {
    stopCountdown();
    currentState = state;
    const banner = $('#stateBanner');
    banner.dataset.state = state;
    $('#stateTitle').textContent = stateCopy[state].title;
    $('#stateText').textContent = stateCopy[state].text;
    $('#stateSide').textContent = stateCopy[state].side;
    $('#detailsState').textContent = stateCopy[state].details;

    if (state === 'humano') {
      countdownSeconds = 12 * 60;
      const tick = () => {
        const minutes = Math.floor(countdownSeconds / 60);
        const seconds = String(countdownSeconds % 60).padStart(2, '0');
        $('#stateSide').textContent = `${minutes}:${seconds}`;
        $('#stateTitle').textContent = `Você está atendendo · a IA volta em ${minutes} min`;
        countdownSeconds = Math.max(0, countdownSeconds - 1);
      };
      tick();
      countdownTimer = window.setInterval(tick, 1000);
    }

    if (!instant && !reduceMotion()) {
      banner.classList.remove('is-switching');
      void banner.offsetWidth;
      banner.classList.add('is-switching');
      window.setTimeout(() => banner.classList.remove('is-switching'), 420);
    }
  }

  $('#cycleState').addEventListener('click', () => {
    const index = pulseOrder.indexOf(currentState);
    const next = pulseOrder[(index + 1) % pulseOrder.length];
    setConversationState(next);
    showToast(
      next === 'humano'
        ? 'Você assumiu pelo WhatsApp. A IA volta 15 min após sua última mensagem.'
        : next === 'pendencia'
          ? 'Pendência aberta: a IA fica em silêncio até você responder.'
          : 'A IA voltou a atender esta conversa.',
    );
  });

  $$('.conv-item').forEach((item) => {
    item.addEventListener('click', () => {
      renderConversation(item.dataset.conv);
      if (isMobile()) window.scrollTo(0, 0);
    });
  });

  $('#backToList').addEventListener('click', () => {
    document.body.dataset.mobileChat = 'no';
  });

  // filtros e busca

  function applyConversationFilters() {
    const activeFilter = $('.filter.is-active')?.dataset.filter || 'todos';
    const term = $('#convSearch').value.trim().toLowerCase();
    let visible = 0;
    $$('.conv-item').forEach((item) => {
      const data = conversations[item.dataset.conv];
      const matchesTerm =
        !term ||
        data.name.toLowerCase().includes(term) ||
        data.etapa.toLowerCase().includes(term) ||
        item.textContent.toLowerCase().includes(term);
      let matchesFilter = true;
      if (activeFilter === 'quentes') matchesFilter = /quente/i.test(data.temperature);
      if (activeFilter === 'adm') matchesFilter = /orçamento|comprovante/.test(data.etapa);
      if (activeFilter === 'humano') matchesFilter = data.state !== 'ia';
      if (activeFilter === 'ia') matchesFilter = data.state === 'ia';
      const show = matchesTerm && matchesFilter;
      item.hidden = !show;
      if (show) visible += 1;
    });
    const existing = $('#convNone');
    if (!visible) {
      if (!existing) {
        const note = document.createElement('p');
        note.id = 'convNone';
        note.className = 'list-foot';
        note.textContent = 'Nenhuma conversa neste filtro.';
        $('#convList').appendChild(note);
      }
    } else if (existing) {
      existing.remove();
    }
  }

  $$('.filter').forEach((button) => {
    button.addEventListener('click', () => {
      $$('.filter').forEach((item) => item.classList.toggle('is-active', item === button));
      applyConversationFilters();
    });
  });
  $('#convSearch').addEventListener('input', applyConversationFilters);

  // painéis recolhíveis

  function setWorkspacePane(side, open) {
    const workspace = $('#workspace');
    workspace.dataset[side] = open ? 'open' : 'closed';
    const rail = side === 'left' ? $('#railLeft') : $('#railRight');
    if (rail) rail.hidden = open;
    if (side === 'right' && !isMobile()) {
      $('#toggleRight').setAttribute(
        'title',
        open ? 'Recolher detalhes (])' : 'Abrir detalhes (])',
      );
    }
  }

  function togglePane(side) {
    const workspace = $('#workspace');
    const open = workspace.dataset[side] !== 'open';
    setWorkspacePane(side, open);
  }

  $('#collapseLeft').addEventListener('click', () => togglePane('left'));
  $('#collapseRight').addEventListener('click', () => {
    if (isMobile()) setWorkspacePane('right', false);
    else togglePane('right');
  });
  $('#railLeft').addEventListener('click', () => setWorkspacePane('left', true));
  $('#railRight').addEventListener('click', () => setWorkspacePane('right', true));
  $('#toggleRight').addEventListener('click', () => {
    if (isMobile()) {
      const open = $('#workspace').dataset.right !== 'open';
      setWorkspacePane('right', open);
    } else {
      togglePane('right');
    }
  });

  // ---------- Assistente: autosave ----------

  const answer = $('#answer');
  const saveState = $('#saveState');
  const saveText = $('#saveText');
  let saveTimer = null;
  let saveTicker = null;
  let savedSeconds = 2;

  function stopSaveTicker() {
    if (saveTicker) {
      window.clearInterval(saveTicker);
      saveTicker = null;
    }
  }

  function startSaveTicker() {
    stopSaveTicker();
    saveTicker = window.setInterval(() => {
      savedSeconds += 1;
      saveText.textContent = `Salvo há ${savedSeconds} s`;
    }, 1000);
  }

  function markSaving() {
    stopSaveTicker();
    saveState.dataset.state = 'saving';
    saveText.textContent = 'Salvando…';
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveState.dataset.state = 'saved';
      savedSeconds = 2;
      saveText.textContent = 'Salvo há 2 s';
      startSaveTicker();
    }, 900);
  }

  answer.addEventListener('input', markSaving);

  answer.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') markSaving();
  });

  if (!reduceMotion()) {
    window.setTimeout(() => {
      if (saveState.dataset.state === 'saved' && savedSeconds === 2) startSaveTicker();
    }, 5000);
  }

  $('#useExample').addEventListener('click', () => {
    const text = $('#exampleBlock p').textContent.replace(/^“|”$/g, '');
    answer.value = text;
    answer.focus();
    markSaving();
    showToast('Exemplo aplicado ao rascunho.');
  });

  $('#nextQuestion').addEventListener('click', () => {
    markSaving();
    showToast('Resposta salva. Próxima pergunta: horário de atendimento.');
  });

  document.body.dataset.tab = 'interview';
  $$('.mobile-tabs button').forEach((button) => {
    button.addEventListener('click', () => {
      document.body.dataset.tab = button.dataset.tab;
      $$('.mobile-tabs button').forEach((item) => {
        item.setAttribute('aria-selected', String(item === button));
      });
      if (button.dataset.tab === 'test') $('#testInput').focus();
    });
  });

  // ---------- Assistente: teste com cara de WhatsApp ----------

  const waChat = $('#waChat');
  const waTyping = $('#waTyping');
  const testForm = $('#testForm');
  const testInput = $('#testInput');
  let typingTimer = null;

  const aiReplies = [
    'Consigo instalar sim. Para o portão de 3 m, o valor fica em R$ 4.890 com motor e instalação inclusa. Quer marcar uma medição gratuita?',
    'Trabalhamos com portão basculante, de correr e automação. Para eu te passar o valor certo, me conta a largura do vão?',
    'O prazo de instalação é de 5 dias úteis depois da medição. Posso reservar uma visita para esta semana.',
    'O pagamento pode ser no Pix ou em até 3 vezes sem juros no cartão. A instalação é agendada depois da confirmação.',
  ];
  let replyIndex = 0;

  function appendWaMessage(kind, text) {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const node = document.createElement('div');
    node.className = `wa-msg wa-${kind}`;
    node.innerHTML = `<p></p><span class="wa-time">${time}${kind === 'out' ? ' <span class="wa-check">✓✓</span>' : ''}</span>`;
    node.querySelector('p').textContent = text;
    waChat.insertBefore(node, waTyping);
    waChat.scrollTop = waChat.scrollHeight;
  }

  function showTyping(show) {
    waTyping.hidden = !show;
    $('#waStatus').textContent = show ? 'digitando…' : 'online agora';
    if (show) waChat.scrollTop = waChat.scrollHeight;
  }

  testForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = testInput.value.trim();
    if (!text) {
      testInput.focus();
      return;
    }
    appendWaMessage('in', text);
    testInput.value = '';
    window.clearTimeout(typingTimer);
    typingTimer = window.setTimeout(() => showTyping(true), 220);
    typingTimer = window.setTimeout(() => {
      showTyping(false);
      appendWaMessage('out', aiReplies[replyIndex % aiReplies.length]);
      replyIndex += 1;
    }, 3000);
  });

  $('#resetTest').addEventListener('click', () => {
    window.clearTimeout(typingTimer);
    showTyping(false);
    $$('.wa-msg', waChat).forEach((node) => node.remove());
    waChat.insertAdjacentHTML(
      'afterbegin',
      `<div class="wa-day"><span>Hoje</span></div>
       <div class="wa-msg wa-in"><p>Boa tarde! Quanto custa um portão basculante de 3 metros?</p><span class="wa-time">14:02</span></div>
       <div class="wa-msg wa-out"><p>Oi! O portão basculante de 3 m com motor fica em R$ 4.890, com instalação inclusa em Itaquaquecetuba. Quer que eu reserve uma visita para medir o vão?</p><span class="wa-time">14:02 <span class="wa-check">✓✓</span></span></div>`,
    );
    replyIndex = 0;
    showToast('Conversa de teste reiniciada.');
  });

  // ---------- Assistente: publicar + Primeiros passos ----------

  const steps = {
    explicar: { done: true },
    testar: { done: true },
    publicar: { done: false },
    conectar: { done: false },
    ligar: { done: false },
    primeira: { done: false },
  };

  function renderSteps() {
    const order = Object.keys(steps);
    const total = order.length;
    const done = order.filter((key) => steps[key].done).length;
    const next = order.find((key) => !steps[key].done);
    $('#stepsCount').textContent = `${done} de ${total}`;
    $('#stepsFill').style.width = `${(done / total) * 100}%`;
    $('#steps').setAttribute('aria-valuenow', String(done));
    $$('#stepsList .step').forEach((item) => {
      const key = item.dataset.step;
      item.classList.toggle('is-done', Boolean(steps[key].done));
      item.classList.toggle('is-current', !steps[key].done && key === next);
    });
  }

  function celebrate() {
    const stepsBox = $('#steps');
    stepsBox.classList.add('is-celebrating');
    const colors = ['#6e58a8', '#62efa7', '#147d64', '#c9b8f5', '#f3d9a4'];
    for (let index = 0; index < 18; index += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti';
      piece.style.left = `${8 + Math.random() * 84}%`;
      piece.style.background = colors[index % colors.length];
      piece.style.setProperty('--dx', `${Math.random() * 70 - 35}px`);
      piece.style.setProperty('--rot', `${Math.random() * 420 - 160}deg`);
      piece.style.animationDelay = `${Math.random() * 220}ms`;
      stepsBox.appendChild(piece);
      window.setTimeout(() => piece.remove(), 1800);
    }
    window.setTimeout(() => stepsBox.classList.remove('is-celebrating'), 6000);
  }

  const publishDialog = $('#publishDialog');
  $('#publishOpen').addEventListener('click', () => {
    publishDialog.showModal();
    $('#publishConfirm').focus();
  });

  $('#publishCancel').addEventListener('click', () => publishDialog.close('cancel'));

  publishDialog.addEventListener('close', () => {
    if (publishDialog.returnValue !== 'confirm') return;
    steps.publicar.done = true;
    renderSteps();
    celebrate();
    showToast('Versão publicada. A IA já pode usar este Playbook.');
    $('#stepsCount').scrollIntoView({ block: 'nearest' });
  });

  // ---------- toast ----------

  let toastTimer = null;
  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.hidden = false;
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.classList.remove('is-visible');
      window.setTimeout(() => {
        toast.hidden = true;
      }, 220);
    }, 3400);
  }

  $$('[data-toast]').forEach((button) => {
    button.addEventListener('click', () => showToast(button.dataset.toast));
  });

  $$('[data-open-conversa]').forEach((button) => {
    button.addEventListener('click', () => {
      setScreen('conversas');
      renderConversation('carla');
    });
  });

  // ---------- Estados do protótipo ----------

  const emptyStates = {
    hoje: {
      icon: 'spark',
      title: 'Nenhuma venda neste período',
      text: 'Ainda não há contatos em Comprou nos últimos 7 dias. Um contato só chega aqui pelo botão Confirmar pagamento.',
      tips: [
        'Comprou é sempre confirmado por você, no card do CRM.',
        'Orçamento enviado e aguardando pagamento continuam no funil.',
        'Enquanto isso, a IA segue atendendo e movendo a Etapa sozinha.',
      ],
      primary: { action: 'period30', label: 'Ver 30 dias' },
      secondary: { action: 'goConversas', label: 'Ver conversas' },
    },
    conversas: {
      icon: 'conversas',
      title: 'Nenhuma conversa neste filtro',
      text: 'Quando um contato manda mensagem, a conversa aparece aqui. A IA atende sozinha e só chama você quando precisa de decisão.',
      tips: [
        'Quentes já pediram preço ou informaram medida.',
        'Aguardando ADM mostra quem depende de uma ação sua.',
        'Humano mostra as conversas em que a IA está em silêncio.',
      ],
      primary: { action: 'clearFilters', label: 'Limpar filtros' },
      secondary: { action: 'goHoje', label: 'Ir para Hoje' },
    },
    assistente: {
      icon: 'assistente',
      title: 'Seu assistente ainda não tem rascunho',
      text: 'Comece contando como o seu negócio vende. Cada resposta vira base do Playbook e você pode testar antes de publicar.',
      tips: [
        'A entrevista leva cerca de 8 minutos.',
        'Campos de decisão trazem um exemplo com Usar como base.',
        'Publicar pede confirmação e não liga a IA sozinho.',
      ],
      primary: { action: 'startInterview', label: 'Começar a entrevista' },
      secondary: { action: 'goConversas', label: 'Ver conversas' },
    },
  };

  const errorCopy = {
    hoje: 'Não foi possível carregar os números de hoje.',
    conversas: 'Não foi possível carregar as conversas.',
    assistente: 'Não foi possível carregar o seu assistente.',
  };

  function skeletonFor(screen) {
    if (screen === 'conversas') {
      return `<div class="skeleton-wrap">
        <div class="sk sk-head"></div>
        <div class="sk-workspace">
          <div class="sk sk-pane"></div>
          <div class="sk sk-pane"></div>
          <div class="sk sk-pane"></div>
        </div>
      </div>`;
    }
    if (screen === 'assistente') {
      return `<div class="skeleton-wrap">
        <div class="sk sk-head"></div>
        <div class="sk sk-sub"></div>
        <div class="sk-assistente">
          <div class="sk-col">
            <div class="sk sk-block"></div>
            <div class="sk sk-block"></div>
            <div class="sk sk-row"></div>
          </div>
          <div class="sk-col"><div class="sk sk-chat"></div><div class="sk sk-row"></div></div>
        </div>
      </div>`;
    }
    return `<div class="skeleton-wrap">
      <div class="sk sk-head"></div>
      <div class="sk sk-sub"></div>
      <div class="sk-metrics">${Array.from({ length: 6 }, () => '<div class="sk sk-metric"></div>').join('')}</div>
      <div class="sk sk-row"></div>
      <div class="sk sk-row"></div>
      <div class="sk sk-row"></div>
    </div>`;
  }

  function emptyMarkup(screen) {
    const data = emptyStates[screen];
    return `<div class="state-card">
      <span class="state-illustration"><svg><use href="#i-${data.icon}" /></svg></span>
      <h2>${data.title}</h2>
      <p>${data.text}</p>
      <ul class="state-tips">
        ${data.tips.map((tip) => `<li><svg><use href="#i-check" /></svg><span>${tip}</span></li>`).join('')}
      </ul>
      <div class="state-actions">
        <button class="btn btn-primary" data-state-action="${data.primary.action}">${data.primary.label}</button>
        <button class="btn btn-ghost" data-state-action="${data.secondary.action}">${data.secondary.label}</button>
      </div>
    </div>`;
  }

  let loadingTimer = null;

  function clearScreenState() {
    window.clearTimeout(loadingTimer);
    loadingTimer = null;
    screens.forEach((screen) => {
      const node = $(`#screen-${screen}`);
      node.classList.remove('has-state');
      const existing = $('.screen-state', node);
      if (existing) existing.remove();
    });
  }

  function renderState(kind) {
    clearScreenState();
    const screen = currentScreen;
    const node = $(`#screen-${screen}`);
    if (!node) return;
    let markup = '';
    if (kind === 'vazio') {
      markup = emptyMarkup(screen);
    } else if (kind === 'carregando') {
      markup = skeletonFor(screen);
    } else if (kind === 'erro') {
      markup = `<div class="state-card">
        <span class="state-illustration is-error"><svg><use href="#i-alert" /></svg></span>
        <h2>${errorCopy[screen]}</h2>
        <p>Seus dados continuam salvos. Tente de novo em alguns segundos.</p>
        <span class="state-code">Falha temporária · nada foi perdido</span>
        <div class="state-actions">
          <button class="btn btn-primary" data-state-action="retry"><svg><use href="#i-refresh" /></svg> Tentar de novo</button>
        </div>
      </div>`;
    }
    if (!markup) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'screen-state';
    wrapper.dataset.stateKind = kind;
    wrapper.innerHTML = markup;
    node.appendChild(wrapper);
    node.classList.add('has-state');
    if (kind === 'carregando') {
      loadingTimer = window.setTimeout(() => {
        if (wrapper.isConnected && $('.screen-state') === wrapper) {
          clearScreenState();
          syncProtoButtons('normal');
          showToast('Dados carregados.');
        }
      }, 2600);
    }
  }

  function syncProtoButtons(active) {
    $$('[data-proto-state]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.protoState === active);
    });
  }

  function resetProtoState() {
    clearScreenState();
    syncProtoButtons('normal');
    if (!isMobile() && document.body.dataset.menu === 'collapsed' && !$('#protoPanel').hidden) {
      setMenuCollapsed(false);
    }
  }

  $('#content').addEventListener('click', (event) => {
    const button = event.target.closest('[data-state-action]');
    if (!button) return;
    const action = button.dataset.stateAction;
    if (action === 'retry') {
      showToast('Tentando de novo…');
      renderState('carregando');
      return;
    }
    if (action === 'period30') {
      const period = $('[data-period="30"]');
      if (period) period.click();
      resetProtoState();
      return;
    }
    if (action === 'goConversas') {
      setScreen('conversas');
      return;
    }
    if (action === 'goHoje') {
      setScreen('hoje');
      return;
    }
    if (action === 'clearFilters') {
      $('#convSearch').value = '';
      const all = $('.filter[data-filter="todos"]');
      if (all) all.click();
      resetProtoState();
      return;
    }
    if (action === 'startInterview') {
      resetProtoState();
      answer.focus();
      showToast('Comece pela pergunta da entrevista.');
    }
  });

  const protoPanel = $('#protoPanel');
  const protoToggle = $('#protoToggle');
  protoToggle.addEventListener('click', () => {
    const open = protoPanel.hidden;
    protoPanel.hidden = !open;
    protoToggle.setAttribute('aria-expanded', String(open));
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.proto-tools')) {
      protoPanel.hidden = true;
      protoToggle.setAttribute('aria-expanded', 'false');
    }
  });

  $$('[data-proto-state]').forEach((button) => {
    button.addEventListener('click', () => {
      const state = button.dataset.protoState;
      syncProtoButtons(state);
      document.body.dataset.tour = state === 'tour' ? 'open' : 'closed';
      if (state === 'normal') {
        clearScreenState();
        if (!isMobile()) setMenuCollapsed(false);
        closeTour();
        showToast('Estado normal.');
      } else if (state === 'vazio' || state === 'carregando' || state === 'erro') {
        closeTour();
        if (!isMobile()) setMenuCollapsed(false);
        renderState(state);
      } else if (state === 'menu') {
        clearScreenState();
        closeTour();
        setMenuCollapsed(true);
        showToast('Menu recolhido. [ abre e fecha.');
      } else if (state === 'tour') {
        clearScreenState();
        startTour();
      }
      protoPanel.hidden = true;
      protoToggle.setAttribute('aria-expanded', 'false');
    });
  });

  // ---------- Tour guiado (1 destaque) ----------

  const tourTargets = {
    hoje: {
      selector: '.queue',
      title: 'Comece pelo que trava o cliente',
      text: 'Cada linha é uma pendência acionável. Resolver aqui devolve o cliente para a IA; sem resposta, o lembrete volta a cada 30 min.',
    },
    conversas: {
      selector: '#stateBanner',
      title: 'A IA só fala quando pode',
      text: 'Pendência aberta deixa a IA em silêncio. Você responde pelo WhatsApp Business e ela volta 15 min depois da sua última mensagem.',
    },
    assistente: {
      selector: '#publishOpen',
      title: 'Publique quando estiver pronto',
      text: 'Publicar pede confirmação. A versão publicada fica guardada, o WhatsApp continua conectado e a IA só liga no passo seguinte do tutorial.',
    },
  };

  const tour = $('#tour');
  const tourTarget = $('#tourTarget');
  const tourPop = $('#tourPop');

  function closeTour() {
    tour.hidden = true;
    document.body.dataset.tour = 'closed';
    if (currentProtoState() === 'tour') syncProtoButtons('normal');
  }

  function currentProtoState() {
    return $('[data-proto-state].is-active')?.dataset.protoState || 'normal';
  }

  function positionTour() {
    const config = tourTargets[currentScreen];
    const target = $(config.selector);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const pad = 6;
    tourTarget.style.top = `${Math.max(6, rect.top - pad)}px`;
    tourTarget.style.left = `${Math.max(6, rect.left - pad)}px`;
    tourTarget.style.width = `${Math.min(window.innerWidth - 12, rect.width + pad * 2)}px`;
    tourTarget.style.height = `${rect.height + pad * 2}px`;

    tourPop.style.visibility = 'hidden';
    tourPop.style.display = 'flex';
    const popRect = tourPop.getBoundingClientRect();
    const gap = 14;
    const viewportW = window.innerWidth;
    let left = Math.min(Math.max(12, rect.left), viewportW - popRect.width - 12);
    let top = rect.bottom + gap;
    if (top + popRect.height > window.innerHeight - 12) {
      const above = rect.top - popRect.height - gap;
      top = above > 12 ? above : window.innerHeight - popRect.height - 16;
    }
    tourPop.style.left = `${left}px`;
    tourPop.style.top = `${Math.max(12, top)}px`;
    tourPop.style.visibility = 'visible';
  }

  function startTour() {
    const config = tourTargets[currentScreen];
    $('#tourTitle').textContent = config.title;
    $('#tourText').textContent = config.text;
    tour.hidden = false;
    document.body.dataset.tour = 'open';
    syncProtoButtons('tour');
    positionTour();
    $('#tourNext').focus({ preventScroll: true });
  }

  $('#tourStart').addEventListener('click', startTour);
  $('#tourNext').addEventListener('click', closeTour);
  $('#tourSkip').addEventListener('click', closeTour);
  window.addEventListener('resize', () => {
    if (!tour.hidden) positionTour();
  });

  // ---------- atalhos ----------

  document.addEventListener('keydown', (event) => {
    const tag = event.target.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || event.target.isContentEditable;
    if (event.key === 'Escape') {
      closeDrawer();
      document.body.dataset.tour = 'closed';
      if (!tour.hidden) closeTour();
      protoPanel.hidden = true;
      return;
    }
    if (typing) return;
    if (event.key === '[' && currentScreen === 'conversas') {
      event.preventDefault();
      togglePane('left');
    }
    if (event.key === ']' && currentScreen === 'conversas') {
      event.preventDefault();
      if (isMobile()) setWorkspacePane('right', $('#workspace').dataset.right !== 'open');
      else togglePane('right');
    }
    if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
      event.preventDefault();
      startTour();
    }
  });

  // ---------- inicialização ----------

  const printMode = new URLSearchParams(window.location.search).get('print') === '1';
  if (printMode) document.body.classList.add('is-print');

  document.body.dataset.drawer = 'closed';
  document.body.dataset.mobileChat = 'no';
  document.body.dataset.tab = 'interview';
  setWorkspacePane('left', true);
  setWorkspacePane('right', !isMobile());
  syncProtoButtons('normal');
  renderSteps();
  setScreen(readHash(), { updateHash: false });

  if (printMode) {
    document.body.dataset.menu = 'expanded';
  }

  // estado inicial da conversa de exemplo
  renderConversation('carla');
  if (isMobile()) document.body.dataset.mobileChat = 'no';
})();
