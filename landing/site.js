  (function () {
    'use strict';
    var $ = function (s, r) { return (r || document).querySelector(s); };
    var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
    var RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
    var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
    var I = {
      check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4Z"/><path d="M10 21h4"/>', cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
      tag: '<path d="M3 12V4h8l10 10-8 8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>', cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/>',
      moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>', doc: '<path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>',
      chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>', wa: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.6-2-1-1 .9a3.5 3.5 0 0 1-1.8-1.8l.9-1-1-2Z"/>',
      search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>', plus: '<path d="M12 5v14M5 12h14"/>', clinic: '<path d="M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10Z"/>',
      shirt: '<path d="M8 3 3 6l2 4 2-1v11h10V9l2 1 2-4-5-3a4 4 0 0 1-8 0Z"/>', sofa: '<path d="M4 11V9a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v2"/><path d="M3 12a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3Z"/><path d="M5 17v2M19 17v2"/>',
      paw: '<circle cx="7" cy="10" r="2"/><circle cx="17" cy="10" r="2"/><circle cx="10" cy="6" r="2"/><circle cx="14" cy="6" r="2"/><path d="M12 12c-3 0-5 3-5 5a2 2 0 0 0 2 2c1 0 2-.6 3-.6s2 .6 3 .6a2 2 0 0 0 2-2c0-2-2-5-5-5Z"/>',
      book: '<path d="M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Z"/><path d="M4 19V5M8 7h6"/>', tooth: '<path d="M7 3c-2 0-4 2-4 5 0 4 2 5 2.5 9 .3 2 1 4 2.2 4 1.6 0 1.3-5 4.3-5s2.7 5 4.3 5c1.2 0 1.9-2 2.2-4 .5-4 2.5-5 2.5-9 0-3-2-5-4-5-2 0-3 1-5 1S9 3 7 3Z"/>',
      scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/>', wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8-1.3-1.3a4 4 0 0 1-5-5L14 2Z"/>',
      home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/>', dumbbell: '<path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12"/>',
    };
    var svg = function (n, w) { return '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 1.9) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + I[n] + '</svg>'; };
    var check = '<svg class="done-check" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22"/><path d="m14.5 24.5 6.5 6.5 12.5-13"/></svg>';
    var ticks = '<svg class="wa-ticks" data-read="true" viewBox="0 0 18 11" aria-hidden="true"><path d="M1 6.2 4 9.2 11 1.6"/><path d="M7.4 8.6 8 9.2 15 1.6"/></svg>';
    var MARK = '<img src="assets/pulso-mark.svg" alt="">';
    var GT = '<span class="gtile">' + svg('cal', 2) + '</span>';

    /* ---------- topo: menu, fundo escuro, rolagem ---------- */
    var nav = $('#nav'), dark = $('.dark');
    function navTone() { var r = dark.getBoundingClientRect(); nav.classList.toggle('on-dark', r.top < 40 && r.bottom > 40); }
    addEventListener('scroll', navTone, { passive: true }); navTone();
    $('#burger').addEventListener('click', function () { var o = nav.classList.toggle('open'); this.setAttribute('aria-expanded', o); });
    $$('#nav-links a').forEach(function (a) { a.addEventListener('click', function () { nav.classList.remove('open'); $('#burger').setAttribute('aria-expanded', 'false'); }); });
    $$('[data-soon]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); toast('Documento em preparação.'); }); });
    function toast(msg) { var r = $('#toasts'), t = document.createElement('div'); t.className = 'ui-toast'; t.textContent = msg; r.appendChild(t); setTimeout(function () { t.classList.add('is-leaving'); setTimeout(function () { t.remove(); }, 220); }, 2600); }

    /* ---------- aparecer ao rolar ---------- */
    var HAS_IO = 'IntersectionObserver' in window;
    var io = HAS_IO ? new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { threshold: 0.12 }) : null;
    $$('.reveal').forEach(function (el) { if (io && !RM) io.observe(el); else el.classList.add('in'); });

    /* ---------- cenas: só rodam enquanto estão na tela ---------- */
    function Timeline() { this.token = 0; }
    Timeline.prototype.reset = function () { return ++this.token; };
    Timeline.prototype.at = function (tok, ms, fn) { var self = this; setTimeout(function () { if (tok === self.token) fn(); }, RM ? Math.min(ms, 40) : ms); };
    Timeline.prototype.again = function (tok, ms, fn) { if (!RM) this.at(tok, ms, fn); };
    function live(el, start, stop) {
      if (!HAS_IO) { start(); return; }
      var on = false;
      new IntersectionObserver(function (es) { es.forEach(function (e) {
        if (e.isIntersecting && !on) { on = true; start(); }
        else if (!e.isIntersecting && on) { on = false; if (stop) stop(); }
      }); }, { threshold: 0.2 }).observe(el);
    }
    function typeInto(tl, t, el, text, start, speed, done) {
      for (var i = 1; i <= text.length; i++) (function (i) { tl.at(t, start + i * speed, function () { el.innerHTML = esc(text.slice(0, i)) + '<i class="caret"></i>'; if (i === text.length && done) done(); }); })(i);
      return start + text.length * speed;
    }
    function flip(card, toParent, before, cls) {
      var a = card.getBoundingClientRect();
      toParent.insertBefore(card, before || null);
      var b = card.getBoundingClientRect();
      card.classList.remove('moved', 'won', 'mine'); void card.offsetWidth;
      if (!RM) card.animate([{ transform: 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px)' }, { transform: 'translate(' + (a.left - b.left) / 2 + 'px,' + ((a.top - b.top) / 2 - 18) + 'px) scale(1.05) rotate(-1.5deg)', offset: 0.5 }, { transform: 'none' }], { duration: 650, easing: 'cubic-bezier(.22,1,.36,1)' });
      if (cls) cls.split(' ').forEach(function (c) { card.classList.add(c); });
    }
    function countUp(el) {
      var to = +el.dataset.count, suf = el.dataset.suffix || '';
      if (RM) { el.textContent = to + suf; return; }
      var t0 = performance.now(); (function step(now) { var k = Math.min(1, (now - t0) / 1100), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(to * e) + suf; if (k < 1) requestAnimationFrame(step); })(t0);
    }

    /* =====================================================================
     * Celular do cliente: verde à direita é o cliente, branco à esquerda é a
     * empresa respondendo pela Pulso. Visual do WhatsApp no iPhone.
     * ===================================================================== */
    function Phone(el) {
      el.innerHTML = '<div class="screen">'
        + '<div class="ios-bar"><span>9:41</span><span class="island"></span><span class="ics">'
        + '<svg viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>'
        + '<svg viewBox="0 0 16 12" fill="none" stroke="#000" stroke-width="1.8" stroke-linecap="round"><path d="M1.5 4.5a9.5 9.5 0 0 1 13 0M4 7.3a6 6 0 0 1 8 0"/><circle cx="8" cy="10" r="1" fill="#000"/></svg>'
        + '<svg viewBox="0 0 27 12"><rect x="0.5" y="0.5" width="23" height="11" rx="3.5" fill="none" stroke="#000" stroke-opacity=".4"/><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="24.5" y="4" width="2" height="4" rx="1" fill-opacity=".4"/></svg>'
        + '</span></div>'
        + '<div class="ios-head"><span class="back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5-7 7 7 7"/></svg>12</span><span class="av"></span><span class="who"><strong></strong><span>Conta comercial</span></span>'
        + '<span class="acts"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/></svg><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z"/></svg></span></div>'
        + '<div class="wa-body"></div>'
        + '<div class="ios-foot"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg><span></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">' + I.cam + '</svg><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg></div>'
        + '<span class="home-ind"></span></div>';
      this.body = $('.wa-body', el); this.st = $('.who span', el); this.name = $('.who strong', el); this.av = $('.av', el); this.prev = null;
    }
    Phone.prototype.set = function (name, initials, color) { this.name.textContent = name; this.av.textContent = initials; this.av.style.setProperty('--av', color); this.st.textContent = 'Conta comercial'; };
    Phone.prototype.clear = function () { this.body.innerHTML = ''; this.prev = null; this.st.textContent = 'Conta comercial'; };
    Phone.prototype.leave = function () { $$('.wa-body > *', this.body.parentNode).forEach(function (x) { x.classList.add('leaving'); }); };
    Phone.prototype.typing = function () { this.st.textContent = 'digitando…'; var el = document.createElement('div'); el.className = 'wa-msg wa-typing' + (this.prev !== 'in' ? ' tail' : ''); el.dataset.dir = 'in'; el.innerHTML = '<i></i><i></i><i></i>'; this.body.appendChild(el); return el; };
    Phone.prototype.stopTyping = function (el) { if (el) el.remove(); this.st.textContent = 'Conta comercial'; };
    Phone.prototype.add = function (m, still) {
      var kind = m[0], el = document.createElement('div');
      if (kind === 'day') { el.className = 'wa-day' + (still ? ' no-anim' : ''); el.textContent = m[1]; this.body.appendChild(el); this.prev = null; return el; }
      var dir = kind === 'in' ? 'in' : 'out';
      el.className = 'wa-msg' + (this.prev !== dir ? ' tail' : '') + (still ? ' no-anim' : ''); el.dataset.dir = dir;
      var top = '';
      if (kind === 'doc') top = '<div class="wa-doc"><span class="pdf">PDF</span><div><strong>' + esc(m[1]) + '</strong><small>1 página · PDF</small></div></div>';
      if (kind === 'photo') top = '<span class="wa-photo"><svg viewBox="0 0 24 24" width="70" height="46" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">' + I.sofa + '</svg></span>';
      var text = kind === 'doc' ? '' : '<span class="wa-text">' + esc(m[1]) + '</span>';
      el.innerHTML = top + text + '<span class="wa-meta">' + (m[2] || '') + (dir === 'out' ? ticks : '') + '</span>';
      this.body.appendChild(el); this.prev = dir; return el;
    };
    /* roda uma lista de mensagens; ações especiais: ['typing'], ['pause', ms], ['fn', função] */
    function play(phone, tl, t, lines, done, opts) {
      opts = opts || {}; var k = 0, typing;
      (function run() {
        if (k >= lines.length) { if (done) done(); return; }
        var m = lines[k++];
        if (m[0] === 'pause') { tl.at(t, m[1], run); return; }
        if (m[0] === 'fn') { m[1](); run(); return; }
        if (m[0] === 'typing') { typing = phone.typing(); tl.at(t, opts.typing || 1300, function () { phone.stopTyping(typing); run(); }); return; }
        phone.add(m); tl.at(t, m[0] === 'day' ? 250 : (m[0] === 'in' ? (opts.inGap || 1700) : (opts.outGap || 1000)), run);
      })();
    }
    function pcard(top, icon, title, sub, extra, cls) {
      return '<div class="pc-top">' + top + '</div><div class="pc-row"><span class="ic ' + (cls || '') + '">' + svg(icon) + '</span><span><strong>' + esc(title) + '</strong><small>' + esc(sub) + '</small></span></div>' + (extra || '');
    }
    var TOP_PANEL = function (time) { return MARK + 'Seu painel na Pulso' + (time ? '<time>' + time + '</time>' : ''); };
    var TOP_G = function (time) { return GT + 'Google Agenda' + (time ? '<time>' + time + '</time>' : ''); };

    /* ---------- luz do fundo do topo segue o mouse ---------- */
    (function spot() {
      var hero = $('#topo'), sp = $('.hero-bg .spot');
      if (RM || !matchMedia('(pointer: fine)').matches) return;
      hero.addEventListener('pointermove', function (e) { var r = hero.getBoundingClientRect(); sp.style.setProperty('--mx', (e.clientX - r.left) + 'px'); sp.style.setProperty('--my', (e.clientY - r.top) + 'px'); });
    })();

    /* ---------- título com a palavra que troca ---------- */
    (function rot() {
      var spans = $$('#rot span'), i = 0;
      if (RM) return;
      setInterval(function () { spans[i].classList.remove('on'); i = (i + 1) % spans.length; spans[i].classList.add('on'); }, 2200);
    })();

    /* ---------- faixa de segmentos ---------- */
    (function marquee() {
      var items = [['clinic', 'Clínicas'], ['shirt', 'Lojas de roupas'], ['sofa', 'Tapeçarias'], ['paw', 'Pet shops'], ['book', 'Cursos e treinamentos'], ['tooth', 'Odontologia'], ['scissors', 'Salões de beleza'], ['wrench', 'Oficinas'], ['home', 'Imobiliárias'], ['dumbbell', 'Academias']];
      var html = items.map(function (x) { return '<span>' + svg(x[0], 1.7) + x[1] + '</span>'; }).join('');
      $('#marquee').innerHTML = html + html;
    })();

    /* =====================================================================
     * TOPO: o celular atende e o painel aparece dos lados, fora do celular.
     * ===================================================================== */
    (function hero() {
      var phone = new Phone($('#hero-phone')), L = $('#fcol'), R = L, cap = $('#f-cap'), seg = $('#seg'), tl = new Timeline(), cur = 0;
      function addCard(col, html) {
        var c = document.createElement('div'); c.className = 'pcard'; c.innerHTML = html; col.appendChild(c);
        $$('.pcard:not(.leaving)', col).forEach(function (old) { if (old === c) return; old.classList.add('leaving'); setTimeout(function () { old.remove(); }, 260); });
        cap.innerHTML = ''; var cc = document.createElement('div'); cc.className = 'pcard'; cc.innerHTML = html; cap.appendChild(cc);
        return c;
      }
      function clearCards() { $$('.pcard', L).forEach(function (c) { c.classList.add('leaving'); setTimeout(function () { c.remove(); }, 260); }); cap.innerHTML = ''; }
      var SC = [
        { name: 'Clínica Aurora Dermato', ini: 'CA', color: '#b5607e', run: function (t) {
          return [
            ['day', 'Hoje'],
            ['out', 'Oi! Vocês fazem limpeza de pele? Quanto custa?', '14:05'],
            ['fn', function () { addCard(L, pcard(TOP_PANEL('14:05'), 'chat', 'Nova conversa', 'Ana Lima · a IA já está respondendo')); }],
            ['typing'],
            ['in', 'Oi, Ana! Fazemos sim. A limpeza de pele custa R$ 180,00 e leva cerca de 1 hora. Quer que eu veja um horário pra você?', '14:05'],
            ['fn', function () { addCard(L, pcard(TOP_PANEL(), 'tag', 'Respondeu com o seu catálogo', 'Limpeza de pele · R$ 180,00 · 1 hora')); }],
            ['out', 'Quero! Pode ser sexta de manhã?', '14:06'],
            ['fn', function () { addCard(R, pcard(TOP_G('14:06'), 'search', 'Consultando sexta de manhã', 'Seus horários na agenda', '<div class="slots"><span class="busy">8h</span><span>9h</span><span>10h</span><span class="busy">11h</span></div>', 'g')); }],
            ['typing'],
            ['in', 'Sexta tenho às 9h ou às 10h. Qual fica melhor?', '14:06'],
            ['out', '10h!', '14:07'],
            ['typing'],
            ['in', 'Prontinho, Ana! Sexta às 10h está marcada. Te espero na Clínica Aurora.', '14:07'],
            ['fn', function () { var s = $$('.slots span', R)[2]; if (s) s.className = 'pick'; tl.at(t, 900, function () { addCard(R, pcard(TOP_G('14:07'), 'cal', 'Consulta marcada', 'Sexta, 10h · Ana Lima · limpeza de pele', '', 'g')); }); }],
          ]; } },
        { name: 'Linho & Algodão', ini: 'LA', color: '#3f7a6a', run: function (t) {
          return [
            ['day', 'Hoje'],
            ['out', 'Esse vestido azul ainda tem no M?', '19:20'],
            ['fn', function () { addCard(L, pcard(TOP_PANEL('19:20'), 'chat', 'Nova conversa', 'Carla Mendes · a IA já está respondendo')); }],
            ['typing'],
            ['in', 'Tem sim! O vestido de linho azul no M sai R$ 189,90, ou R$ 180,40 no Pix. Quer que eu separe pra você?', '19:20'],
            ['fn', function () { addCard(L, pcard(TOP_PANEL(), 'tag', 'Seguiu a sua política', 'Vestido de linho azul · 5% no Pix')); }],
            ['out', 'Quero! Já fiz o Pix.', '19:22'],
            ['doc', 'comprovante-pix.pdf', '19:22'],
            ['fn', function () {
              var c = addCard(R, pcard(TOP_PANEL('19:22'), 'bell', 'A IA chamou você', 'Comprovante de R$ 180,40 para conferir', '<div class="btns"><span>Ver</span><span class="ok">Confirmar pagamento</span></div>'));
              tl.at(t, 1900, function () { var b = $('.ok', c); if (b) b.classList.add('press'); });
              tl.at(t, 2250, function () { c.innerHTML = pcard(TOP_PANEL('19:23'), 'check', 'Venda confirmada', 'Carla Mendes · R$ 180,40', '<span class="stage-badge">Foi para Comprou</span>', 'ok'); cap.innerHTML = '<div class="pcard">' + c.innerHTML + '</div>'; });
            }],
            ['pause', 2600],
            ['typing'],
            ['in', 'Pagamento confirmado, Carla! Seu vestido sai amanhã e eu te mando o rastreio por aqui.', '19:23'],
          ]; } },
      ];
      function progress(p) { var bar = $('button[aria-pressed="true"] .bar', seg); if (bar) { bar.style.transition = 'width 500ms linear'; bar.style.width = Math.round(p * 100) + '%'; } }
      function set(i) {
        var t = tl.reset(), s = SC[i]; cur = i;
        $$('button', seg).forEach(function (b, j) { b.setAttribute('aria-pressed', j === i); var bar = $('.bar', b); bar.style.transition = 'none'; bar.style.width = '0'; });
        clearCards(); phone.leave();
        tl.at(t, 300, function () {
          phone.clear(); phone.set(s.name, s.ini, s.color);
          var lines = s.run(t), total = lines.length, k = 0;
          var tracked = lines.map(function (m) { return m[0] === 'fn' ? m : m; });
          if (RM) { lines.forEach(function (m) { if (m[0] === 'fn') m[1](); else if (m[0] !== 'typing' && m[0] !== 'pause') phone.add(m, true); }); return; }
          var wrapped = []; lines.forEach(function (m) { wrapped.push(m); wrapped.push(['fn', function () { k++; progress(k / total); }]); });
          play(phone, tl, t, wrapped, function () { progress(1); tl.again(t, 3800, function () { set((cur + 1) % SC.length); }); }, { inGap: 1900 });
        });
      }
      seg.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) set(+b.dataset.i); });
      live($('.demo-stage'), function () { set(cur); }, function () { tl.reset(); });
    })();

    /* =====================================================================
     * GRADE DE DESTAQUES
     * ===================================================================== */
    (function build() {
      var msgs = $('#b-msgs'), input = $('#b-input'), phone = new Phone($('#b-phone')), tl = new Timeline(), round = 0;
      phone.set('Blessing Treinamentos', 'BT', '#6e58a8');
      var R = [
        { ask: 'Adiciona o NR-10 por R$ 180 por pessoa', ans: 'Pronto, incluí o <b>NR-10</b> por <b>R$ 180,00 por pessoa</b>. Testa ao lado.', note: 'Catálogo atualizado',
          chat: [['out', 'Vocês têm NR-10 também?', '10:02'], ['typing'], ['in', 'Temos sim! O NR-10 sai R$ 180,00 por pessoa, com certificado. Pra quantas pessoas seria?', '10:02']] },
        { ask: 'Muda o desconto do Pix para 8%', ans: 'Feito. O Pix agora tem <b>8% de desconto</b> em todos os treinamentos.', note: 'Política atualizada',
          chat: [['out', 'Quanto fica o NR-35 no Pix?', '10:05'], ['typing'], ['in', 'No Pix o NR-35 sai R$ 138,00 por pessoa, já com 8% de desconto.', '10:05']] },
      ];
      function msg(cls, html) { var d = document.createElement('div'); d.className = 'bmsg ' + cls; d.innerHTML = html; msgs.appendChild(d); while (msgs.children.length > 6) msgs.firstChild.remove(); return d; }
      function go() {
        var t = tl.reset(), r = R[round % R.length]; round++;
        input.innerHTML = '<span class="ph">Peça um ajuste…</span>';
        var end = typeInto(tl, t, input, r.ask, 600, 45);
        tl.at(t, end + 400, function () { input.innerHTML = '<span class="ph">Peça um ajuste…</span>'; msg('me', esc(r.ask)); });
        var typing;
        tl.at(t, end + 900, function () { typing = msg('ai typing', '<i></i><i></i><i></i>'); });
        tl.at(t, end + 2100, function () { typing.remove(); msg('ai', r.ans); msg('note', '✦ ' + r.note); });
        tl.at(t, end + 2900, function () { phone.clear(); play(phone, tl, t, r.chat, function () { tl.again(t, 3200, go); }, { typing: 1200 }); });
      }
      live($('.build'), go, function () { tl.reset(); });
    })();

    (function calFeed() {
      var EV = [['Limpeza de pele · Ana Lima', 'Sexta, 10:00 · Clínica Aurora'], ['Banho e tosa · Thor', 'Amanhã, 14:00 · Banho Bom Pet'], ['Turma NR-35 · 12 pessoas', 'Dia 18, 08:00 · Blessing'], ['Visita técnica · Marcos', 'Segunda, 09:00 · Arte Estofados'], ['Avaliação · Paulo Reis', 'Terça, 18:00 · Sorriso Prime'], ['Prova de vestido · Carla', 'Quarta, 16:30 · Linho & Algodão']];
      var html = EV.map(function (e) { return '<div class="ev">' + GT + '<div><strong>' + esc(e[0]) + svg('check', 2.4) + '</strong><span>' + esc(e[1]) + '</span></div></div>'; }).join('');
      $('#cal-track').innerHTML = html + html;
    })();

    (function kpis() {
      var tile = $('#kpi-tile');
      live(tile, function () {
        $$('[data-count]', tile).forEach(countUp);
        $$('#bars i').forEach(function (b, i) { b.style.height = '0'; setTimeout(function () { b.style.height = b.dataset.h + '%'; }, RM ? 0 : 120 + i * 90); });
      });
    })();

    (function flow() {
      var nodes = $$('#flow .node'), links = $$('#flow .link'), tl = new Timeline();
      function go() {
        var t = tl.reset();
        nodes.forEach(function (n) { n.classList.remove('on', 'done'); }); links.forEach(function (l) { l.classList.remove('on'); });
        nodes.forEach(function (n, i) {
          tl.at(t, 400 + i * 1100, function () { if (i > 0) { nodes[i - 1].classList.remove('on'); nodes[i - 1].classList.add('done'); } n.classList.add('on'); });
          if (i < links.length) tl.at(t, 400 + i * 1100 + 600, function () { links[i].classList.add('on'); });
        });
        tl.at(t, 400 + nodes.length * 1100 + 400, function () { nodes[nodes.length - 1].classList.remove('on'); nodes[nodes.length - 1].classList.add('done'); });
        tl.again(t, 400 + nodes.length * 1100 + 2200, go);
      }
      live($('#flow'), go, function () { tl.reset(); });
    })();

    /* =====================================================================
     * COMO FUNCIONA: a mesma venda em 4 passos. Celular no meio, painel ao lado.
     * ===================================================================== */
    (function how() {
      var phone = new Phone($('#how-phone')), slot = $('#how-card'), steps = $$('.step'), tl = new Timeline(), cur = 0;
      phone.set('Blessing Treinamentos', 'BT', '#6e58a8');
      function card(html) { slot.innerHTML = '<div class="pcard">' + html + '</div>'; return $('.pcard', slot); }
      var STORY = [
        { dur: 7000, chat: [['day', 'Hoje'], ['out', 'Oi! Vocês dão treinamento de NR-35? Somos 12 na empresa.', '23:47'], ['typing']],
          at: 1200, card: function () { card(pcard(TOP_PANEL('23:47'), 'moon', 'Nova conversa às 23:47', 'Juliana Ferreira · a IA já está respondendo')); } },
        { dur: 8000, chat: [['typing'], ['in', 'Damos sim! O NR-35 sai R$ 150,00 por pessoa, com certificado. Para 12 pessoas fica R$ 1.800,00, em até 3x sem juros, ou R$ 1.710,00 no Pix.', '23:47']],
          at: 1500, card: function (t) {
            var c = card('<div class="pc-top">' + MARK + 'De onde veio a resposta</div><strong style="font-size:14px">Do que você ensinou para ela</strong><div class="chips"></div>');
            [['Catálogo', 'NR-35 · R$ 150,00 por pessoa'], ['Política', 'até 3x sem juros'], ['Política', '5% de desconto no Pix']].forEach(function (x, i) {
              tl.at(t, 500 + i * 450, function () { var ch = $('.chips', c); if (ch) ch.insertAdjacentHTML('beforeend', '<span><b>' + x[0] + '</b>' + esc(x[1]) + '</span>'); });
            });
          } },
        { dur: 10500, chat: [['out', 'Dá pra fazer em 6x?', '23:49'], ['typing'], ['in', 'Hoje parcelamos em até 3x, mas vou confirmar com a equipe e já te falo!', '23:49'], ['pause', 4000], ['typing'], ['in', 'Boa notícia: liberamos em 6x de R$ 300,00. Posso reservar a turma?', '08:12']],
          at: 3400, card: function (t) {
            var c = card(pcard(TOP_PANEL('08:10'), 'bell', 'A IA chamou você', 'Juliana Ferreira pediu 6x no NR-35', '<div class="opts"><div><span>Pedido do cliente</span><strong>6x</strong></div><div><span>Sua política</span><strong>até 3x</strong></div></div><div class="btns"><span>Recusar</span><span class="pri">Aceitar 6x</span></div>'));
            tl.at(t, 2200, function () { var a = $('.pri', c); if (a) a.classList.add('press'); });
            tl.at(t, 2500, function () { c.insertAdjacentHTML('beforeend', '<div class="done-veil">' + check + '<span>Aceito · a IA avisa a cliente</span></div>'); });
          } },
        { dur: 9500, chat: [['out', 'Fechado! Segue o comprovante.', '08:20'], ['doc', 'comprovante-nr35.pdf', '08:20'], ['pause', 3200], ['typing'], ['in', 'Pagamento confirmado! Sua turma de NR-35 está reservada. Te mando os detalhes por aqui.', '08:24']],
          at: 1800, card: function (t) {
            var c = card(pcard(TOP_PANEL('08:20'), 'doc', 'Comprovante para conferir', 'Juliana Ferreira · NR-35 · R$ 1.800,00', '<div class="btns"><span>Ver comprovante</span><span class="ok">Confirmar pagamento</span></div>'));
            tl.at(t, 1800, function () { var a = $('.ok', c); if (a) a.classList.add('press'); });
            tl.at(t, 2100, function () { card(pcard(TOP_PANEL('08:21'), 'check', 'Venda confirmada · R$ 1.800,00', 'Juliana Ferreira · NR-35 · 12 pessoas', '<span class="stage-badge">Foi para Comprou</span>', 'ok')); });
          } },
      ];
      function instant(i) { STORY[i].chat.forEach(function (m) { if (m[0] !== 'typing' && m[0] !== 'pause') phone.add(m, true); }); }
      function show(i) {
        var t = tl.reset(), st = STORY[i]; cur = i;
        steps.forEach(function (s, j) { s.setAttribute('aria-selected', j === i); s.tabIndex = j === i ? 0 : -1; var b = $('.bar i', s); b.style.transition = 'none'; b.style.width = '0%'; });
        var bar = $('.bar i', steps[i]); void bar.offsetWidth;
        if (!RM) bar.style.transition = 'width ' + st.dur + 'ms linear'; bar.style.width = '100%';
        phone.clear(); for (var j = 0; j < i; j++) instant(j);
        slot.innerHTML = '';
        tl.at(t, st.at, function () { st.card(t); });
        if (RM) { instant(i); return; }
        var lines = st.chat.slice(); var endsTyping = lines[lines.length - 1][0] === 'typing';
        if (endsTyping) lines.pop();
        play(phone, tl, t, lines, function () { if (endsTyping) phone.typing(); });
        tl.again(t, st.dur, function () { show((cur + 1) % STORY.length); });
      }
      steps.forEach(function (s) {
        s.addEventListener('click', function () { show(+s.dataset.i); });
        s.addEventListener('keydown', function (e) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); var n = (cur + (e.key === 'ArrowDown' ? 1 : STORY.length - 1)) % STORY.length; show(n); steps[n].focus(); } });
      });
      live($('#how-phone'), function () { show(cur); }, function () { tl.reset(); });
    })();

    /* =====================================================================
     * CASOS DE USO: uma pergunta por segmento, respondida no celular.
     * ===================================================================== */
    (function uses() {
      var Q = [
        { tag: 'Clínica', q: '"Quanto custa?"', d: 'Responde com o preço que você ensinou, explica o que está incluso e já oferece um horário.', biz: ['Clínica Aurora Dermato', 'CA', '#b5607e'],
          chat: [['out', 'Quanto custa a limpeza de pele?', '09:12'], ['typing'], ['in', 'A limpeza de pele custa R$ 180,00, com extração e máscara calmante. Quer que eu veja um horário pra você?', '09:12']] },
        { tag: 'Loja', q: '"Tem no tamanho M?"', d: 'Confere o que você cadastrou e já oferece o desconto do Pix.', biz: ['Linho & Algodão', 'LA', '#3f7a6a'],
          chat: [['out', 'Esse vestido azul tem no M?', '19:20'], ['typing'], ['in', 'Tem sim! Sai R$ 189,90, ou R$ 180,40 no Pix. Quer que eu separe pra você?', '19:20']] },
        { tag: 'Tapeçaria', q: 'Uma foto do sofá', d: 'Recebe a foto, pergunta o que falta e chama você para orçar.', biz: ['Arte Estofados', 'AE', '#9a6a3c'],
          chat: [['photo', 'Quanto fica pra reformar?', '10:14'], ['typing'], ['in', 'Recebi! Você quer trocar só o tecido ou a espuma também? Com isso já passo pro responsável orçar.', '10:14']] },
        { tag: 'Pet shop', q: '"Tem horário amanhã?"', d: 'Olha a sua agenda e oferece só os horários livres.', biz: ['Banho Bom Pet', 'BB', '#4f6fb0'],
          chat: [['out', 'Tem horário amanhã pra banho e tosa?', '16:30'], ['typing'], ['in', 'Tenho amanhã às 9h ou às 14h. Banho e tosa porte pequeno sai R$ 85,00. Qual prefere?', '16:30']] },
        { tag: 'Cursos', q: '"Dá pra parcelar em 6x?"', d: 'Segue a sua política e, se o pedido passar do limite, chama você.', biz: ['Blessing Treinamentos', 'BT', '#6e58a8'],
          chat: [['out', 'Dá pra parcelar o NR-35 em 6x?', '11:02'], ['typing'], ['in', 'Hoje parcelamos em até 3x sem juros. Vou confirmar com a equipe e já te falo!', '11:02']] },
      ];
      var list = $('#qlist'), phone = new Phone($('#uses-phone')), tl = new Timeline(), cur = 0, DUR = 6500;
      list.innerHTML = Q.map(function (x, i) { return '<button class="q" role="tab" aria-selected="false" data-i="' + i + '"><span class="row"><span class="seg-tag">' + x.tag + '</span><span class="qt">' + esc(x.q) + '</span></span><span class="d">' + esc(x.d) + '</span><span class="bar"><i></i></span></button>'; }).join('');
      var items = $$('.q', list);
      function show(i) {
        var t = tl.reset(), x = Q[i]; cur = i;
        items.forEach(function (b, j) { b.setAttribute('aria-selected', j === i); var bi = $('.bar i', b); bi.style.transition = 'none'; bi.style.width = '0'; });
        var bi = $('.bar i', items[i]); void bi.offsetWidth; if (!RM) bi.style.transition = 'width ' + DUR + 'ms linear'; bi.style.width = '100%';
        phone.leave();
        tl.at(t, 260, function () { phone.clear(); phone.set(x.biz[0], x.biz[1], x.biz[2]); phone.add(['day', 'Hoje'], true); play(phone, tl, t, x.chat); });
        tl.again(t, DUR, function () { show((cur + 1) % Q.length); });
      }
      list.addEventListener('click', function (e) { var b = e.target.closest('.q'); if (b) show(+b.dataset.i); });
      live($('#uses-phone'), function () { show(cur); }, function () { tl.reset(); });
    })();

    /* =====================================================================
     * TRÊS PASSOS: cada imagem se mexe
     * ===================================================================== */
    (function three() {
      var h = 7, n = 21, cells = '';
      var rnd = function () { h ^= h << 13; h >>>= 0; h ^= h >> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
      var finder = function (x, y) { return '<rect x="' + x + '" y="' + y + '" width="7" height="7" fill="#2a2342"/><rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="5" height="5" fill="#fff"/><rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" fill="#6e58a8"/>'; };
      for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) { var inF = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9); if (!inF && rnd() > 0.52) cells += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>'; }
      $('#qr').innerHTML = '<svg viewBox="-1 -1 ' + (n + 2) + ' ' + (n + 2) + '" shape-rendering="crispEdges"><g fill="#2a2342">' + cells + '</g>' + finder(0, 0) + finder(n - 7, 0) + finder(0, n - 7) + '</svg>';
      var tl = new Timeline(), ok = $('#s1-ok'), s2 = $('#s2'), s3 = $('#s3'), tg = $('#s3-t');
      function go() {
        var t = tl.reset();
        ok.classList.remove('on'); $('span', ok).textContent = 'Aguardando leitura…';
        tl.at(t, 2400, function () { ok.classList.add('on'); $('span', ok).textContent = 'WhatsApp conectado'; });
        s2.innerHTML = '';
        tl.at(t, 300, function () { s2.insertAdjacentHTML('beforeend', '<span class="bub">O que você vende e quanto custa?</span>'); });
        tl.at(t, 1300, function () { s2.insertAdjacentHTML('beforeend', '<span class="bub me">NR-35 a R$ 150 e NR-10 a R$ 180, por pessoa.</span>'); });
        tl.at(t, 2300, function () { s2.insertAdjacentHTML('beforeend', '<table><tbody></tbody></table>'); });
        [['NR-35', 'R$ 150,00'], ['NR-10', 'R$ 180,00']].forEach(function (r, i) { tl.at(t, 2500 + i * 350, function () { var tb = $('tbody', s2); if (tb) tb.insertAdjacentHTML('beforeend', '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>'); }); });
        s3.innerHTML = ''; tg.setAttribute('aria-checked', 'false');
        var p3 = { prev: null };
        var addw = function (dir, text, time) { s3.insertAdjacentHTML('beforeend', '<div class="wa-msg' + (p3.prev !== dir ? ' tail' : '') + '" data-dir="' + dir + '" style="align-self:' + (dir === 'out' ? 'flex-end' : 'flex-start') + '"><span class="wa-text">' + esc(text) + '</span><span class="wa-meta">' + time + (dir === 'out' ? ticks : '') + '</span></div>'); p3.prev = dir; };
        tl.at(t, 600, function () { addw('out', 'Tem turma de NR-35 esse mês?', '10:21'); });
        tl.at(t, 1700, function () { addw('in', 'Tem sim! Dia 18, das 8h às 17h. Quer que eu reserve sua vaga?', '10:21'); });
        tl.at(t, 2800, function () { addw('out', 'Quero!', '10:22'); });
        tl.at(t, 3600, function () { tg.setAttribute('aria-checked', 'true'); });
        tl.again(t, 7500, go);
      }
      live($('#three'), go, function () { tl.reset(); });
    })();

    /* =====================================================================
     * VISÃO DO PRODUTO: troca de tela sozinha
     * ===================================================================== */
    (function overview() {
      var items = $$('.ov-item'), screens = $$('.ov-screen'), url = $('#ov-url'), tl = new Timeline(), cur = 0, DUR = 6000;
      var NAMES = ['Hoje', 'Atendimento', 'Meu Assistente', 'Agenda'];
      // agenda da semana
      var days = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex'], hours = ['8h', '10h', '14h', '16h'];
      var EV = { '0-0': ['Turma NR-35', 'Blessing'], '1-2': ['Consulta', 'Paulo Reis'], '2-1': ['Reunião', 'Fornecedor'], '3-3': ['Visita técnica', 'Marcos'], '4-1': ['Limpeza de pele', 'Ana Lima', 'new'], '2-3': ['Avaliação', 'Camila', 'new'] };
      var html = '<div class="hd"></div>' + days.map(function (d) { return '<div class="hd">' + d + '</div>'; }).join('');
      hours.forEach(function (hh, r) { html += '<div class="hr">' + hh + '</div>'; days.forEach(function (d, c) { var e = EV[c + '-' + r]; html += '<div>' + (e ? '<span class="evb ' + (e[2] || '') + '" style="animation-delay:' + (r * 80 + c * 40) + 'ms">' + e[0] + '<small>' + e[1] + (e[2] ? ' · pela Pulso' : '') + '</small></span>' : '') + '</div>'; }); });
      $('#week').innerHTML = html;
      function show(i) {
        var t = tl.reset(); cur = i;
        items.forEach(function (b, j) { b.setAttribute('aria-selected', j === i); var bi = $('.bar i', b); bi.style.transition = 'none'; bi.style.width = '0'; });
        var bi = $('.bar i', items[i]); void bi.offsetWidth; if (!RM) bi.style.transition = 'width ' + DUR + 'ms linear'; bi.style.width = '100%';
        screens.forEach(function (s, j) { s.classList.toggle('on', j === i); });
        if (i === 3) $$('#week .evb').forEach(function (e) { e.style.animation = 'none'; void e.offsetWidth; e.style.animation = ''; });
        url.textContent = 'pulso / ' + NAMES[i];
        tl.again(t, DUR, function () { show((cur + 1) % items.length); });
      }
      items.forEach(function (b) { b.addEventListener('click', function () { show(+b.dataset.i); }); });
      live($('.ov-view'), function () { show(cur); }, function () { tl.reset(); });
    })();

    /* =====================================================================
     * FUNIL: a conversa no celular move o cartão no quadro
     * ===================================================================== */
    (function crm() {
      var phone = new Phone($('#crm-phone')), cols = $$('#fun-board .board-col'), tl = new Timeline(), card;
      phone.set('Blessing Treinamentos', 'BT', '#6e58a8');
      function to(i, cls) { if (!card) return; flip(card, cols[i], cols[i].children[1], cls); }
      function go() {
        var t = tl.reset();
        if (card) card.remove();
        card = document.createElement('div'); card.className = 'b-card hot'; card.innerHTML = '<strong>Marcos Andrade</strong><span>PGR · 40 funcionários</span>';
        phone.clear();
        play(phone, tl, t, [
          ['day', 'Hoje'],
          ['out', 'Oi! Vocês fazem PGR pra construtora?', '09:02'],
          ['fn', function () { cols[0].insertBefore(card, cols[0].children[1]); card.style.animation = 'pop-in 360ms cubic-bezier(.22,1,.36,1)'; }],
          ['typing'],
          ['in', 'Fazemos sim! Quantos funcionários são e em qual cidade?', '09:02'],
          ['fn', function () { to(1, 'moved'); }],
          ['out', '40 funcionários, em Santos.', '09:03'],
          ['typing'],
          ['in', 'Marcos, o PGR fica em R$ 4.800,00, ou R$ 4.560,00 no Pix. Posso agendar a visita técnica?', '09:15'],
          ['fn', function () { $('span', card).innerHTML = 'PGR · <b>R$ 4.800,00</b>'; to(2, 'moved'); }],
          ['out', 'Fechado! Segue o comprovante.', '09:20'],
          ['doc', 'comprovante-pgr.pdf', '09:20'],
          ['fn', function () { $('span', card).innerHTML = 'PGR · <b>R$ 4.560,00</b>'; to(3, 'moved'); }],
          ['pause', 2200],
          ['fn', function () { to(4, 'won mine'); }],
          ['typing'],
          ['in', 'Pagamento confirmado! Vamos marcar a visita técnica.', '09:24'],
        ], function () { tl.again(t, 4000, go); }, { inGap: 1800, outGap: 1200 });
      }
      live($('.crm'), go, function () { tl.reset(); });
    })();

    /* =====================================================================
     * INTEGRAÇÕES: o fluxo com o Google Agenda rodando
     * ===================================================================== */
    (function integ() {
      var wrap = $('#wf-steps'), foot = $('#wf-foot'), grid = $('#daygrid'), tl = new Timeline(), round = 0;
      var CL = [
        { who: 'Ana Lima', what: 'limpeza de pele', when: 'sex 10h', slots: 'Quinta 15h · Sexta 9h · Sexta 10h', pick: 14 },
        { who: 'Thor (shih-tzu)', what: 'banho e tosa', when: 'qui 14h', slots: 'Quinta 9h · Quinta 14h', pick: 8 },
      ];
      var BUSY = [0, 2, 5, 6, 11, 13, 17, 18];
      function drawGrid(pick) { var h = ''; for (var i = 0; i < 20; i++) h += '<span class="' + (BUSY.indexOf(i) >= 0 ? 'busy' : 'free') + (i === pick ? ' pk' : '') + '"></span>'; grid.innerHTML = h; }
      drawGrid(-1);
      function step(lab, icoCls, ico, title, sub) {
        return '<div class="wf-step"><span class="lab">' + lab + '</span><div class="wf-box"><span class="ico ' + icoCls + '">' + ico + '</span><div><strong>' + esc(title) + '</strong><span>' + esc(sub) + '</span></div><span class="st"></span></div></div>';
      }
      function go() {
        var t = tl.reset(), c = CL[round % CL.length]; round++;
        drawGrid(-1);
        wrap.innerHTML = step('Etapa 1 · Pulso: pedido no WhatsApp', '', MARK, c.who + ' pediu horário', c.what)
          + step('Etapa 2 · Google Agenda: consultar horários livres', 'g', svg('search'), 'Horários livres encontrados', c.slots)
          + step('Etapa 3 · Google Agenda: criar evento', 'g', svg('cal'), c.what.charAt(0).toUpperCase() + c.what.slice(1) + ' · ' + c.who, c.when + ' · com nome, serviço e WhatsApp')
          + step('Etapa 4 · WhatsApp: confirmar com o cliente', 'w', svg('wa'), 'Confirmação enviada', 'Horário confirmado para ' + c.when);
        var stepsEl = $$('.wf-step', wrap);
        foot.className = 'wf-foot run'; $('span', foot).textContent = 'Executando…';
        stepsEl.forEach(function (s, i) {
          tl.at(t, 500 + i * 1500, function () { s.classList.add('run'); $('.st', s).innerHTML = '<span class="spin"></span>'; if (i === 1) $$('span', grid).forEach(function (x, k) { x.style.transitionDelay = (k * 25) + 'ms'; }); });
          tl.at(t, 500 + i * 1500 + 1100, function () { s.classList.remove('run'); s.classList.add('ok'); $('.st', s).innerHTML = '<span class="okb">' + svg('check', 3) + '</span>'; if (i === 2) { var p = $$('span', grid)[c.pick]; if (p) p.className = 'pick'; } });
        });
        tl.at(t, 500 + stepsEl.length * 1500, function () { foot.className = 'wf-foot done'; $('span', foot).textContent = 'Concluído · ' + c.who + ' marcado para ' + c.when; });
        tl.again(t, 500 + stepsEl.length * 1500 + 3200, go);
      }
      live($('.wf'), go, function () { tl.reset(); });
    })();
  })();
