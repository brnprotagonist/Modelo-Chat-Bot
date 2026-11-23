/* Pulso — comportamento do protótipo de "Adicionar serviço" e "Ligar a IA" (#401).
   Vanilla, sem dependência. Cada página usa só os ganchos que existem no HTML. */

(function () {
  'use strict';

  var FOCUSABLE = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');

  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var scrollLocks = 0;

  function lockScroll(on) {
    scrollLocks = Math.max(0, scrollLocks + (on ? 1 : -1));
    document.body.style.overflow = scrollLocks > 0 ? 'hidden' : '';
  }

  function visibleFocusables(layer) {
    return Array.prototype.filter.call(layer.querySelectorAll(FOCUSABLE), function (el) {
      return el.getClientRects().length > 0;
    });
  }

  /** Prende o Tab na camada e fecha pelo Esc; devolve o foco ao abridor. */
  function trapFocus(layer, onEscape) {
    var returnTo = document.activeElement;

    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscape();
        return;
      }
      if (event.key !== 'Tab') return;

      var items = visibleFocusables(layer);
      if (items.length === 0) return;

      var first = items[0];
      var last = items[items.length - 1];
      var inside = layer.contains(document.activeElement);

      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKey);

    return {
      focusInitial: function () {
        var target = layer.querySelector('[data-autofocus]') || visibleFocusables(layer)[0] || layer;
        target.focus();
      },
      release: function () {
        document.removeEventListener('keydown', onKey);
        if (returnTo && typeof returnTo.focus === 'function' && document.contains(returnTo)) {
          returnTo.focus();
        }
      },
    };
  }

  /** Camada lateral/central: abre com transição, fecha devolvendo o foco. */
  function createLayer(options) {
    var layer = options.layer;
    var backdrop = options.backdrop;
    var duration = reducedMotion.matches ? 0 : options.duration || 240;
    var trap = null;
    var open = false;

    var api = {
      isOpen: function () {
        return open;
      },
      open: function () {
        if (open) return;
        open = true;
        layer.inert = false;
        layer.removeAttribute('aria-hidden');
        if (backdrop) {
          backdrop.hidden = false;
          backdrop.getBoundingClientRect();
          backdrop.classList.add('is-open');
        }
        layer.getBoundingClientRect();
        layer.classList.add('is-open');
        lockScroll(true);
        trap = trapFocus(layer, api.close);
        window.setTimeout(function () {
          if (open) trap.focusInitial();
        }, 40);
        if (options.onOpen) options.onOpen();
      },
      close: function () {
        if (!open) return;
        open = false;
        layer.classList.remove('is-open');
        if (backdrop) backdrop.classList.remove('is-open');
        lockScroll(false);
        var current = trap;
        trap = null;
        if (current) current.release();
        window.setTimeout(function () {
          if (open) return;
          layer.inert = true;
          layer.setAttribute('aria-hidden', 'true');
          if (backdrop) backdrop.hidden = true;
        }, duration);
        if (options.onClose) options.onClose();
      },
    };

    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    if (backdrop) {
      backdrop.hidden = true;
      backdrop.addEventListener('click', api.close);
    }

    return api;
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms);
    });
  }

  function setValue(el, value) {
    if (!el) return;
    var field = el.closest('.field');
    if (field) field.classList.add('is-filling');
    el.value = value;
    el.classList.remove('is-filled');
    void el.offsetWidth;
    el.classList.add('is-filled');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    window.setTimeout(function () {
      if (field) field.classList.remove('is-filling');
    }, 420);
  }

  /* ---------------- Adicionar serviço ---------------- */

  function initServicePanel() {
    var panelEl = $('[data-panel="servico"]');
    if (!panelEl) return;

    var panel = createLayer({ layer: panelEl, backdrop: $('[data-backdrop="servico"]'), duration: 260 });
    var opener = $('[data-open-service]');
    var form = $('[data-service-form]', panelEl);
    var list = $('[data-service-list]');
    var name = $('[data-field="nome"]', panelEl);
    var type = $('[data-field="tipo"]', panelEl);
    var price = $('[data-field="preco"]', panelEl);
    var basis = $('[data-field="base"]', panelEl);
    var included = $('[data-field="incluido"]', panelEl);
    var handoff = $('[data-field="handoff"]', panelEl);
    var story = $('[data-field="relato"]', panelEl);
    var status = $('[data-ai-status]', panelEl);
    var error = $('[data-ai-error]', panelEl);
    var aiButton = $('[data-ai-fill]', panelEl);
    var manualButton = $('[data-ai-manual]', panelEl);
    var saveButton = $('[data-save]', panelEl);
    var simulate = $('[data-simulate-error]');
    var announce = $('[data-announce]');
    var busy = false;

    var AI_SEQUENCE = [
      { el: name, value: 'Depilação a laser' },
      { el: type, value: 'servico' },
      { el: price, value: 'R$ 150' },
      { el: basis, value: 'sessao' },
    ];

    function setBusy(on) {
      busy = on;
      aiButton.disabled = on;
      aiButton.classList.toggle('is-busy', on);
      saveButton.disabled = on;
    }

    function clearFields() {
      [name, price, included, handoff].forEach(function (el) {
        if (!el) return;
        el.value = '';
        el.classList.remove('is-filled');
      });
      if (type) type.value = '';
      if (basis) basis.value = '';
      error.hidden = true;
    }

    function resetPanel() {
      if (form) form.reset();
      clearFields();
      status.hidden = true;
      error.hidden = true;
      setBusy(false);
    }

    async function fillWithAI() {
      if (busy) return;
      error.hidden = true;
      status.hidden = false;
      setBusy(true);
      clearFields();
      await wait(1200);

      if (simulate && simulate.checked) {
        status.hidden = true;
        setBusy(false);
        error.hidden = false;
        var retry = $('[data-retry]', error);
        if (retry) retry.focus();
        return;
      }

      for (var i = 0; i < AI_SEQUENCE.length; i += 1) {
        var step = AI_SEQUENCE[i];
        if (!step.el) continue;
        setValue(step.el, step.value);
        await wait(reducedMotion.matches ? 120 : 340);
      }

      status.hidden = true;
      setBusy(false);
    }

    function openPanel() {
      resetPanel();
      var body = $('.panel__body', panelEl);
      if (body) body.scrollTop = 0;
      panel.open();
    }

    function saveService() {
      var value = (name.value || '').trim();
      var priceValue = (price.value || '').trim();
      var priceLabel = priceValue ? 'R$ ' + priceValue.replace(/^R\$\s*/, '') : 'Sem preço';
      var basisText = basis.options[basis.selectedIndex] ? basis.options[basis.selectedIndex].text : '';

      var item = document.createElement('li');
      item.className = 'row is-new';

      var text = document.createElement('div');
      text.className = 'row__text';
      var title = document.createElement('strong');
      title.textContent = value || 'Serviço sem nome';
      var subtitle = document.createElement('span');
      subtitle.textContent = 'Serviço novo · aguardando publicação no Playbook';
      text.appendChild(title);
      text.appendChild(subtitle);

      var meta = document.createElement('div');
      meta.className = 'row__meta';
      var priceEl = document.createElement('span');
      priceEl.textContent = priceLabel;
      var basisEl = document.createElement('span');
      basisEl.className = 'badge';
      basisEl.textContent = basisText || 'por sessão';
      meta.appendChild(priceEl);
      meta.appendChild(basisEl);

      item.appendChild(text);
      item.appendChild(meta);
      list.insertBefore(item, list.firstChild);

      if (announce) {
        announce.textContent = 'Serviço "' + (value || 'sem nome') + '" adicionado à lista.';
      }

      panel.close();
      window.setTimeout(function () {
        item.classList.remove('is-new');
      }, 1800);
      if (opener) opener.focus();
    }

    if (opener) opener.addEventListener('click', openPanel);
    $all('[data-close-panel]', panelEl).forEach(function (btn) {
      btn.addEventListener('click', function () {
        panel.close();
      });
    });

    if (aiButton) {
      aiButton.addEventListener('click', function () {
        fillWithAI();
      });
    }

    if (manualButton) {
      manualButton.addEventListener('click', function () {
        if (busy) return;
        clearFields();
        status.hidden = true;
        error.hidden = true;
        if (name) name.focus();
      });
    }

    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        if (busy) return;
        saveService();
      });
    }

    $all('[data-close-panel]', panelEl).forEach(function (btn) {
      btn.setAttribute('type', 'button');
    });

    var retry = $('[data-retry]');
    if (retry) {
      retry.addEventListener('click', function () {
        if (simulate) simulate.checked = false;
        fillWithAI();
      });
    }

    var simulated = $('[data-simulate-error]');
    if (simulated) {
      simulated.addEventListener('change', function () {
        error.hidden = true;
      });
    }

    $all('[data-example]', panelEl).forEach(function (chip) {
      chip.addEventListener('click', function () {
        var target = $(chip.getAttribute('data-example'), panelEl);
        if (!target) return;
        target.value = chip.getAttribute('data-value') || chip.textContent.trim();
        target.focus();
      });
    });

    if (story) {
      story.addEventListener('keydown', function (event) {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault();
          fillWithAI();
        }
      });
    }
  }

  /* ---------------- Ligar a IA ---------------- */

  function initAiDialog() {
    var dialogEl = $('[data-dialog="ligar-ia"]');
    if (!dialogEl) return;

    var dialog = createLayer({ layer: dialogEl, backdrop: null, duration: 200 });
    var opener = $('[data-open-ai]');
    var step = opener ? opener.closest('.step') : null;
    var confirmView = $('[data-view="confirm"]', dialogEl);
    var loadingView = $('[data-view="loading"]', dialogEl);
    var doneView = $('[data-view="done"]', dialogEl);
    var statusBadge = $('[data-ai-state]');
    var nextStep = $('[data-next-step]');
    var announce = $('[data-announce]');
    var confirmButton = $('[data-confirm-ai]', dialogEl);
    var busy = false;

    function showView(view) {
      [confirmView, loadingView, doneView].forEach(function (el) {
        if (el) el.hidden = el !== view;
      });
      var focusTarget = view ? $('[data-autofocus]', view) : null;
      if (focusTarget) focusTarget.focus();
    }

    function confetti(host) {
      if (reducedMotion.matches || !host) return;
      host.innerHTML = '';
      var colors = ['#147d64', '#62efa7', '#3478c7', '#6e58a8', '#9a6d16', '#b34444'];
      for (var i = 0; i < 26; i += 1) {
        var bit = document.createElement('i');
        bit.className = 'confetti__bit';
        bit.style.setProperty('--x', Math.round(Math.random() * 100) + '%');
        bit.style.setProperty('--c', colors[i % colors.length]);
        bit.style.setProperty('--delay', Math.round(Math.random() * 420) + 'ms');
        bit.style.setProperty('--dur', 1500 + Math.round(Math.random() * 900) + 'ms');
        bit.style.setProperty('--drift', Math.round((Math.random() - 0.5) * 140) + 'px');
        bit.style.setProperty('--rot', 260 + Math.round(Math.random() * 500) + 'deg');
        host.appendChild(bit);
      }
    }

    function finish() {
      if (busy) return;
      busy = true;
      if (statusBadge) {
        statusBadge.textContent = 'IA ligada';
        statusBadge.classList.remove('badge--yellow');
        statusBadge.classList.add('badge--green');
      }
      if (step) {
        step.classList.remove('step--current');
        step.classList.add('step--done');
        var mark = $('.step__mark', step);
        if (mark) mark.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-check" /></svg>';
        var badge = $('[data-step-badge]', step);
        if (badge) badge.textContent = 'Concluído';
        var action = $('[data-open-ai]', step);
        if (action) {
          action.hidden = true;
        }
        var note = $('[data-step-note]', step);
        if (note) {
          note.hidden = false;
          note.textContent = 'A IA responde seus clientes no WhatsApp desde agora.';
        }
      }
      if (nextStep) {
        nextStep.classList.remove('step--locked');
        nextStep.classList.add('step--current');
        var nextAction = $('[data-next-action]', nextStep);
        if (nextAction) nextAction.hidden = false;
      }
      if (announce) announce.textContent = 'IA ligada. O próximo passo é a primeira conversa real.';
      dialog.close();
      window.setTimeout(function () {
        var target = nextStep ? $('[data-next-action]', nextStep) : null;
        if (target) target.focus();
      }, 320);
    }

    if (opener) {
      opener.addEventListener('click', function () {
        busy = false;
        showView(confirmView);
        dialog.open();
      });
    }

    $all('[data-cancel-ai]', dialogEl).forEach(function (btn) {
      btn.addEventListener('click', function () {
        dialog.close();
      });
    });

    if (confirmButton) {
      confirmButton.addEventListener('click', async function () {
        if (busy) return;
        busy = true;
        showView(loadingView);
        await wait(reducedMotion.matches ? 300 : 1300);
        if (!dialog.isOpen()) {
          busy = false;
          return;
        }
        busy = false;
        doneView.hidden = false;
        showView(doneView);
        confetti($('[data-confetti]', dialogEl));
      });
    }

    var closeDone = $('[data-close-done]', dialogEl);
    if (closeDone) {
      closeDone.addEventListener('click', function () {
        finish();
      });
    }

    var nextAction = $('[data-next-action]', document);
    if (nextAction) {
      nextAction.addEventListener('click', function (event) {
        event.preventDefault();
        var hint = $('[data-next-hint]');
        if (hint) hint.hidden = false;
      });
    }
  }

  function init() {
    initServicePanel();
    initAiDialog();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
