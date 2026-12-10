/* Pulso · protótipo navegável do painel da empresa.
 * JS puro, sem biblioteca. Cada função de tela devolve HTML; as ações vêm
 * por data-action. Estrutura pensada para virar componentes React. */
(() => {
  'use strict';

  /* =================================================================
   * Utilidades
   * ================================================================= */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => reduceMQ.matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const anim = (ms) => wait(reduced() ? 40 : ms);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const brl = (n) => BRL.format(n || 0);
  const parseBRL = (s) => {
    const v = parseFloat(String(s || '').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(v) ? v : 0;
  };
  const pctFmt = (n) => `${(Math.round(n * 10) / 10).toFixed(1).replace('.', ',')}%`;
  const first = (name) => String(name).split(' ')[0];
  const initials = (name) => String(name).split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const store = {
    get(k, d) { try { const v = localStorage.getItem('pulso:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('pulso:' + k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } },
  };
  const isMobile = () => matchMedia('(max-width: 900px)').matches;
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  /* =================================================================
   * Ícones (traço 1.8, 24×24)
   * ================================================================= */
  const ICON = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-5h4v5"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
    inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v6H3v-6Z"/>',
    kanban: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M19 15l.7 1.8L21.5 18l-1.8.7L19 20.5l-.7-1.8-1.8-.7 1.8-.7Z"/>',
    building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h2a2 2 0 0 1 2 2v10"/><path d="M8 7h4M8 11h4M8 15h4M2 21h20"/>',
    chevL: '<path d="m15 18-6-6 6-6"/>', chevR: '<path d="m9 18 6-6-6-6"/>', chevD: '<path d="m6 9 6 6 6-6"/>',
    panelL: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    panelR: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4Z"/><path d="M10 21h4"/>',
    more: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
    grid: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    send: '<path d="M4 12 20 4l-4 16-4-7Z"/><path d="m12 13 8-9"/>',
    arrowL: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    arrowR: '<path d="M5 12h14M12 5l7 7-7 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    alert: '<path d="M12 3 2 21h20Z"/><path d="M12 10v5M12 18h.01"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    play: '<path d="M7 4.5v15l12-7.5Z" fill="currentColor"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 20h2"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    whatsapp: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/><path d="M9 9.2c0 3.2 2.6 5.8 5.8 5.8l1-1.6-2-1-1 1a3.6 3.6 0 0 1-2.2-2.2l1-1-1-2Z"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5h.01"/>',
    logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    power: '<path d="M12 3v8"/><path d="M6.5 7a8 8 0 1 0 11 0"/>',
    money: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    upload: '<path d="M12 16V4M6 10l6-6 6 6"/><path d="M4 20h16"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    squarePlus: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2Z"/><path d="M9 8h6M9 12h6"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    clip: '<path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    video: '<rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10 6-3.5v11l-6-3.5"/>',
    phoneCall: '<path d="M5 3.5h3.5l2 5-2.4 1.6a11 11 0 0 0 5.8 5.8l1.6-2.4 5 2V19a2 2 0 0 1-2 2A17 17 0 0 1 3 5.5a2 2 0 0 1 2-2Z"/>',
    moreV: '<circle cx="12" cy="5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="19" r="1.4" fill="currentColor"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    sunrise: '<path d="M17 18a5 5 0 0 0-10 0"/><path d="M12 3v6M8 6l4-3 4 3M4.2 11.2l1.4 1.4M2 18h2M20 18h2M18.4 12.6l1.4-1.4M22 22H2"/>',
    moon: '<path d="M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5a6.6 6.6 0 0 0 10 10Z"/>',
    award: '<circle cx="12" cy="9" r="6"/><path d="m8.6 14.2-1.6 7.3 5-2.8 5 2.8-1.6-7.3"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  };
  const icon = (n, extra = '') => `<svg class="ui-icon ${extra}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n] || ''}</svg>`;
  const doneCheck = () => '<svg class="done-check" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22"/><path d="m14.5 24.5 6.5 6.5 12.5-13"/></svg>';

  /* =================================================================
   * Dados de exemplo (Blessing Treinamentos · quinta, 10/12, 14:20)
   * ================================================================= */
  const T0 = Date.now();
  const STAGES = [
    { id: 'novo', label: 'Novo' },
    { id: 'atendimento', label: 'Em atendimento' },
    { id: 'aguard-orcamento', label: 'Aguardando orçamento' },
    { id: 'orcamento-enviado', label: 'Orçamento enviado' },
    { id: 'aguard-pagamento', label: 'Aguardando pagamento' },
    { id: 'comprovante', label: 'Comprovante enviado' },
    { id: 'comprou', label: 'Comprou' },
    { id: 'sem-interesse', label: 'Sem interesse' },
  ];
  const stageOf = (id) => STAGES.find((s) => s.id === id) || STAGES[0];
  const TEMP = { quente: 'Quente', morno: 'Morno', frio: 'Frio' };
  const PEND_TYPE = {
    orcamento: { badge: 'Orçamento', tone: 'warning', label: 'Esperando orçamento' },
    condicao: { badge: 'Condição', tone: 'brand', label: 'Pediu condição fora da política' },
    comprovante: { badge: 'Comprovante', tone: 'success', label: 'Comprovante para conferir' },
    pergunta: { badge: 'Pergunta', tone: 'info', label: 'Pergunta sem resposta' },
  };
  const STEPS = [
    { id: 'empresa', label: 'Explicar a empresa', go: '#/assistente' },
    { id: 'testar', label: 'Testar 3 perguntas', go: '#/assistente', tab: 'testar' },
    { id: 'publicar', label: 'Publicar o assistente', go: '#/assistente' },
    { id: 'whatsapp', label: 'Conectar o WhatsApp', go: '#/perfil/whatsapp' },
    { id: 'ia', label: 'Ligar a IA', go: '#/perfil/assistente' },
    { id: 'conversa', label: 'Primeira conversa real', go: '#/conversas' },
  ];
  const HIST = {
    '7d': { conversas: 41, vendas: 5, valor: 6982.5, ia: '41 s', humano: '11 min' },
    '30d': { conversas: 152, vendas: 17, valor: 23410, ia: '40 s', humano: '14 min' },
  };

  function clientsSeed() {
    return [
      {
        id: 'ana', name: 'Ana Beatriz Lopes', org: 'Lopes Manutenção Predial', tone: 1, stage: 'novo', temp: 'morno', ai: 'ia',
        interest: 'NR-35 · ainda sem número de pessoas', value: 0, day: 'hoje', time: '14:12',
        summary: 'Viu o anúncio no Instagram e quer entender o NR-35. A IA explicou o treinamento e perguntou quantas pessoas.',
        next: 'Esperar a cliente dizer quantas pessoas vão fazer.',
        msgs: [
          ['cliente', '14:11', 'Oi, vi o anúncio de vocês no Instagram. Como funciona o NR-35?'],
          ['ia', '14:12', 'Oi, Ana! O NR-35 é o treinamento obrigatório para quem trabalha em altura. A turma tem 8 horas, sai R$ 150,00 por pessoa e inclui o certificado. Para quantas pessoas seria?'],
        ],
      },
      {
        id: 'diego', name: 'Diego Martins', org: 'Martins Telhados', tone: 5, stage: 'novo', temp: 'frio', ai: 'ia',
        interest: 'Quer saber se atendem em Praia Grande', value: 0, day: 'hoje', time: '13:50',
        summary: 'Perguntou se a Blessing atende em Praia Grande. A IA confirmou e perguntou o que ele procura.',
        next: 'Aguardar a resposta do cliente.',
        msgs: [
          ['cliente', '13:48', 'Boa tarde, vocês atendem em Praia Grande?'],
          ['ia', '13:50', 'Atendemos sim, Diego! Fazemos o treinamento na sua empresa ou na nossa sala em Santos. Você procura o NR-35 ou o PGR?'],
        ],
      },
      {
        id: 'juliana', name: 'Juliana Ferreira', org: 'JF Facilities', tone: 4, stage: 'atendimento', temp: 'quente', ai: 'pendencia',
        interest: 'NR-35 para 8 pessoas', value: 1200, day: 'hoje', time: '13:59',
        summary: 'Quer o NR-35 para 8 pessoas da equipe e pediu 6x no cartão. A política permite até 3x.',
        next: 'Você decide se aceita parcelar em 6x.',
        msgs: [
          ['cliente', '13:52', 'Oi! Preciso do NR-35 para 8 pessoas da minha equipe.'],
          ['ia', '13:52', 'Oi, Juliana! O NR-35 sai R$ 150,00 por pessoa, então para 8 pessoas fica R$ 1.200,00. No Pix tem 5% de desconto: R$ 1.140,00.'],
          ['cliente', '13:57', 'Consigo parcelar em 6x no cartão?'],
          ['ia', '13:58', 'Hoje parcelamos em até 3x sem juros. Vou ver com a equipe se dá para fazer em 6x e já te falo.'],
          ['evento', '13:59', 'A IA chamou você · condição fora da política', 'warning'],
        ],
      },
      {
        id: 'thiago', name: 'Thiago Nunes', org: 'Nunes Montagens Industriais', tone: 3, stage: 'atendimento', temp: 'quente', ai: 'humano',
        interest: 'NR-35 in company para 15 pessoas em Cubatão', value: 2250, day: 'hoje', time: '14:20', humanFor: 15 * 60,
        summary: 'Quer treinamento in company para 15 pessoas em Cubatão e pediu para falar com alguém sobre a data.',
        next: 'Você está combinando a data pelo WhatsApp.',
        msgs: [
          ['cliente', '14:05', 'Vocês fazem treinamento in company em Cubatão?'],
          ['ia', '14:06', 'Fazemos sim, Thiago! Para quantas pessoas seria?'],
          ['cliente', '14:12', 'Umas 15. Queria falar com alguém sobre a data.'],
          ['evento', '14:13', 'A IA chamou você · cliente pediu uma pessoa', 'warning'],
          ['voce', '14:20', 'Oi, Thiago! Aqui é o Rafael. Consigo turma in company na terça, 22/12. Te serve?'],
        ],
      },
      {
        id: 'renata', name: 'Renata Costa', org: 'Costa Elevadores', tone: 4, stage: 'atendimento', temp: 'morno', ai: 'pendencia',
        interest: 'NR-35 · dúvida sobre o certificado', value: 0, day: 'hoje', time: '14:16',
        summary: 'Já sabe o preço do NR-35. Perguntou se o certificado sai no mesmo dia, e a IA não tinha essa informação.',
        next: 'Responder a pergunta sobre o certificado.',
        msgs: [
          ['cliente', '14:09', 'Olá, quanto custa o NR-35?'],
          ['ia', '14:09', 'Olá, Renata! O NR-35 custa R$ 150,00 por pessoa, numa turma de 8 horas.'],
          ['cliente', '14:15', 'Vocês entregam o certificado no mesmo dia do treinamento?'],
          ['ia', '14:16', 'Boa pergunta! Vou confirmar com a equipe e já te respondo.'],
          ['evento', '14:16', 'A IA chamou você · pergunta sem resposta', 'warning'],
        ],
      },
      {
        id: 'marcos', name: 'Marcos Andrade', org: 'Construtora Andrade', tone: 2, stage: 'aguard-orcamento', temp: 'quente', ai: 'pendencia',
        interest: 'PGR para 40 funcionários em 2 canteiros', value: 0, day: 'hoje', time: '13:42',
        summary: 'Construtora com 40 funcionários em 2 canteiros em Santos. Quer o PGR e começar em janeiro.',
        next: 'Você informa o valor do PGR. A IA envia ao cliente.',
        msgs: [
          ['cliente', '13:31', 'Boa tarde! Vocês fazem PGR para construtora?'],
          ['ia', '13:31', 'Boa tarde, Marcos! Fazemos sim. O PGR é feito sob medida, com visita técnica. Para te passar um valor certo: quantos funcionários vocês têm e em quantos locais?'],
          ['cliente', '13:38', 'Somos 40 no total, divididos em 2 canteiros aqui em Santos.'],
          ['ia', '13:39', 'Perfeito. E vocês têm uma data em mente para começar?'],
          ['cliente', '13:41', 'Queria começar em janeiro, se der.'],
          ['ia', '13:42', 'Anotado! Vou confirmar o valor com a equipe e já te retorno, tá bom?'],
          ['evento', '13:42', 'A IA chamou você · orçamento do PGR', 'warning'],
        ],
      },
      {
        id: 'fernanda', name: 'Fernanda Rocha', org: 'Rocha Logística', tone: 1, stage: 'orcamento-enviado', temp: 'morno', ai: 'ia',
        interest: 'PGR para galpão com 25 funcionários', value: 3200, day: 'ontem', time: '16:05',
        summary: 'Recebeu o orçamento do PGR ontem. Disse que vai levar para a diretoria.',
        next: 'A IA retoma amanhã se a cliente não responder.',
        msgs: [
          ['cliente', '15:40', 'Preciso de um PGR para o nosso galpão em Guarujá, são 25 funcionários.'],
          ['ia', '15:41', 'Oi, Fernanda! Vou confirmar o valor com a equipe e já te retorno.'],
          ['ia', '16:04', 'Fernanda, o PGR do galpão fica em R$ 3.200,00, com visita técnica e inventário de riscos. Prazo de 12 dias úteis.'],
          ['cliente', '16:05', 'Obrigada! Vou levar para a diretoria e te falo.'],
        ],
      },
      {
        id: 'camila', name: 'Camila Duarte', org: 'Duarte Pinturas', tone: 4, stage: 'aguard-pagamento', temp: 'quente', ai: 'ia',
        interest: 'NR-35 para 3 pessoas · turma de 17/12', value: 427.5, day: 'hoje', time: '12:31',
        summary: 'Fechou 3 vagas na turma de 17/12 com desconto no Pix. Ficou de pagar hoje.',
        next: 'Esperar o comprovante.',
        msgs: [
          ['cliente', '12:20', 'Quero garantir 3 vagas na turma do dia 17.'],
          ['ia', '12:21', 'Perfeito, Camila! São 3 vagas por R$ 450,00, ou R$ 427,50 no Pix. Prefere qual?'],
          ['cliente', '12:30', 'Pix. Pago ainda hoje.'],
          ['ia', '12:31', 'Combinado! A chave Pix é o CNPJ da Blessing. Quando pagar, me manda o comprovante por aqui.'],
        ],
      },
      {
        id: 'paulo', name: 'Paulo Ribeiro', org: 'Ribeiro Instalações', tone: 5, stage: 'comprovante', temp: 'quente', ai: 'pendencia',
        interest: 'NR-35 para 4 pessoas · turma de 17/12', value: 570, day: 'hoje', time: '14:11',
        summary: 'Confirmou 4 vagas na turma de 17/12 e mandou o comprovante do Pix.',
        next: 'Você confere se o Pix caiu e confirma o pagamento.',
        msgs: [
          ['cliente', '14:02', 'Bom dia, quero confirmar as 4 vagas do NR-35 do dia 17.'],
          ['ia', '14:03', 'Confirmado, Paulo! São 4 vagas para 17/12. No Pix fica R$ 570,00. A chave é o CNPJ da Blessing.'],
          ['cliente', '14:11', '', { file: 'pix_blessing.pdf' }],
          ['ia', '14:11', 'Recebi o comprovante! Vou só confirmar com a equipe e já te aviso.'],
          ['evento', '14:11', 'A IA chamou você · comprovante para conferir', 'warning'],
        ],
      },
      {
        id: 'luciana', name: 'Luciana Prado', org: 'Prado Engenharia', tone: 3, stage: 'comprou', temp: 'quente', ai: 'ia',
        interest: 'NR-35 para 6 pessoas · turma de 17/12', value: 855, day: 'hoje', time: '10:42',
        summary: 'Comprou 6 vagas na turma de 17/12. Pagamento confirmado hoje às 10:42.',
        next: 'A IA manda o lembrete da turma na véspera.',
        msgs: [
          ['cliente', '09:58', 'Bom dia! Fechado o NR-35 para 6 pessoas.'],
          ['ia', '09:59', 'Ótimo, Luciana! No Pix fica R$ 855,00. Pode mandar o comprovante por aqui.'],
          ['cliente', '10:31', '', { file: 'comprovante_prado.pdf' }],
          ['evento', '10:42', 'Você confirmou o pagamento · Comprou', 'success'],
          ['ia', '10:42', 'Pagamento confirmado! As 6 vagas estão garantidas para 17/12, às 8h. Mando um lembrete na véspera.'],
        ],
      },
      {
        id: 'roberto', name: 'Roberto Almeida', org: 'Almeida Andaimes', tone: 2, stage: 'comprou', temp: 'quente', ai: 'ia',
        interest: 'NR-35 para 10 pessoas · in company', value: 1425, day: 'ontem', time: '17:20',
        summary: 'Comprou turma in company para 10 pessoas. Pagamento confirmado ontem.',
        next: 'Treinamento marcado para 15/12.',
        msgs: [
          ['ia', '17:12', 'Roberto, no Pix a turma in company para 10 pessoas fica R$ 1.425,00.'],
          ['cliente', '17:18', '', { file: 'pix_almeida.pdf' }],
          ['evento', '17:20', 'Você confirmou o pagamento · Comprou', 'success'],
        ],
      },
      {
        id: 'sergio', name: 'Sérgio Campos', org: 'Campos Reformas', tone: 1, stage: 'sem-interesse', temp: 'frio', ai: 'ia',
        interest: 'NR-35 para 2 pessoas', value: 300, day: '08/12', time: '11:03',
        summary: 'Achou o valor alto para 2 pessoas e disse que vai esperar o ano que vem.',
        next: 'A IA não insiste. Retoma só se ele escrever.',
        msgs: [
          ['ia', '10:50', 'Sérgio, para 2 pessoas fica R$ 300,00, ou R$ 285,00 no Pix.'],
          ['cliente', '11:03', 'Ficou caro para agora. Vou deixar para o ano que vem.'],
        ],
      },
    ];
  }

  function pendingsSeed() {
    const at = (m) => T0 - m * 60000;
    return [
      { id: 'p-marcos', client: 'marcos', type: 'orcamento', at: at(38), expects: 'Orçamento do PGR para 40 funcionários', quote: 'Somos 40 no total, divididos em 2 canteiros aqui em Santos. Queria começar em janeiro.' },
      { id: 'p-juliana', client: 'juliana', type: 'condicao', at: at(21), expects: 'Parcelar o NR-35 de 8 pessoas em 6x', asked: '6x', limit: 'até 3x', detail: '8 pessoas · R$ 1.200,00', quote: 'Consigo parcelar em 6x no cartão?' },
      { id: 'p-paulo', client: 'paulo', type: 'comprovante', at: at(9), expects: 'Confirmação do pagamento das 4 vagas', amount: 570, file: 'pix_blessing.pdf' },
      { id: 'p-renata', client: 'renata', type: 'pergunta', at: at(4), expects: 'Resposta sobre o certificado', quote: 'Vocês entregam o certificado no mesmo dia do treinamento?' },
    ];
  }

  function assistantSeed(kind) {
    if (kind === 'nova') {
      return {
        name: 'Blessing Treinamentos', about: '', region: '', bot: 'Joy', site: '', services: [],
        pix: 0, parcelas: 1, sinal: 0, extras: '',
        call: { orcamento: true, politica: true, comprovante: true, pergunta: true, pessoa: true }, callOther: '', tone: 'proximo', knowledge: [], goal: '', ask: [], publico: '',
      };
    }
    return {
      name: 'Blessing Treinamentos',
      about: 'Consultoria de segurança do trabalho. Fazemos treinamentos de NR e o PGR de empresas da Baixada Santista.',
      region: 'Santos e Baixada Santista', bot: 'Joy', site: '',
      services: [
        { id: 's1', name: 'Treinamento NR-35', kind: 'fixo', price: 150, unit: 'por pessoa' },
        { id: 's2', name: 'PGR', kind: 'consulta', price: 0, unit: 'por empresa' },
      ],
      pix: 5, parcelas: 3, sinal: 30, extras: 'Turmas fechadas a partir de 10 pessoas podem ser na empresa do cliente.',
      goal: 'Fechar a venda.', ask: ['Nome', 'Empresa', 'Número de pessoas', 'Cidade'], publico: 'Construtoras, indústrias e prestadores de serviço da Baixada Santista.',
      call: { orcamento: true, politica: true, comprovante: true, pergunta: true, pessoa: true }, callOther: '', tone: 'proximo', knowledge: [],
    };
  }

  function seed(kind) {
    const nova = kind === 'nova';
    let clients = nova ? [] : clientsSeed();
    let pendings = nova ? [] : pendingsSeed();
    if (kind === 'demo') {
      clients = clients.filter((c) => c.id !== 'paulo' && c.id !== 'renata');
      pendings = pendings.filter((p) => p.client === 'marcos' || p.client === 'juliana');
    }
    clients.forEach((c) => { if (c.humanFor) { c.humanTotal = c.humanFor; c.humanUntil = T0 + c.humanFor * 1000; } });
    const assistant = assistantSeed(kind);
    const done = !nova;
    return {
      kind, clients, pendings, assistant, company: 'Blessing Treinamentos',
      published: JSON.parse(JSON.stringify(assistant)),
      version: nova ? 0 : 2,
      waConnected: !nova, iaOn: !nova,
      onboarding: Object.fromEntries(STEPS.map((s) => [s.id, done])),
      session: { vendas: 0, valor: 0 },
      sub: nova ? 'teste' : 'ativa',
      hours: [
        { d: 'Domingo', on: false, a: '08:00', b: '12:00' },
        { d: 'Segunda', on: true, a: '08:00', b: '18:00' },
        { d: 'Terça', on: true, a: '08:00', b: '18:00' },
        { d: 'Quarta', on: true, a: '08:00', b: '18:00' },
        { d: 'Quinta', on: true, a: '08:00', b: '18:00' },
        { d: 'Sexta', on: true, a: '08:00', b: '18:00' },
        { d: 'Sábado', on: true, a: '08:00', b: '12:00' },
      ],
      team: [
        { name: 'Rafael Lima', role: 'Dono', you: true, perms: 'Tudo' },
        { name: 'Patrícia Gomes', role: 'Atendimento', perms: 'Conversas, pendências e CRM' },
      ],
    };
  }

  /* =================================================================
   * Estado
   * ================================================================= */
  const S = {
    data: seed('uso'),
    route: { page: 'hoje', param: null },
    enter: true,
    menu: store.get('menu', 'open'),
    period: 'hoje',
    view: 'loading',
    inbox: { selected: 'marcos', state: 'todos', stage: 'todas', q: '', listOpen: store.get('inbox-list', true), detailsOpen: store.get('inbox-details', true), pane: 'list', overlay: false },
    crm: { q: '', mobileStage: 'aguard-orcamento', focus: null },
    perfil: { tab: 'dados', mobileOpen: false },
    asst: { tab: 'configurar', save: 'saved', sim: [], typing: false, tested: 0 },
    popup: null,
    counters: {},
    manualMoves: false,
    shownWaiting: false,
  };
  const client = (id) => S.data.clients.find((c) => c.id === id);
  const pendingFor = (cid, type) => S.data.pendings.find((p) => p.client === cid && (!type || p.type === type));
  const sortedPend = () => [...S.data.pendings].sort((a, b) => a.at - b.at);
  const minsAgo = (at) => Math.max(0, Math.floor((Date.now() - at) / 60000));
  const agoLabel = (at) => {
    const m = minsAgo(at);
    if (m < 1) return 'agora';
    if (m < 60) return `há ${m} min`;
    const h = Math.floor(m / 60);
    return `há ${h} h${m % 60 ? ` ${m % 60} min` : ''}`;
  };
  const owner = { name: 'Rafael Lima', initials: 'RL' };

  /* =================================================================
   * Pedaços reaproveitados
   * ================================================================= */
  const av = (c, size) => `<span class="avatar" ${size ? `data-size="${size}"` : ''} data-tone="${c.tone || 1}" aria-hidden="true">${initials(c.name)}</span>`;
  const stageBadge = (id) => `<span class="ui-badge ui-stage" data-stage="${id}">${stageOf(id).label}</span>`;
  const tempHTML = (t) => `<span class="temp" data-temp="${t}"><i aria-hidden="true"><b></b><b></b><b></b></i>${TEMP[t]}</span>`;
  function aiChip(c) {
    if (c.ai === 'pendencia') return '<span class="ai-chip" data-state="pendencia"><span class="attn-dot" aria-hidden="true"></span>Pendência aberta</span>';
    if (c.ai === 'humano') return '<span class="ai-chip" data-state="humano"><span class="state-dot" aria-hidden="true"></span>Você atendendo</span>';
    return '<span class="ai-chip" data-state="ia"><span class="live-pulse" style="width:8px;height:8px" aria-hidden="true"></span>IA atendendo</span>';
  }
  const dayLabel = (c) => (c.day === 'hoje' ? c.time : c.day === 'ontem' ? 'Ontem' : c.day);
  const lastPreview = (c) => {
    const m = [...c.msgs].reverse().find((x) => x[0] !== 'evento');
    if (!m) return '';
    const who = m[0] === 'ia' ? 'IA: ' : m[0] === 'voce' ? 'Você: ' : '';
    return who + (m[3] && m[3].file ? 'Comprovante enviado' : m[2]);
  };
  const ringSVG = (done, total, size = 36) => {
    const r = 15, C = 2 * Math.PI * r, off = C * (1 - done / total);
    return `<svg class="ring" viewBox="0 0 36 36" width="${size}" height="${size}" aria-hidden="true"><circle cx="18" cy="18" r="${r}" stroke="var(--ui-surface-soft)"/><circle cx="18" cy="18" r="${r}" stroke="var(--ui-brand)" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${off}" transform="rotate(-90 18 18)" style="transition:stroke-dashoffset .6s var(--ui-ease-out)"/><text x="18" y="22" text-anchor="middle" font-size="10" font-weight="800" fill="var(--ui-brand-ink)">${done}/${total}</text></svg>`;
  };
  const stepsDone = () => STEPS.filter((s) => S.data.onboarding[s.id]).length;

  function qrSVG(seedStr) {
    let h = 0; for (const ch of seedStr) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const n = 25; let cells = '';
    const rnd = () => { h ^= h << 13; h >>>= 0; h ^= h >> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
    const finder = (x, y) => `<rect x="${x}" y="${y}" width="7" height="7" fill="#17212b"/><rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="#fff"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3" fill="#17212b"/>`;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const inF = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
      if (!inF && rnd() > 0.52) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    }
    return `<svg class="pix-qr" viewBox="-1 -1 ${n + 2} ${n + 2}" role="img" aria-label="QR code de exemplo para pagamento por Pix" shape-rendering="crispEdges"><rect x="-1" y="-1" width="${n + 2}" height="${n + 2}" fill="#fff"/><g fill="#17212b">${cells}</g>${finder(0, 0)}${finder(n - 7, 0)}${finder(0, n - 7)}</svg>`;
  }

  /* =================================================================
   * Estrutura: menu lateral, cabeçalho, barra inferior
   * ================================================================= */
  const NAV = [
    { id: 'hoje', label: 'Hoje', icon: 'home', href: '#/hoje', pages: ['hoje'] },
    { id: 'atendimento', label: 'Atendimento', icon: 'chat', href: '#/conversas', pages: ['conversas', 'pendencias'] },
    { id: 'crm', label: 'CRM', icon: 'kanban', href: '#/crm', pages: ['crm'] },
    { id: 'assistente', label: 'Meu Assistente', short: 'Assistente', icon: 'sparkle', href: '#/assistente', pages: ['assistente'] },
    { id: 'perfil', label: 'Perfil da empresa', icon: 'building', href: '#/perfil', pages: ['perfil'] },
  ];

  const lockAttr = (page) => (pageAllowed(page) ? '' : 'data-locked aria-disabled="true"');
  /* nome da empresa: vem do cadastro quando a conta é nova */
  const companyName = () => S.data.company || 'Blessing Treinamentos';
  const companyInitials = () => initials(companyName()) || 'BT';
  function sidebarHTML() {
    const page = S.route.page, n = S.data.pendings.length;
    const d = S.data, done = stepsDone();
    const items = NAV.map((it) => {
      const cur = it.pages.includes(page);
      const badge = it.id === 'atendimento' && n ? `<span class="app-nav-badge" data-badge>${n}</span>` : '';
      let sub = '';
      if (it.id === 'atendimento') {
        sub = `<div class="app-nav-sub">
          <a class="app-nav-item" href="#/conversas" ${page === 'conversas' ? 'aria-current="page"' : ''} ${lockAttr('conversas')}><span class="app-nav-label">Conversas</span></a>
          <a class="app-nav-item" href="#/pendencias" ${page === 'pendencias' ? 'aria-current="page"' : ''} ${lockAttr('pendencias')}><span class="app-nav-label">Pendências</span>${n ? `<span class="count-badge" data-tone="soft" style="margin-left:auto">${n}</span>` : ''}</a>
        </div>`;
      }
      const locked = !pageAllowed(it.pages[0]);
      const un = S.justUnlocked && S.justUnlocked.includes(it.pages[0]) ? ' just-unlocked' : '';
      return `<a class="app-nav-item${un}" href="${it.href}" data-tour="nav-${it.id}" ${cur ? 'aria-current="page"' : ''} ${lockAttr(it.pages[0])} title="${locked ? `${it.label}: libera no tour` : it.label}">${icon(it.icon)}<span class="app-nav-label">${it.label}</span>${locked ? `<span class="nav-lock" aria-hidden="true">${icon('lock')}</span>` : badge}</a>${locked ? '' : sub}`;
    }).join('');
    const steps = done < STEPS.length ? `
      <div class="steps-panel" data-tour="steps">
        <div class="steps-head">Primeiros passos <span>${done} de ${STEPS.length}</span></div>
        <div class="progress" role="progressbar" aria-label="Primeiros passos" aria-valuemin="0" aria-valuemax="${STEPS.length}" aria-valuenow="${done}"><i style="width:${(done / STEPS.length) * 100}%"></i></div>
        <ol class="steps-list">${stepsListHTML()}</ol>
      </div>
      <button class="steps-mini" style="border:0;background:none;padding:4px;justify-self:center" data-action="toggle-menu" aria-label="Primeiros passos: ${done} de ${STEPS.length}. Abrir o menu">${ringSVG(done, STEPS.length)}</button>` : '';
    const st = d.waConnected && d.iaOn
      ? '<div class="app-sidebar-status"><span class="live-pulse" style="margin-top:3px" aria-hidden="true"></span><div class="app-sidebar-status-copy"><strong>IA atendendo</strong>WhatsApp conectado · verificado há 4 min</div></div>'
      : `<div class="app-sidebar-status" data-tone="off"><span class="state-dot" style="color:var(--ui-muted);margin-top:4px" aria-hidden="true"></span><div class="app-sidebar-status-copy"><strong>${d.waConnected ? 'IA desligada' : 'WhatsApp não conectado'}</strong>${d.waConnected ? 'Ligue a IA para começar a atender' : 'Conecte para a IA começar a atender'}</div></div>`;
    return `
      <div class="app-sidebar-top">
        <a class="app-sidebar-brand" href="#/hoje" aria-label="Pulso, ir para Hoje">
          <img class="brand-wordmark" src="assets/pulso-wordmark-light.svg" alt="Pulso" width="92" height="15">
          <img class="brand-mark" src="assets/pulso-mark.svg" alt="Pulso" width="30" height="30">
        </a>
        <button class="icon-button app-sidebar-collapse" data-action="toggle-menu" aria-label="${S.menu === 'collapsed' ? 'Abrir o menu' : 'Recolher o menu'}" aria-expanded="${S.menu !== 'collapsed'}">${icon('chevL')}</button>
      </div>
      <div class="app-sidebar-company" title="${esc(d.assistant.name)}">
        <span class="company-avatar" aria-hidden="true">${esc(companyInitials())}</span>
        <span class="app-sidebar-company-name"><strong>${esc(companyName())}</strong><span>${d.kind === 'nova' ? 'Teste grátis até 17/12' : 'Segurança do trabalho'}</span></span>
      </div>
      <nav class="app-nav" aria-label="Páginas">${items}</nav>
      ${steps}
      ${st}`;
  }

  function stepsListHTML() {
    const ob = S.data.onboarding; let nextSet = false;
    return STEPS.map((s) => {
      const done = ob[s.id]; let next = false;
      if (!done && !nextSet) { next = true; nextSet = true; }
      return `<li><button class="step-item ${S.justDone === s.id ? 'just-done' : ''}" data-action="step-go" data-step="${s.id}" ${done ? 'data-done' : ''} ${next ? 'data-next' : ''}><span class="step-check">${done ? icon('check') : ''}</span>${s.label}${done ? '<span class="sr-only"> (feito)</span>' : ''}</button></li>`;
    }).join('');
  }

  function headerHTML() {
    const n = S.data.pendings.length;
    const pill = n ? `<button class="waiting-pill" data-action="open-waiting" data-tour="waiting" aria-label="${n} ${n === 1 ? 'cliente esperando' : 'clientes esperando'} você. Resolver">
        <span class="attn-dot" aria-hidden="true"></span><span><span class="tnum" data-badge>${n}</span> <span class="long">${n === 1 ? 'cliente esperando' : 'clientes esperando'}</span><span class="mobile-only"> esperando</span></span><span class="go">Resolver ${icon('arrowR')}</span>
      </button>` : '';
    return `
      <div class="company-heading">
        <img class="brand-mark" src="assets/pulso-mark.svg" alt="" width="28" height="28">
        <strong>${esc(companyName())}</strong>
      </div>
      <div class="header-actions">
        ${pill}
        <button class="profile-trigger" data-action="profile-menu" aria-haspopup="menu" aria-expanded="false" aria-label="Menu do perfil">
          <span class="avatar" aria-hidden="true">${owner.initials}</span>
          <span class="profile-identity"><strong>${esc(owner.name)}</strong><span>Dono</span></span>
          <span class="desktop-only">${icon('chevD')}</span>
        </button>
      </div>`;
  }

  function mobileNavHTML() {
    const page = S.route.page, n = S.data.pendings.length;
    return NAV.slice(0, 4).map((it) => {
      const locked = !pageAllowed(it.pages[0]);
      const un = S.justUnlocked && S.justUnlocked.includes(it.pages[0]) ? ' just-unlocked' : '';
      return `<a class="mobile-nav-item${un}" href="${it.href}" data-tour="nav-${it.id}" ${it.pages.includes(page) ? 'aria-current="page"' : ''} ${lockAttr(it.pages[0])}>${locked ? icon('lock') : icon(it.icon)}<span>${it.short || it.label}</span>${!locked && it.id === 'atendimento' && n ? `<span class="mobile-nav-badge" data-badge>${n}</span>` : ''}</a>`;
    }).join('') + `<button class="mobile-nav-item" data-action="more-sheet" data-tour="nav-mais" ${['perfil', 'notificacoes'].includes(page) ? 'aria-current="page"' : ''}>${icon('grid')}<span>Mais</span></button>`;
  }
  function renderShell() {
    const shell = $('.app-shell');
    if (!shell) return;
    shell.dataset.menu = S.menu;
    $('#sidebar').innerHTML = sidebarHTML();
    $('#header').innerHTML = headerHTML();
    $('#mobilenav').innerHTML = mobileNavHTML();
  }
  function bumpBadges() {
    requestAnimationFrame(() => $$('[data-badge]').forEach((b) => { b.classList.remove('badge-bump'); void b.offsetWidth; b.classList.add('badge-bump'); }));
  }

  /* =================================================================
   * Página: Hoje
   * ================================================================= */
  /* Ilustrações próprias dos estados vazios, feitas com as formas do
   * símbolo da Pulso: o balão em "P" e os pontos verdes. */
  function illus(kind) {
    const bubble = (x, y, s, fill = '#efeafb', stroke = '#6e58a8') => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M10 8h44c12 0 19 7 19 18s-7 18-19 18H10V8Z" fill="${fill}" stroke="${stroke}" stroke-width="4" stroke-linejoin="round"/><path d="M10 44v14l14-14" fill="${fill}" stroke="${stroke}" stroke-width="4" stroke-linejoin="round"/></g>`;
    const star = (x, y, r, c = '#8b74cb', d = 0) => `<path class="tw" style="animation-delay:${d}s" d="M${x} ${y - r}l${r * 0.3} ${r * 0.7} ${r * 0.7} ${r * 0.3}-${r * 0.7} ${r * 0.3}-${r * 0.3} ${r * 0.7}-${r * 0.3}-${r * 0.7}-${r * 0.7}-${r * 0.3} ${r * 0.7}-${r * 0.3}Z" fill="${c}"/>`;
    const dots = (x, y, c = '#62efa7') => `<circle cx="${x}" cy="${y}" r="4.2" fill="${c}"/><circle cx="${x + 13}" cy="${y}" r="4.2" fill="${c}"/><circle cx="${x + 26}" cy="${y}" r="4.2" fill="${c}"/>`;
    const art = {
      done: `${bubble(30, 14, 1.05)}<path d="M50 44l9 9 18-19" fill="none" stroke="#147d64" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>${star(118, 22, 7, '#8b74cb', 0)}${star(22, 26, 5, '#62efa7', 0.6)}${star(122, 70, 4, '#62efa7', 1.2)}`,
      chat: `${bubble(54, 8, 0.8, '#fff', '#c9bfe6')}${bubble(20, 26, 1, '#efeafb', '#6e58a8')}${dots(42, 52)}${star(124, 18, 5, '#8b74cb', 0.3)}`,
      funnel: `<rect x="24" y="22" width="46" height="34" rx="8" fill="#fff" stroke="#c9bfe6" stroke-width="3"/><rect x="48" y="36" width="46" height="34" rx="8" fill="#efeafb" stroke="#6e58a8" stroke-width="3.5"/><circle cx="60" cy="49" r="4" fill="#62efa7"/><path d="M58 60h24" stroke="#6e58a8" stroke-width="3" stroke-linecap="round"/><path d="M100 53h18m-6-6 6 6-6 6" fill="none" stroke="#147d64" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>${star(118, 24, 6, '#8b74cb', 0.4)}`,
      error: `${bubble(30, 14, 1.05, '#fdeaea', '#b34444')}<path d="M46 40l8 8 8-10 8 10 8-8" fill="none" stroke="#b34444" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>${star(120, 24, 5, '#e3a744', 0.2)}`,
      lock: `${bubble(30, 14, 1.05, '#f1f3f6', '#8a96a3')}<rect x="54" y="38" width="24" height="18" rx="4" fill="#fff" stroke="#4f5e6b" stroke-width="3.5"/><path d="M59 38v-5a7 7 0 0 1 14 0v5" fill="none" stroke="#4f5e6b" stroke-width="3.5"/>`,
    };
    return `<svg class="ui-illus" viewBox="0 0 140 96" aria-hidden="true">${art[kind] || art.done}</svg>`;
  }

  /* Saudação que muda com a hora do dia (manhã, tarde, noite). */
  const DAY = { manha: { hi: 'Bom dia', icon: 'sunrise', label: 'Manhã' }, tarde: { hi: 'Boa tarde', icon: 'sun', label: 'Tarde' }, noite: { hi: 'Boa noite', icon: 'moon', label: 'Noite' } };

  /* Cartão de conquista: calculado só a partir das vendas do dia. */
  function milestoneHTML() {
    const won = S.data.clients.filter((c) => c.stage === 'comprou' && c.day === 'hoje');
    if (!won.length) return '';
    const firstW = [...won].sort((x, y) => x.time.localeCompare(y.time))[0];
    const big = won.reduce((m, c) => (c.value > m.value ? c : m), won[0]);
    const ms = won.length > 1 && big !== firstW
      ? { key: `big-${big.id}`, eyebrow: 'Conquista do dia', title: 'Maior venda de hoje', who: big, sub: `Supera a primeira venda do dia (${brl(firstW.value)}). Confirmada às ${big.time}.` }
      : { key: `first-${firstW.id}`, eyebrow: 'Conquista do dia', title: 'Primeira venda de hoje', who: firstW, sub: `${firstW.interest}. Confirmada às ${firstW.time}.` };
    if (S.milestoneDismissed === ms.key) return '';
    const isNew = S.milestoneSeen && S.milestoneSeen !== ms.key;
    if (isNew) S.milestoneCelebrate = true;
    S.milestoneSeen = ms.key;
    return `<section class="milestone${isNew ? ' is-new' : ''}" aria-label="${ms.title}">
      <span class="milestone-icon" aria-hidden="true">${icon('award')}</span>
      <div class="milestone-copy"><span class="eyebrow">${ms.eyebrow}</span><strong>${ms.title}: ${esc(ms.who.name)} · ${brl(ms.who.value)}</strong><span>${esc(ms.sub)}</span></div>
      <button class="icon-button" data-action="milestone-close" data-key="${ms.key}" aria-label="Dispensar">${icon('x')}</button>
    </section>`;
  }

  /* Prévia ao passar o mouse sobre um cliente na lista de conversas. */
  const hov = { t: null, item: null, el: null };
  function hideHover() { clearTimeout(hov.t); hov.item = null; if (hov.el) { hov.el.remove(); hov.el = null; } }
  function showHover(item) {
    const c = client(item.dataset.id); if (!c || !document.contains(item)) return;
    const lastClient = [...c.msgs].reverse().find((m) => m[0] === 'cliente');
    const el = document.createElement('div'); el.className = 'hover-card'; el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `<div class="hover-card-top">${av(c)}<div><strong>${esc(c.name)}</strong><span>${esc(c.org)}</span></div></div>
      <div class="hover-card-tags">${stageBadge(c.stage)}${tempHTML(c.temp)}</div>
      ${lastClient ? `<p class="hover-card-quote"><b>Última mensagem · ${lastClient[1]}</b>${lastClient[3] && lastClient[3].file ? 'Comprovante enviado' : esc(lastClient[2])}</p>` : ''}
      <div class="hover-card-foot">${aiChip(c)}${c.value ? `<span class="tnum">${brl(c.value)}</span>` : ''}</div>`;
    document.body.appendChild(el); hov.el = el;
    const r = item.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    let left = r.right + 10; if (left + w > innerWidth - 10) left = Math.max(10, r.left - w - 10);
    const top = Math.max(10, Math.min(r.top, innerHeight - h - 10));
    Object.assign(el.style, { left: left + 'px', top: top + 'px' });
  }
  document.addEventListener('mouseover', (e) => {
    const it = e.target.closest && e.target.closest('.convo-item');
    if (!it || matchMedia('(hover: none)').matches) return;
    if (hov.item === it) return;
    hideHover(); hov.item = it;
    hov.t = setTimeout(() => showHover(it), 420);
  });
  document.addEventListener('mouseout', (e) => { const it = e.target.closest && e.target.closest('.convo-item'); if (it && !it.contains(e.relatedTarget)) hideHover(); });
  document.addEventListener('scroll', hideHover, true);
  document.addEventListener('pointerdown', hideHover, true);

  /* -----------------------------------------------------------------
   * Número da frase "A IA está cuidando de N conversas agora".
   * É o número REAL, calculado na hora a partir das conversas:
   *   conta as conversas abertas, ou seja, Etapa diferente de
   *   "Comprou" e "Sem interesse", cujo estado do atendimento é
   *   "IA atendendo" (c.ai === 'ia').
   * Não entram: pendência aberta (está esperando você), "Você está
   * atendendo" (pausa de 15 min) e conversas fechadas.
   * Muda ao vivo: quando você resolve uma pendência, quando a pausa de
   * 15 min termina e quando chega conversa nova. No app, a mesma regra
   * deve vir do back-end (ex.: GET /conversas?estado=ia&aberta=true).
   * ----------------------------------------------------------------- */
  const ETAPAS_FECHADAS = ['comprou', 'sem-interesse'];
  function conversasComIA(clients = S.data.clients) {
    return clients.filter((c) => c.ai === 'ia' && !ETAPAS_FECHADAS.includes(c.stage)).length;
  }
  function iaNowSentence(n) {
    const num = `<strong class="tnum" data-metric="conversas-com-ia" title="Conversas abertas com a IA atendendo agora">${n}</strong>`;
    if (n === 0) return 'Nenhuma conversa está com a IA neste momento.';
    return `A IA está cuidando de ${num} ${n === 1 ? 'conversa' : 'conversas'} agora, sem precisar de você.`;
  }

  function periodStats() {
    const d = S.data;
    const today = d.clients.filter((c) => c.day === 'hoje');
    const won = d.clients.filter((c) => c.stage === 'comprou' && c.day === 'hoje');
    if (S.period === 'hoje') {
      const conv = today.length, v = won.length, val = won.reduce((a, c) => a + (c.value || 0), 0);
      return { conversas: conv, vendas: v, valor: val, conv: conv ? (v / conv) * 100 : 0, ia: conv ? '38 s' : 'Sem dado', humano: conv ? '7 min' : 'Sem dado' };
    }
    if (d.kind === 'nova') return { conversas: today.length, vendas: won.length, valor: won.reduce((a, c) => a + c.value, 0), conv: 0, ia: today.length ? '38 s' : 'Sem dado', humano: 'Sem dado' };
    const h = HIST[S.period];
    const conv = h.conversas, v = h.vendas + d.session.vendas, val = h.valor + d.session.valor;
    return { conversas: conv, vendas: v, valor: val, conv: (v / conv) * 100, ia: h.ia, humano: h.humano };
  }

  function pageHoje() {
    const d = S.data, pend = sortedPend(), n = pend.length, st = S.enter ? 'stagger' : '';
    const nova = d.kind === 'nova' && !d.clients.length;
    const iaNow = conversasComIA();
    const dp = DAY[S.dayPeriod] || DAY.tarde, hi = `${dp.hi}, ${esc(first(owner.name))}.`;
    const title = nova
      ? `${hi} <em>Vamos colocar seu vendedor para trabalhar.</em>`
      : n ? `${hi} <em>${n === 1 ? '1 cliente está esperando' : `${n} clientes estão esperando`} você.</em>`
        : `${hi} <em>Tudo em dia.</em>`;
    const sub = nova ? 'Siga os primeiros passos. Leva uns 10 minutos.' : iaNowSentence(iaNow);

    const groups = [
      { t: 'Pendências', icon: 'flag', tone: 'brand', items: pend.filter((p) => p.type === 'condicao' || p.type === 'pergunta'), empty: 'Nenhuma pendência agora.' },
      { t: 'Pagamentos para confirmar', icon: 'receipt', tone: 'success', items: pend.filter((p) => p.type === 'comprovante'), empty: 'Nenhum comprovante esperando.' },
      { t: 'Orçamentos esperando', icon: 'tag', tone: 'warning', items: pend.filter((p) => p.type === 'orcamento'), empty: 'Nenhum orçamento esperando.' },
    ];
    const needs = n ? `<div class="needs-grid">${groups.map((g) => `
        <div class="needs-group">
          <div class="needs-group-head"><span class="tile" data-tone="${g.tone}">${icon(g.icon)}</span>${g.t}<span class="count-badge">${g.items.length}</span></div>
          ${g.items.length ? `<ul class="ui-list ${st}">${g.items.map((p, i) => needRow(p, i)).join('')}</ul>`
            : `<div class="ui-list"><div class="need-empty">${icon('check')}${g.empty}</div></div>`}
        </div>`).join('')}</div>`
      : `<div class="ui-state-card" data-tone="success" style="margin:0;max-width:none">
          ${illus('done')}
          <h3 class="ui-state-title">Nada esperando por você agora</h3>
          <p class="ui-state-description">Orçamentos, pagamentos e pedidos de atendimento humano aparecem aqui quando precisam de uma decisão sua.</p>
          <div class="ui-state-actions"><a class="ui-button" data-variant="soft" href="#/conversas">Abrir conversas</a></div>
        </div>`;

    const m = periodStats();
    const periodLabel = { hoje: 'Hoje', '7d': '7 dias', '30d': '30 dias' };
    const emptyMetrics = !m.conversas;
    const series = d.kind === 'uso' && S.period !== '30d' ? [5, 6, 4, 7, 6, 4, d.clients.filter((c) => c.day === 'hoje').length] : null;
    const spark = series ? `<span class="spark" role="img" aria-label="Conversas nos últimos 7 dias: ${series.join(', ')}">${series.map((v, i) => `<i style="--i:${i};height:${Math.max(12, (v / Math.max(...series)) * 100)}%"></i>`).join('')}</span>` : '';
    const metrics = `
      <div class="metrics ${st}">
        <div class="ui-metric" style="--i:0"><span class="ui-metric-label">Conversas</span><span class="ui-metric-value"><span data-count="${m.conversas}" data-fmt="int" data-key="conv">${m.conversas}</span></span>${spark}<span class="ui-metric-hint">${spark ? 'Últimos 7 dias' : 'Com mensagem no período'}</span></div>
        <div class="ui-metric" style="--i:1"><span class="ui-metric-label">Vendas <span class="ui-badge ui-stage" data-stage="comprou">Comprou</span></span><span class="ui-metric-value"><span data-count="${m.vendas}" data-fmt="int" data-key="vendas">${m.vendas}</span></span><span class="ui-metric-hint"><span data-count="${m.valor}" data-fmt="brl" data-key="valor">${brl(m.valor)}</span> confirmados</span></div>
        <div class="ui-metric" style="--i:2"><span class="ui-metric-label">Conversão</span><span class="ui-metric-value"><span data-count="${m.conv}" data-fmt="pct" data-key="convp">${pctFmt(m.conv)}</span></span><span class="ui-metric-hint">Comprou ÷ conversas</span></div>
        <div class="ui-metric" style="--i:3"><span class="ui-metric-label">Tempo de resposta</span><div class="split"><span class="ui-metric-value">${m.ia === 'Sem dado' ? '<small>Sem dado</small>' : m.ia.replace(' ', '&nbsp;<small>') + '</small>'}</span><span>IA</span></div><span class="ui-metric-hint">Você: ${m.humano}</span></div>
        <div class="ui-metric" style="--i:4" ${n ? 'data-tone="attention"' : ''}><span class="ui-metric-label">Pendências abertas</span><span class="ui-metric-value"><span data-count="${n}" data-fmt="int" data-key="pend">${n}</span></span><span class="ui-metric-hint">Esperando você agora</span></div>
      </div>
      ${emptyMetrics ? `<div class="ui-state-card" data-flat><p class="ui-state-description">Ainda sem conversas. Veja como a IA responde:</p><div class="ui-state-actions"><a class="ui-button" data-variant="soft" href="#/assistente/testar">${icon('chat')} Testar</a></div></div>` : ''}`;

    return `
      <div class="today-hero" data-period="${S.dayPeriod || 'tarde'}">
        <span class="date">${icon(dp.icon)} Quinta, 10 de dezembro</span>
        <div class="today-hero-row">
          <div style="display:grid;gap:6px;min-width:0">
            <h1>${title}</h1>
            <p class="muted" style="font-size:14px">${sub}</p>
          </div>
          ${n ? `<button class="ui-button" data-variant="primary" data-size="lg" data-action="open-waiting">Resolver agora ${icon('arrowR')}</button>` : ''}
        </div>
      </div>
      ${milestoneHTML()}
      ${stepsDone() < STEPS.length ? `<div class="mobile-only">${stepsCardHTML()}</div>` : ''}
      <section class="ui-section" aria-labelledby="h-needs">
        <div class="ui-section-head"><h2 class="ui-section-title" id="h-needs">O que precisa de você agora</h2>${n ? '<span class="ui-section-meta">Do mais antigo para o mais novo</span>' : ''}</div>
        ${needs}
      </section>
      <section class="ui-section" aria-labelledby="h-metrics">
        <div class="ui-section-head">
          <h2 class="ui-section-title" id="h-metrics">Como foi ${S.period === 'hoje' ? 'hoje' : `nos últimos ${periodLabel[S.period]}`}</h2>
          <div class="ui-tablist" role="group" aria-label="Período">
            ${['hoje', '7d', '30d'].map((p) => `<button class="ui-tab" data-action="period" data-period="${p}" aria-pressed="${S.period === p}">${periodLabel[p]}</button>`).join('')}
          </div>
        </div>
        ${metrics}
      </section>`;
  }

  function needRow(p, i) {
    const c = client(p.client); const late = minsAgo(p.at) >= 30;
    return `<li style="--i:${i}"><div class="ui-list-row need-row">
      ${av(c)}
      <div class="ui-list-main">
        <span class="ui-list-title"><strong>${esc(c.name)}</strong></span>
        <span class="expects">${esc(p.expects)}</span>
        <span class="since" ${late ? 'data-late' : ''}>${agoLabel(p.at)}</span>
      </div>
      <div class="need-actions">
        <button class="ui-button" data-variant="soft" data-size="sm" data-action="open-waiting" data-id="${p.id}">Resolver</button>
        <a class="link-button" style="font-size:12px" href="#/conversas/${c.id}">Conversa</a>
      </div>
    </div></li>`;
  }

  function stepsCardHTML() {
    const done = stepsDone();
    return `<div class="ui-surface steps-card">
      <div class="steps-head" style="margin-bottom:8px">Primeiros passos <span>${done} de ${STEPS.length}</span></div>
      <div class="progress" style="margin-bottom:8px"><i style="width:${(done / STEPS.length) * 100}%"></i></div>
      <ol class="steps-list">${stepsListHTML()}</ol>
    </div>`;
  }

  /* =================================================================
   * Página: Atendimento · Conversas
   * ================================================================= */
  function atendTabs(cur) {
    const n = S.data.pendings.length;
    return `<nav class="ui-tablist" aria-label="Atendimento">
      <a class="ui-tab" href="#/conversas" ${cur === 'conversas' ? 'aria-current="page"' : ''}>Conversas</a>
      <a class="ui-tab" href="#/pendencias" ${cur === 'pendencias' ? 'aria-current="page"' : ''}>Pendências ${n ? `<span class="count-badge">${n}</span>` : ''}</a>
    </nav>`;
  }

  function filteredConvos() {
    const ib = S.inbox, q = ib.q.trim().toLowerCase();
    return S.data.clients.filter((c) =>
      (ib.state === 'todos' || c.ai === ib.state)
      && (ib.stage === 'todas' || c.stage === ib.stage)
      && (!q || (c.name + ' ' + c.org).toLowerCase().includes(q)));
  }

  function convoListHTML() {
    const list = filteredConvos();
    if (!S.data.clients.length) {
      return `<div class="ui-state-card" data-flat>
        ${illus('chat')}
        <h3 class="ui-state-title" style="font-size:16px">Ainda sem conversas</h3>
        <p class="ui-state-description">Quando um cliente mandar mensagem, a conversa aparece aqui. Veja como a IA responde:</p>
        <div class="ui-state-actions"><a class="ui-button" data-variant="soft" href="#/assistente/testar">Testar</a></div>
      </div>`;
    }
    if (!list.length) {
      return `<div class="ui-state-card" data-flat><p class="ui-state-description">Nenhuma conversa com esse filtro.</p><div class="ui-state-actions"><button class="ui-button" data-size="sm" data-action="clear-filters">Limpar filtros</button></div></div>`;
    }
    const sel = S.inbox.selected;
    return list.map((c) => `<button class="convo-item" data-action="select-convo" data-id="${c.id}" aria-current="${c.id === sel}" ${c.ai === 'pendencia' ? 'data-attn' : ''}>
      ${av(c)}
      <span class="convo-item-main">
        <span class="convo-item-top"><strong>${esc(c.name)}</strong><time>${dayLabel(c)}</time></span>
        <span class="convo-item-preview">${esc(lastPreview(c))}</span>
        <span class="convo-item-meta">${stageBadge(c.stage)}${aiChip(c)}</span>
      </span>
    </button>`).join('');
  }

  function stateCounts() {
    const cs = S.data.clients;
    return { todos: cs.length, ia: cs.filter((c) => c.ai === 'ia').length, pendencia: cs.filter((c) => c.ai === 'pendencia').length, humano: cs.filter((c) => c.ai === 'humano').length };
  }
  function listToolsHTML() {
    const k = stateCounts(), ib = S.inbox;
    const chips = [['todos', 'Todos'], ['pendencia', 'Pendência'], ['ia', 'IA atendendo'], ['humano', 'Você atendendo']];
    return `<div class="list-tools">
      <label class="search"><span class="sr-only">Buscar conversa</span>${icon('search')}<input class="ui-input" type="search" placeholder="Buscar conversa" value="${esc(ib.q)}" data-bind="inbox-q" autocomplete="off"></label>
      <div class="chips" role="group" aria-label="Filtrar por estado">${chips.map(([id, l]) => `<button class="chip" data-action="inbox-state" data-state="${id}" aria-pressed="${ib.state === id}">${l} <span class="n">${k[id]}</span></button>`).join('')}</div>
      <label class="sr-only" for="inbox-stage">Filtrar por Etapa</label>
      <select class="ui-select" id="inbox-stage" data-bind="inbox-stage" style="min-height:38px;font-size:13px">
        <option value="todas">Todas as Etapas</option>
        ${STAGES.map((s) => `<option value="${s.id}" ${ib.stage === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}
      </select>
    </div>`;
  }

  function stateBanner(c) {
    if (c.ai === 'pendencia') {
      const p = pendingFor(c.id);
      return `<div class="convo-state" data-state="pendencia" role="status">
        <span class="attn-dot" style="margin:0 4px" aria-hidden="true"></span>
        <div class="convo-state-copy"><strong>Pendência aberta · responda pelo WhatsApp</strong><span>${p ? esc(p.expects) + ' · ' + agoLabel(p.at) : 'A IA chamou você'}</span></div>
        ${p ? `<button class="ui-button" data-variant="soft" data-size="sm" style="background:#fff;color:var(--ui-warning-ink)" data-action="open-waiting" data-id="${p.id}">Resolver aqui</button>` : ''}
      </div>`;
    }
    if (c.ai === 'humano') {
      const left = Math.max(0, Math.round((c.humanUntil - Date.now()) / 1000));
      const C = 2 * Math.PI * 15;
      return `<div class="convo-state" data-state="humano" role="status">
        <span class="countdown" aria-hidden="true"><svg viewBox="0 0 34 34"><circle class="track" cx="17" cy="17" r="15"/><circle class="bar" cx="17" cy="17" r="15" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - left / c.humanTotal)}" data-ring="${c.id}"/></svg></span>
        <div class="convo-state-copy"><strong>Você está atendendo · a IA volta em <span class="countdown-time" data-countdown="${c.id}">${fmtClock(left)}</span></strong><span>Você respondeu pelo WhatsApp. A IA retoma sozinha.</span></div>
        <button class="ui-button" data-variant="ghost" data-size="sm" data-action="skip-countdown" data-id="${c.id}" title="Só no protótipo">Ver o fim</button>
      </div>`;
    }
    return `<div class="convo-state" data-state="ia" role="status">
      <span class="live-pulse" aria-hidden="true"></span>
      <div class="convo-state-copy"><strong>IA atendendo</strong><span>A IA está conduzindo a conversa e responde sozinha.</span></div>
    </div>`;
  }
  const fmtClock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  function messagesHTML(c, newFrom = Infinity) {
    const day = c.day === 'hoje' ? 'Hoje' : c.day === 'ontem' ? 'Ontem' : c.day;
    return `<span class="day-sep">${day}</span>` + c.msgs.map((m, i) => {
      const [from, time, text, extra] = m; const isNew = i >= newFrom ? ' is-new' : '';
      if (from === 'evento') return `<span class="chat-event${isNew}" data-tone="${extra || ''}">${icon(extra === 'success' ? 'check' : 'bell')}${esc(text)} · ${time}</span>`;
      const who = from === 'ia' ? '<span class="bubble-who">IA</span>' : from === 'voce' ? '<span class="bubble-who">Você · pelo WhatsApp</span>' : '';
      const body = extra && extra.file ? `<span class="bubble-file">${icon('file')}${esc(extra.file)}</span><span>Comprovante do Pix</span>` : esc(text);
      return `<div class="bubble${isNew}" data-from="${from}">${who}${body}<span class="bubble-meta">${time}${from !== 'cliente' ? ` ${icon('check')}` : ''}</span></div>`;
    }).join('');
  }

  function detailsHTML(c) {
    return `<div class="pane-head"><h2>Cliente</h2>
        <button class="icon-button" data-action="close-details" aria-label="Fechar detalhes">${icon('x')}</button></div>
      <div class="pane-scroll"><div class="details">
        <div class="details-id">${av(c, 'lg')}<div><h3>${esc(c.name)}</h3><span>${esc(c.org)}</span></div></div>
        <div class="kv"><span class="eyebrow">Etapa</span><span>${stageBadge(c.stage)}</span></div>
        <div class="kv"><span class="eyebrow">Temperatura</span>${tempHTML(c.temp)}</div>
        <div class="kv"><span class="eyebrow">Atendimento</span>${aiChip(c)}</div>
        <div class="kv"><span class="eyebrow">Interesse</span><span class="kv-value">${esc(c.interest)}</span></div>
        ${c.value ? `<div class="kv"><span class="eyebrow">Valor</span><span class="kv-value tnum" style="font-weight:700">${brl(c.value)}</span></div>` : ''}
        <div class="kv"><span class="eyebrow">Resumo da IA</span><p>${esc(c.summary)}</p></div>
        <div class="kv"><span class="eyebrow">Próxima ação</span><p>${esc(c.next)}</p></div>
        <a class="ui-button" data-variant="soft" href="#/crm/${c.id}">${icon('kanban')} Abrir card no CRM</a>
      </div></div>`;
  }

  function pageConversas() {
    const d = S.data, ib = S.inbox;
    const list = filteredConvos();
    if (!client(ib.selected) && d.clients.length) ib.selected = (list[0] || d.clients[0]).id;
    const c = client(ib.selected);
    const chat = c ? `<div class="chat">
        <div class="chat-head">
          <button class="icon-button mobile-back" data-action="inbox-pane" data-pane="list" aria-label="Voltar para a lista">${icon('arrowL')}</button>
          ${av(c)}
          <div class="chat-head-id"><strong>${esc(c.name)}</strong><span>${esc(c.org)} · WhatsApp</span></div>
          <button class="icon-button" data-action="toggle-details" aria-label="Detalhes do cliente" title="Detalhes ( ] )" aria-pressed="${ib.detailsOpen}">${icon('panelR')}</button>
        </div>
        <div id="state-slot">${stateBanner(c)}</div>
        <div class="chat-scroll" id="chat-scroll" aria-label="Histórico da conversa">${messagesHTML(c)}</div>
        <div class="chat-foot">${icon('whatsapp')}<span>Para responder, use o WhatsApp do celular. Quando você responde, a IA espera 15 min antes de voltar.</span></div>
      </div>` : `<div class="ui-state-card" data-flat style="margin:auto">${illus('chat')}<h3 class="ui-state-title" style="font-size:16px">Nenhuma conversa aberta</h3><p class="ui-state-description">Escolha uma conversa na lista.</p></div>`;

    return `
      <div class="ui-page-head">
        <div class="ui-page-copy"><h1 class="ui-page-title">Atendimento</h1><p class="ui-page-description">${d.clients.length} conversas · ${d.pendings.length} ${d.pendings.length === 1 ? 'pendência aberta' : 'pendências abertas'}</p></div>
        <div class="ui-page-actions">
          ${atendTabs('conversas')}
          <span class="desktop-only" style="display:inline-flex;gap:4px">
            <button class="icon-button" data-action="toggle-list" aria-pressed="${ib.listOpen}" aria-label="Mostrar a lista" title="Lista ( [ )">${icon('panelL')}</button>
          </span>
        </div>
      </div>
      <div class="inbox" id="inbox" data-list="${ib.listOpen ? 'open' : 'closed'}" data-details="${ib.detailsOpen ? 'open' : 'closed'}" data-pane="${ib.pane}" data-details-overlay="${ib.overlay ? 'open' : 'closed'}">
        <section class="inbox-pane inbox-list" aria-label="Lista de conversas">
          ${listToolsHTML()}
          <div class="pane-scroll" id="convo-list" data-scroll-key="convo-list">${convoListHTML()}</div>
        </section>
        <section class="inbox-pane inbox-chat" aria-label="Conversa">${chat}</section>
        <aside class="inbox-pane inbox-details" aria-label="Detalhes do cliente" id="details-pane">${c ? detailsHTML(c) : ''}</aside>
      </div>`;
  }

  /* =================================================================
   * Página: Pendências + pop-up "Clientes esperando você"
   * ================================================================= */
  function pendingCardHTML(p, ctx) {
    const c = client(p.client), T = PEND_TYPE[p.type], late = minsAgo(p.at) >= 30;
    const uid = `${ctx}-${p.id}`;
    let body = '';
    if (p.type === 'orcamento') {
      body = `<div class="ui-pending-quote"><b>${esc(first(c.name))} disse</b>${esc(p.quote)}</div>
        <form class="ui-pending-action" data-action-form="resolve" data-id="${p.id}" data-do="orcamento" novalidate>
          <div class="ui-pending-row">
            <div class="ui-field"><label class="ui-field-label" for="v-${uid}">Valor</label>
              <div class="input-affix"><span class="affix">R$</span><input class="ui-input tnum" id="v-${uid}" name="valor" inputmode="decimal" placeholder="0,00" autocomplete="off"></div>
              <span class="ui-field-error" hidden>Informe o valor.</span></div>
            <div class="ui-field" style="flex-basis:220px"><label class="ui-field-label" for="o-${uid}">Observação <span class="ui-field-optional">(opcional)</span></label>
              <input class="ui-input" id="o-${uid}" name="obs" placeholder="Ex.: inclui visita técnica" autocomplete="off"></div>
          </div>
          <div class="ui-pending-foot"><span class="ui-field-hint">A IA envia o valor ao cliente no WhatsApp.</span>
            <button class="ui-button" data-variant="primary" type="submit">${icon('send')} Enviar orçamento</button></div>
        </form>`;
    } else if (p.type === 'condicao') {
      body = `<div class="policy-compare">
          <div><span>Pedido do cliente</span><strong>${esc(p.asked)}</strong><span>${esc(p.detail)}</span></div>
          <div><span>Sua política</span><strong>${esc(p.limit)}</strong><span>sem juros no cartão</span></div>
        </div>
        <div class="ui-pending-foot"><span class="ui-field-hint">Se recusar, a IA oferece ${esc(p.limit)} ou o desconto no Pix.</span>
          <span style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="ui-button" data-variant="danger-ghost" data-action="resolve" data-id="${p.id}" data-do="recusar">Recusar</button>
            <button class="ui-button" data-variant="primary" data-action="resolve" data-id="${p.id}" data-do="aceitar">${icon('check')} Aceitar ${esc(p.asked)}</button>
          </span></div>`;
    } else if (p.type === 'comprovante') {
      body = `<div class="ui-pending-quote" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><span class="bubble-file" style="margin:0;background:#fff">${icon('file')}${esc(p.file)}</span><span>Valor combinado: <strong class="tnum" style="color:var(--ui-text)">${brl(p.amount)}</strong></span></div>
        <div class="ui-pending-foot"><span class="ui-field-hint">Confira se o Pix caiu na sua conta.</span>
          <span style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="ui-button" data-variant="danger-ghost" data-action="resolve" data-id="${p.id}" data-do="nao-identificado">Pagamento não identificado</button>
            <button class="ui-button" data-variant="success" data-action="confirm-payment" data-client="${c.id}">${icon('check')} Confirmar pagamento</button>
          </span></div>`;
    } else {
      body = `<div class="ui-pending-quote"><b>${esc(first(c.name))} perguntou</b>${esc(p.quote)}</div>
        <form class="ui-pending-action" data-action-form="resolve" data-id="${p.id}" data-do="pergunta" novalidate>
          <div class="ui-field"><label class="ui-field-label" for="r-${uid}">Sua resposta</label>
            <textarea class="ui-textarea" id="r-${uid}" name="resposta" rows="2" style="min-height:70px" placeholder="Ex.: Sim, o certificado sai no fim do treinamento."></textarea>
            <span class="ui-field-error" hidden>Escreva a resposta.</span></div>
          <label class="check-line"><input type="checkbox" name="ensinar" checked> Ensinar a IA a responder isso das próximas vezes</label>
          <div class="ui-pending-foot"><span class="ui-field-hint">A IA repassa a resposta no WhatsApp.</span>
            <button class="ui-button" data-variant="primary" type="submit">${icon('send')} Enviar resposta</button></div>
        </form>`;
    }
    return `<article class="ui-pending" data-pending="${p.id}" aria-label="${esc(c.name)}: ${esc(p.expects)}">
      <div class="ui-pending-head">
        ${av(c)}
        <div class="ui-pending-id"><strong>${esc(c.name)}</strong><span>${esc(c.org)} · ${stageOf(c.stage).label}</span></div>
        <div class="ui-pending-since" ${late ? 'data-late' : ''}><span class="ui-badge" data-tone="${T.tone}">${T.badge}</span><b>${agoLabel(p.at)}</b></div>
      </div>
      <p class="ui-pending-expects">${esc(p.expects)}</p>
      ${body}
      <a class="link-button" style="justify-self:start;font-size:12.5px" href="#/conversas/${c.id}" data-action="go-convo">Ver conversa ${icon('arrowR')}</a>
    </article>`;
  }

  function pagePendencias() {
    const pend = sortedPend(), st = S.enter ? 'stagger' : '';
    return `<div class="ui-page-head">
        <div class="ui-page-copy"><h1 class="ui-page-title">Atendimento</h1><p class="ui-page-description">${pend.length ? `Você tem ${pend.length} ${pend.length === 1 ? 'cliente esperando' : 'clientes esperando'}. Do mais antigo para o mais novo.` : 'Ninguém esperando por você.'}</p></div>
        <div class="ui-page-actions">${atendTabs('pendencias')}</div>
      </div>
      ${pend.length ? `<div class="pending-list ${st}" data-wide>${pend.map((p, i) => pendingCardHTML(p, 'page').replace('<article ', `<article style="--i:${i}" `)).join('')}</div>`
        : `<div class="ui-state-card" data-tone="success">${illus('done')}<h2 class="ui-state-title">Nenhuma pendência</h2><p class="ui-state-description">A IA está dando conta. Quando ela precisar de uma decisão sua, o pedido aparece aqui e no pop-up.</p><div class="ui-state-actions"><a class="ui-button" data-variant="soft" href="#/conversas">Ver conversas</a></div></div>`}`;
  }

  function openWaiting(focusId) {
    if (S.popup) { focusPending(focusId); return; }
    const pend = sortedPend();
    if (!pend.length) { toast('Ninguém esperando por você agora.'); return; }
    S.popup = { total: pend.length, resolved: 0 };
    const L = openModal({
      size: 'lg', icon: 'inbox', tone: 'warning', title: 'Clientes esperando você', sub: 'Do mais antigo para o mais novo. Resolva aqui mesmo, sem abrir o WhatsApp.',
      body: pend.map((p) => pendingCardHTML(p, 'pop')).join(''), bodyId: 'waiting-body', foot: waitingFootHTML(), footId: 'waiting-foot',
      onClose: () => { S.popup = null; },
    });
    L.box.classList.add('waiting');
    S.popup.layer = L;
    if (focusId) requestAnimationFrame(() => focusPending(focusId));
  }
  function waitingFootHTML() {
    const P = S.popup; const done = P.resolved, tot = P.total;
    return `<div class="waiting-progress"><span>${done} de ${tot} ${tot === 1 ? 'resolvido' : 'resolvidos'}</span><div class="progress"><i style="width:${(done / tot) * 100}%"></i></div></div>
      <button class="ui-button" data-variant="ghost" data-action="close-layer">Resolver depois</button>`;
  }
  function focusPending(id) {
    if (!id) return;
    const el = $(`#waiting-body [data-pending="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    const f = el.querySelector('input:not([type=checkbox]), textarea, .ui-button');
    f && setTimeout(() => f.focus({ preventScroll: true }), 120);
  }
  function waitingAllDone() {
    const body = $('#waiting-body'); if (!body) return;
    body.innerHTML = `<div class="waiting-done"><span class="success-mark">${doneCheck()}</span><h3>Tudo em dia</h3><p>Ninguém esperando por você. A IA segue atendendo.</p></div>`;
    $('#waiting-foot').innerHTML = `<span></span><button class="ui-button" data-variant="primary" data-action="close-layer" autofocus>Fechar</button>`;
    $('#waiting-foot .ui-button').focus();
    const r = body.getBoundingClientRect();
    confetti({ x: r.left + r.width / 2, y: r.top + 60 });
  }

  /* resolver uma pendência: botão ocupado → ✓ desenhado → recolhe */
  async function resolve(pid, action, payload = {}, btn) {
    const p = S.data.pendings.find((x) => x.id === pid);
    if (!p) return;
    if (btn) btn.setAttribute('aria-busy', 'true');
    $$(`[data-pending="${pid}"] .ui-button`).forEach((b) => { if (b !== btn) b.disabled = true; });
    await wait(reduced() ? 300 : 650);
    const labels = { orcamento: 'Orçamento enviado', aceitar: 'Condição aceita', recusar: 'Resposta enviada', confirm: 'Pagamento confirmado', 'nao-identificado': 'Cliente avisado', pergunta: 'Resposta enviada' };
    const cards = $$(`[data-pending="${pid}"]`);
    cards.forEach((card) => card.insertAdjacentHTML('beforeend', `<div class="done-veil" role="status">${doneCheck()}<span>${labels[action] || 'Feito'}</span></div>`));
    await anim(640);
    await Promise.all(cards.map(collapse));
    cards.forEach((card) => card.remove());
    S.data.pendings = S.data.pendings.filter((x) => x.id !== pid);
    applyResolution(p, action, payload);
    renderShell(); bumpBadges();
    if (S.popup) {
      S.popup.resolved += 1;
      const foot = $('#waiting-foot');
      if (!S.data.pendings.length) waitingAllDone(); else if (foot) foot.innerHTML = waitingFootHTML();
    }
    renderMain();
  }
  function collapse(el) {
    return new Promise((res) => {
      if (reduced()) { res(); return; }
      const h = el.offsetHeight;
      el.style.height = h + 'px'; el.classList.add('is-collapsing'); void el.offsetHeight;
      el.style.height = '0px'; el.style.paddingTop = '0px'; el.style.paddingBottom = '0px'; el.style.opacity = '0'; el.style.marginBottom = '-12px';
      setTimeout(res, 230);
    });
  }

  function nowTime() {
    const d = new Date(2026, 11, 10, 14, 20 + Math.floor((Date.now() - T0) / 60000));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function pushMsg(c, from, text, extra) { c.msgs.push([from, nowTime(), text, extra]); c.time = nowTime(); c.day = 'hoje'; }

  function applyResolution(p, action, payload) {
    const c = client(p.client), d = S.data;
    if (p.type === 'orcamento') {
      c.value = payload.valor; c.ai = 'ia';
      pushMsg(c, 'ia', `${first(c.name)}, o PGR para os 2 canteiros fica em ${brl(payload.valor)}${payload.obs ? `. ${payload.obs.replace(/\.$/, '')}` : ''}. Posso reservar a visita técnica para a primeira semana de janeiro?`);
      c.summary = `Recebeu o orçamento do PGR: ${brl(payload.valor)}.`; c.next = 'Esperar a resposta do cliente.';
      toast(`Orçamento enviado ao ${first(c.name)} pela IA.`, { tone: 'success' });
      if (!S.manualMoves) setTimeout(() => moveStage(c.id, 'orcamento-enviado'), 1500);
    } else if (p.type === 'condicao') {
      c.ai = 'ia';
      if (action === 'aceitar') {
        pushMsg(c, 'ia', `Boa notícia, ${first(c.name)}! Conseguimos fazer em ${p.asked} sem juros. Te mando o link de pagamento?`);
        c.next = 'Esperar o pagamento.'; toast(`A IA avisou ${first(c.name)} que você aceitou ${p.asked}.`, { tone: 'success' });
        if (!S.manualMoves) setTimeout(() => moveStage(c.id, 'aguard-pagamento'), 1500);
      } else {
        pushMsg(c, 'ia', `${first(c.name)}, em ${p.asked} não consigo, mas faço em ${p.limit} sem juros ou com 5% de desconto no Pix. Fica bom para você?`);
        c.next = 'Esperar a resposta da cliente.'; toast(`A IA ofereceu ${p.limit} para ${first(c.name)}.`);
      }
    } else if (p.type === 'comprovante') {
      if (action === 'confirm') applyWin(c, p.amount);
      else {
        c.ai = 'ia';
        pushMsg(c, 'ia', `${first(c.name)}, ainda não localizamos o pagamento. Pode conferir o comprovante e me mandar de novo?`);
        toast(`A IA pediu um novo comprovante ao ${first(c.name)}.`);
        moveStage(c.id, 'aguard-pagamento');
      }
    } else if (p.type === 'pergunta') {
      c.ai = 'ia';
      pushMsg(c, 'ia', payload.resposta);
      if (payload.ensinar) d.assistant.knowledge.push({ q: p.quote, a: payload.resposta });
      toast(payload.ensinar ? 'Resposta enviada. A IA aprendeu isso para as próximas vezes.' : 'Resposta enviada pela IA.', { tone: 'success' });
    }
  }

  function applyWin(c, amount) {
    c.ai = 'ia'; c.value = amount || c.value;
    c.msgs.push(['evento', nowTime(), 'Você confirmou o pagamento · Comprou', 'success']);
    pushMsg(c, 'ia', `Pagamento confirmado, ${first(c.name)}! Está tudo certo. Te mando os próximos passos por aqui.`);
    c.summary = `Comprou por ${brl(c.value)}. Pagamento confirmado por você.`; c.next = 'A IA manda os próximos passos ao cliente.';
    S.data.session.vendas += 1; S.data.session.valor += c.value;
    moveStage(c.id, 'comprou', { won: true });
    toast(`Venda confirmada · ${brl(c.value)}`, { tone: 'success' });
    celebrate();
  }

  /* confirmação de pagamento: o único caminho para Comprou */
  function confirmPayment(cid) {
    const c = client(cid); if (!c) return;
    const p = pendingFor(cid, 'comprovante');
    const amount = p ? p.amount : c.value;
    openModal({
      size: 'sm', icon: 'money', tone: 'success', title: `Confirmar o pagamento de ${first(c.name)}?`, sub: 'Só você confirma uma venda.', label: 'Confirmar pagamento',
      body: `<div class="dialog-amount"><span>Valor do comprovante</span><strong>${brl(amount)}</strong></div>
        <p class="lead">Confira se o valor caiu na sua conta. Depois de confirmar, o card vai para Comprou e a venda entra nas métricas.</p>
        <div class="dialog-flow">${stageBadge(c.stage)} ${icon('arrowR')} ${stageBadge('comprou')}</div>`,
      foot: `<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button><button class="ui-button" data-variant="success" data-action="do-confirm-payment" data-client="${cid}" autofocus>${icon('check')} Sim, confirmar pagamento</button>`,
    });
  }
  async function doConfirmPayment(cid, btn) {
    btn.setAttribute('aria-busy', 'true');
    await wait(reduced() ? 200 : 550);
    closeLayer();
    const p = pendingFor(cid, 'comprovante');
    if (p && $(`[data-pending="${p.id}"]`)) {
      await resolve(p.id, 'confirm', {});
    } else if (p) {
      S.data.pendings = S.data.pendings.filter((x) => x.id !== p.id);
      applyWin(client(cid), p.amount); renderShell(); bumpBadges(); renderMain();
    } else {
      applyWin(client(cid)); renderShell(); renderMain();
    }
  }

  /* =================================================================
   * Página: CRM
   * ================================================================= */
  function crmCardHTML(c) {
    const p = pendingFor(c.id);
    const pendStrip = p ? `<div class="crm-card-pending"><span class="attn-dot" aria-hidden="true"></span>${PEND_TYPE[p.type].label}<span>${agoLabel(p.at)}</span></div>` : '';
    let actions = '';
    if (p && p.type === 'orcamento') actions = `<button class="ui-button" data-variant="primary" data-size="sm" data-action="quote-sheet" data-client="${c.id}">${icon('send')} Enviar orçamento</button>`;
    else if (c.stage === 'comprovante') actions = `<button class="ui-button" data-variant="success" data-size="sm" data-action="confirm-payment" data-client="${c.id}" style="flex-basis:100%">${icon('check')} Confirmar pagamento</button>${p ? `<button class="ui-button" data-variant="danger-ghost" data-size="sm" data-action="resolve" data-id="${p.id}" data-do="nao-identificado">Pagamento não identificado</button>` : ''}`;
    else if (p) actions = `<button class="ui-button" data-variant="soft" data-size="sm" data-action="open-waiting" data-id="${p.id}">Responder</button>`;
    return `<article class="crm-card" data-flip="card-${c.id}" data-card="${c.id}" ${p ? 'data-pending' : ''} tabindex="0" aria-label="${esc(c.name)}, ${stageOf(c.stage).label}">
      ${pendStrip}
      <div class="crm-card-top">${av(c, 'sm')}<div class="crm-card-id"><strong>${esc(c.name)}</strong><span>${esc(c.org)}</span></div>
        <button class="icon-button" style="width:30px;height:30px;margin:-4px -6px 0 0" data-action="card-menu" data-client="${c.id}" aria-label="Mais ações para ${esc(c.name)}">${icon('more')}</button></div>
      <p class="crm-card-interest">${esc(c.interest)}</p>
      ${c.value ? `<p class="crm-card-value">${brl(c.value)}</p>` : ''}
      ${actions ? `<div class="crm-card-actions">${actions}</div>` : ''}
      <div class="crm-card-foot">${aiChip(c)}<span style="display:inline-flex;gap:8px;align-items:center">${tempHTML(c.temp)}<span class="tnum">${dayLabel(c)}</span></span></div>
    </article>`;
  }

  function boardHTML() {
    const q = S.crm.q.trim().toLowerCase();
    const cs = S.data.clients.filter((c) => !q || (c.name + ' ' + c.org).toLowerCase().includes(q));
    return STAGES.map((s) => {
      const items = cs.filter((c) => c.stage === s.id);
      const sum = items.reduce((a, c) => a + (c.value || 0), 0);
      return `<section class="crm-col" data-stage="${s.id}" data-col="${s.id}" ${S.crm.mobileStage === s.id ? 'data-active' : ''} aria-label="${s.label}, ${items.length}">
        <div class="crm-col-head"><h3>${s.label}</h3><span class="crm-col-count">${items.length}</span></div>
        <div class="crm-col-sum">${sum ? `${brl(sum)}` : ''}</div>
        <div class="crm-col-body" data-scroll-key="col-${s.id}">
          ${items.length ? items.map(crmCardHTML).join('') : `<p class="crm-col-empty">${q ? 'Ninguém com esse nome aqui.' : 'Nenhum contato nesta Etapa. A IA move o contato quando ele avança.'}</p>`}
        </div>
      </section>`;
    }).join('');
  }
  function stageTabsHTML() {
    return STAGES.map((s) => `<button class="stage-tab" role="tab" data-stage="${s.id}" data-drop-stage="${s.id}" aria-selected="${S.crm.mobileStage === s.id}" data-action="crm-stage" data-id="${s.id}">${s.label} <span class="n">${S.data.clients.filter((c) => c.stage === s.id).length}</span></button>`).join('');
  }

  function pageCRM() {
    const empty = !S.data.clients.length;
    return `<div class="ui-page-head">
        <div class="ui-page-copy"><h1 class="ui-page-title">CRM</h1><p class="ui-page-description">O funil inteiro, uma coluna por Etapa. A IA move o contato; você resolve as pendências pelo card.</p></div>
        <div class="ui-page-actions"><label class="search" style="width:min(300px,100%)"><span class="sr-only">Buscar no CRM</span>${icon('search')}<input class="ui-input" type="search" placeholder="Nome ou empresa" value="${esc(S.crm.q)}" data-bind="crm-q" style="background:#fff;box-shadow:var(--ui-shadow-sm),inset 0 0 0 1px var(--ui-line)"></label></div>
      </div>
      ${empty ? `<div class="ui-state-card" style="margin-top:0">${illus('funnel')}<h2 class="ui-state-title">Seu funil começa na primeira conversa</h2><p class="ui-state-description">A IA cria o card quando um cliente escreve e move a Etapa sozinha. Veja como ela responde:</p><div class="ui-state-actions"><a class="ui-button" data-variant="soft" href="#/assistente/testar">Testar</a></div></div>` : ''}
      <div class="crm-stage-tabs" role="tablist" aria-label="Etapas" id="crm-tabs">${stageTabsHTML()}</div>
      <div class="crm-board" id="crm-board" data-scroll-key="board">${boardHTML()}</div>
      <p class="ui-field-hint" style="margin-top:6px">${icon('lock', '').replace('ui-icon ', 'ui-icon ')} Só <strong>Confirmar pagamento</strong> leva um card para Comprou. Arraste os cards para mudar de Etapa.</p>`;
  }

  function isMobileCRM() { const t = $('#crm-tabs'); return t && getComputedStyle(t).display !== 'none'; }

  /* card mudando de Etapa: um fantasma viaja da posição antiga até a nova */
  async function moveStage(cid, to, opts = {}) {
    const c = client(cid); if (!c || c.stage === to) return;
    const from = c.stage;
    if (S.route.page !== 'crm' || S.view !== 'ok') {
      c.stage = to;
      if (S.route.page !== 'crm' && !opts.quiet && !opts.won) toast(`A IA moveu ${first(c.name)} para ${stageOf(to).label}.`, { action: 'Ver no CRM', onAction: () => go(`#/crm/${cid}`) });
      if (['conversas', 'hoje', 'pendencias'].includes(S.route.page)) renderMain();
      return;
    }
    if (isMobileCRM()) {
      const card = $(`[data-card="${cid}"]`);
      if (card && !reduced()) { await card.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateX(48px)', opacity: 0 }], { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' }).finished; }
      c.stage = to; S.crm.mobileStage = to; renderMain();
      const n = $(`[data-card="${cid}"]`); markMoved(n, opts);
      return;
    }
    await wait(30); /* deixa quem chamou terminar de redesenhar antes de medir */
    const board = $('#crm-board'), col = $(`[data-col="${to}"]`);
    if (board && col) {
      const br = board.getBoundingClientRect(), cr = col.getBoundingClientRect();
      if (cr.left < br.left || cr.right > br.right) {
        board.scrollTo({ left: board.scrollLeft + (cr.left - br.left) - Math.max(0, (br.width - cr.width) / 2) + 140, behavior: reduced() ? 'auto' : 'smooth' });
        await wait(reduced() ? 0 : 380);
      }
    }
    flip(() => { c.stage = to; renderMain(); });
    const n = $(`[data-card="${cid}"]`);
    if (n) { n.scrollIntoView({ block: 'nearest', inline: 'nearest' }); setTimeout(() => markMoved(n, opts), reduced() ? 0 : 560); }
    void from;
  }
  function markMoved(n, opts) {
    if (!n) return;
    n.classList.add(opts.won ? 'is-won' : opts.manual ? 'is-dropped' : 'is-moved');
    setTimeout(() => n.classList.remove('is-moved', 'is-won', 'is-dropped'), 2700);
  }

  function flip(mutate) {
    const before = new Map();
    $$('[data-flip]').forEach((el) => before.set(el.dataset.flip, el.getBoundingClientRect()));
    mutate();
    if (reduced()) return;
    $$('[data-flip]').forEach((el) => {
      const b = before.get(el.dataset.flip); if (!b) return;
      const a = el.getBoundingClientRect();
      const dx = b.left - a.left, dy = b.top - a.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      if (Math.abs(dx) > 40) {
        const ghost = el.cloneNode(true);
        ghost.classList.add('flip-ghost'); ghost.removeAttribute('data-flip'); ghost.removeAttribute('data-card');
        Object.assign(ghost.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px' });
        document.body.appendChild(ghost);
        el.style.opacity = '0';
        const tx = a.left - b.left, ty = a.top - b.top;
        ghost.animate([
          { transform: 'translate(0,0) scale(1)', boxShadow: '0 1px 2px rgba(23,33,43,.04)' },
          { transform: `translate(${tx * 0.5}px, ${ty * 0.5 - 22}px) scale(1.04) rotate(-1.5deg)`, boxShadow: '0 22px 44px rgba(61,44,110,.22)', offset: 0.5 },
          { transform: `translate(${tx}px, ${ty}px) scale(1)`, boxShadow: '0 1px 2px rgba(23,33,43,.04)' },
        ], { duration: 560, easing: 'cubic-bezier(.22,1,.36,1)' }).finished.then(() => { ghost.remove(); el.style.opacity = ''; });
      } else {
        el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
    });
  }

  /* arrastar (mouse e toque). Toque: segure 250 ms para começar. */
  const drag = { el: null, ghost: null, cid: null, sx: 0, sy: 0, active: false, timer: null, pointer: null, over: null };
  function onCardPointerDown(e) {
    const card = e.target.closest('.crm-card');
    if (!card || e.target.closest('button, a, input') || e.button > 0) return;
    drag.el = card; drag.cid = card.dataset.card; drag.sx = e.clientX; drag.sy = e.clientY; drag.active = false; drag.pointer = e.pointerType;
    if (e.pointerType === 'touch') drag.timer = setTimeout(() => startDrag(e.clientX, e.clientY), 250);
  }
  function onPointerMove(e) {
    if (!drag.el) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.active) {
      if (drag.pointer === 'touch') { if (Math.hypot(dx, dy) > 10) { clearTimeout(drag.timer); drag.el = null; } return; }
      if (Math.hypot(dx, dy) > 6) startDrag(e.clientX, e.clientY); else return;
    }
    e.preventDefault();
    drag.ghost.style.left = (e.clientX - drag.ox) + 'px'; drag.ghost.style.top = (e.clientY - drag.oy) + 'px';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const target = under && (under.closest('[data-col]') || under.closest('[data-drop-stage]'));
    $$('[data-drop]').forEach((x) => x.removeAttribute('data-drop'));
    drag.over = null;
    if (target) {
      const st = target.dataset.col || target.dataset.dropStage;
      if (st !== client(drag.cid).stage) { target.setAttribute('data-drop', st === 'comprou' ? 'blocked' : 'ok'); drag.over = st; }
    }
    const board = $('#crm-board');
    if (board && !isMobileCRM()) { const r = board.getBoundingClientRect(); if (e.clientX > r.right - 60) board.scrollLeft += 12; else if (e.clientX < r.left + 60) board.scrollLeft -= 12; }
  }
  function startDrag(x, y) {
    if (!drag.el) return;
    drag.active = true;
    const r = drag.el.getBoundingClientRect();
    drag.ox = x - r.left; drag.oy = y - r.top;
    const g = drag.el.cloneNode(true); g.classList.add('drag-ghost'); g.removeAttribute('data-flip'); g.removeAttribute('data-card');
    Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' });
    document.body.appendChild(g); drag.ghost = g;
    drag.el.classList.add('is-dragging-source');
    if (navigator.vibrate && drag.pointer === 'touch') navigator.vibrate(8);
  }
  function onPointerUp(e) {
    clearTimeout(drag.timer);
    if (!drag.el) return;
    const wasActive = drag.active, cid = drag.cid, el = drag.el, to = drag.over;
    $$('[data-drop]').forEach((x) => x.removeAttribute('data-drop'));
    if (drag.ghost) drag.ghost.remove();
    el.classList.remove('is-dragging-source');
    drag.el = null; drag.ghost = null; drag.active = false; drag.over = null;
    if (!wasActive) {
      if (e.type === 'pointerup' && !e.target.closest('button, a')) go(`#/conversas/${cid}`);
      return;
    }
    if (!to) return;
    if (to === 'comprou') {
      const card = $(`[data-card="${cid}"]`);
      if (card) { card.classList.add('shake'); setTimeout(() => card.classList.remove('shake'), 400); }
      toast('Só Confirmar pagamento leva para Comprou.', { tone: 'brand' });
      return;
    }
    manualMove(cid, to);
  }
  function manualMove(cid, to) {
    const c = client(cid);
    if (to === 'comprou') { toast('Só Confirmar pagamento leva para Comprou.', { tone: 'brand' }); return; }
    if (isMobileCRM()) { c.stage = to; renderMain(); }
    else flip(() => { c.stage = to; renderMain(); });
    toast(`${first(c.name)} agora está em ${stageOf(to).label}. A IA continua de onde parou.`);
  }

  function quoteModal(cid) {
    const c = client(cid), p = pendingFor(cid, 'orcamento');
    if (!p) return;
    return openModal({
      icon: 'tag', tone: 'warning', title: 'Enviar orçamento', sub: `${c.name} · ${c.org}`,
      body: `<div class="modal-section"><h3>O que o cliente pediu</h3><div class="ui-pending-quote">${esc(p.quote)}</div></div>
        <form class="modal-section" id="quote-form" novalidate>
          <h3>Orçamento</h3>
          <div class="ui-field"><label class="ui-field-label" for="qs-v">Valor</label><div class="input-affix"><span class="affix">R$</span><input class="ui-input tnum" id="qs-v" name="valor" inputmode="decimal" placeholder="0,00" autofocus></div><span class="ui-field-error" hidden>Informe o valor.</span></div>
          <div class="ui-field"><label class="ui-field-label" for="qs-o">Observação <span class="ui-field-optional">(opcional)</span></label><textarea class="ui-textarea" id="qs-o" name="obs" placeholder="Ex.: inclui visita técnica nos 2 canteiros. Prazo de 15 dias úteis."></textarea></div>
          <p class="ui-field-hint">A IA envia o valor ao cliente no WhatsApp e move o card para Orçamento enviado.</p>
        </form>`,
      foot: `<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button><button class="ui-button" data-variant="primary" data-action="submit-quote" data-id="${p.id}">${icon('send')} Enviar orçamento</button>`,
    });
  }

  /* =================================================================
   * Página: Meu Assistente
   * ================================================================= */
  function asstDiff() {
    const a = S.data.assistant, b = S.data.published, out = [];
    const f = (k, l, fmt = (x) => x || '—') => { if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push([l, fmt(b[k]), fmt(a[k])]); };
    f('name', 'Nome da empresa'); f('about', 'O que vocês fazem', (x) => (x ? (x.length > 40 ? x.slice(0, 40) + '…' : x) : '—'));
    f('region', 'Região atendida'); f('bot', 'Nome do assistente');
    f('services', 'Produtos e serviços', (x) => `${x.length} ${x.length === 1 ? 'serviço' : 'serviços'}`);
    f('pix', 'Desconto no Pix', (x) => `${x}%`); f('parcelas', 'Parcelamento', (x) => `até ${x}x`); f('sinal', 'Sinal', (x) => `${x}%`);
    f('extras', 'Condições extras', (x) => (x ? 'preenchido' : '—')); f('call', 'Quando chamar você', (x) => `${Object.values(x).filter(Boolean).length} casos`);
    f('callOther', 'Outros casos', (x) => (x ? 'preenchido' : '—')); f('tone', 'Jeito de falar', (x) => ({ proximo: 'Próximo', direto: 'Direto', formal: 'Formal' }[x]));
    if (a.knowledge.length !== b.knowledge.length) out.push(['Respostas aprendidas', String(b.knowledge.length), String(a.knowledge.length)]);
    return out;
  }

  function exampleHTML(text, target) {
    return `<div class="ui-example"><div class="ui-example-head"><span class="ui-example-label">Exemplo de outra empresa</span><button class="ui-button" data-variant="soft" data-size="sm" type="button" data-action="use-example" data-target="${target}">Usar como base</button></div><p class="ui-example-text">${esc(text)}</p></div>`;
  }

  /* ---------------------------------------------------------------
   * Entrevista: a assistente aprende conversando.
   * 7 perguntas obrigatórias, cada resposta vira um cartão "Entendi
   * assim" que o dono pode corrigir. Depois, a mesma conversa aceita
   * pedidos de mudança ("agora o Pix tem 8%") com Desfazer.
   * --------------------------------------------------------------- */
  const TOPICS = [
    { id: 'empresa', label: 'Empresa e atividade', q: 'Pra começar: qual é o nome da empresa e o que vocês fazem?', help: 'Do jeito que você explicaria para um cliente novo.' },
    { id: 'servicos', label: 'Produtos, serviços e público', q: 'O que vocês vendem e pra quem? Pode listar os serviços.', help: 'Ex.: Treinamento NR-35 e PGR, para construtoras da Baixada Santista.' },
    { id: 'objetivo', label: 'Objetivo do atendimento', q: 'Quando um cliente chama no WhatsApp, qual é o objetivo principal?', chips: ['Fechar a venda', 'Agendar uma visita', 'Tirar dúvidas e passar pra mim'], single: true },
    { id: 'precos', label: 'Preços fixos ou sob orçamento', q: 'Quanto custa cada serviço? Se depende do caso, diga "sob consulta".', example: 'NR-10: R$ 220 por pessoa, turma mínima de 6. Laudo técnico: sob consulta, depende da visita.' },
    { id: 'dados', label: 'Dados que pedir ao cliente', q: 'O que a {bot} precisa perguntar ao cliente antes de passar um preço?', chips: ['Nome', 'Empresa', 'Número de pessoas', 'Cidade', 'CNPJ', 'Data desejada'], multi: true },
    { id: 'chamar', label: 'Encaminhamento humano e limites', q: 'Em quais situações ela deve parar e chamar você?', chips: ['Orçamento fora do catálogo', 'Condição fora da política', 'Comprovante de pagamento', 'Pergunta que ela não sabe', 'Cliente pede uma pessoa'], multi: true, example: 'Me chame quando pedirem treinamento fora da Baixada Santista ou turma no domingo.' },
    { id: 'politica', label: 'Desconto, parcelamento e sinal', q: 'Tem desconto no Pix? Parcela em quantas vezes? Pede sinal pra reservar?', example: '5% de desconto no Pix, até 3x sem juros no cartão e 30% de sinal para turmas fechadas.' },
  ];
  const CALL_LABEL = { orcamento: 'Orçamento fora do catálogo', politica: 'Condição fora da política', comprovante: 'Comprovante de pagamento', pergunta: 'Pergunta que ela não sabe', pessoa: 'Cliente pede uma pessoa' };
  const TONE_LABEL = { proximo: 'Próximo e simpático', direto: 'Direto ao ponto', formal: 'Formal' };
  const AUDIO = {
    empresa: 'Blessing Treinamentos, consultoria de segurança do trabalho aqui em Santos. A gente faz treinamento de NR e PGR.',
    servicos: 'Treinamento NR-35, PGR e Treinamento NR-10, para construtoras e indústrias da Baixada Santista.',
    objetivo: 'Fechar a venda',
    precos: 'O NR-35 é 150 reais por pessoa, o NR-10 é 220 por pessoa e o PGR é sob consulta, depende da visita.',
    dados: 'Nome, empresa, número de pessoas e cidade',
    chamar: 'Orçamento fora do catálogo, condição fora da política, comprovante de pagamento e quando o cliente pedir uma pessoa',
    politica: '5% de desconto no Pix, até 3x sem juros e 30% de sinal pra turma fechada.',
    free: 'Agora o desconto no Pix é de 8%.',
  };
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const dot = (s) => (/[.!?]$/.test(s) ? s : s + '.');
  const botName = () => S.data.assistant.bot || 'IA';
  const joyM = (html, time) => ({ from: 'joy', html, time: time || nowTime() });
  const svcKey = (name) => {
    const nr = String(name).match(/NR-?\s?(\d+)/i);
    return nr ? new RegExp(`NR-?\\s?${nr[1]}\\b`, 'i') : new RegExp(String(name).split(' ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  };
  const findSvc = (name) => S.data.assistant.services.find((s) => s.name.toLowerCase() === String(name).toLowerCase() || svcKey(s.name).test(name));
  const newId = () => 's' + Math.random().toString(36).slice(2, 8);
  const splitList = (t) => String(t).split(/,|;|\n|\s+e\s+/).map((s) => cap(s.trim().replace(/\.$/, ''))).filter((s) => s.length > 1 && s.length < 60);

  function parsePolicy(text) {
    const t = String(text).toLowerCase().replace(/por cento/g, '%'); const out = {};
    const pix = t.match(/(\d{1,2})\s*%[^.;,]{0,25}pix|pix[^.;\d]{0,25}?(\d{1,2})\s*%/);
    if (pix) out.pix = +(pix[1] || pix[2]); else if (/sem desconto|n[ãa]o (tem|damos|dou) desconto/.test(t)) out.pix = 0;
    const par = t.match(/(\d{1,2})\s*(x\b|vezes)/); if (par) out.parcelas = +par[1]; else if (/[àa] vista|n[ãa]o parcel/.test(t)) out.parcelas = 1;
    const sin = t.match(/(\d{1,2})\s*%[^.;,]{0,20}sinal|sinal[^.;\d]{0,20}?(\d{1,2})\s*%/); if (sin) out.sinal = +(sin[1] || sin[2]); else if (/sem sinal|n[ãa]o (pede|pedimos|cobra|cobramos) sinal/.test(t)) out.sinal = 0;
    return out;
  }
  function parsePrices(text) {
    const a = S.data.assistant, cands = a.services.map((s) => s.name);
    (text.match(/NR-?\s?\d+/gi) || []).forEach((m) => { if (!cands.some((c) => svcKey(c).test(m))) cands.push(`Treinamento NR-${m.match(/\d+/)[0]}`); });
    (text.match(/(?:^|[.;\n]\s*)([A-ZÁ-Ú][^:.;\n\d]{2,30}):/g) || []).forEach((m) => { const n = cap(m.replace(/^[.;\n\s]+|:$/g, '').trim()); if (!cands.some((c) => svcKey(c).test(n))) cands.push(n); });
    const pos = cands.map((name) => { const m = svcKey(name).exec(text); return m ? { name, i: m.index, end: m.index + m[0].length } : null; }).filter(Boolean).sort((x, y) => x.i - y.i);
    return pos.map((p, k) => {
      const seg = text.slice(p.end, k + 1 < pos.length ? pos[k + 1].i : undefined);
      const unit = /por turma/i.test(seg) ? 'por turma' : /por empresa|por projeto/i.test(seg) ? 'por empresa' : 'por pessoa';
      if (/consulta|or[çc]amento|depende|vari/i.test(seg)) return { name: p.name, kind: 'consulta', price: 0, unit };
      const n = seg.match(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/);
      return n ? { name: p.name, kind: 'fixo', price: parseBRL(n[1]), unit } : null;
    }).filter(Boolean);
  }
  const applyPrices = (list) => list.forEach((r) => { const s = findSvc(r.name); if (s) Object.assign(s, { kind: r.kind, price: r.price, unit: r.unit, confirm: false }); else S.data.assistant.services.push({ id: newId(), ...r }); });

  const PARSE = {
    empresa(text) {
      const a = S.data.assistant; let name = a.name, about = text.trim();
      const m = about.match(/^\s*(?:somos a |somos o |somos |sou da |a |o )?([^,.:;\-–]{3,50}?)\s*[,:;\-–]\s*(.{6,})$/i);
      if (m && m[1].trim().split(/\s+/).length <= 5) { name = cap(m[1].trim()); about = cap(m[2].trim()); }
      about = dot(about);
      return { lead: 'Ótimo, anotei.', rows: [['Empresa', esc(name)], ['O que fazem', esc(about)]], apply: () => { a.name = name; a.about = about; } };
    },
    servicos(text) {
      const a = S.data.assistant;
      const pm = text.match(/\b(?:para|pra)\s+(.{4,})$/i);
      const publico = pm ? dot(cap(pm[1].trim())) : '';
      const listPart = (pm ? text.slice(0, pm.index) : text).replace(/^(n[óo]s )?(vendemos|fazemos|oferecemos|temos|trabalhamos com|a gente faz)\s+/i, '');
      const names = splitList(listPart);
      if (!names.length) return null;
      return {
        lead: `Anotei ${names.length} ${names.length === 1 ? 'serviço' : 'serviços'}.`,
        rows: [['Serviços', esc(names.join(' · '))], ['Público', esc(publico || 'Não informado')]],
        apply: () => { names.forEach((n) => { if (!findSvc(n)) a.services.push({ id: newId(), name: n, kind: 'consulta', price: 0, unit: 'por pessoa' }); }); if (publico) a.publico = publico; },
      };
    },
    objetivo(text) { const g = dot(cap(text.trim())); return { lead: 'Combinado. Ela vai conduzir a conversa pra isso.', rows: [['Objetivo', esc(g)]], apply: () => { S.data.assistant.goal = g; } }; },
    precos(text) {
      const res = parsePrices(text); if (!res.length) return null;
      const missing = S.data.assistant.services.filter((s) => !res.some((r) => svcKey(s.name).test(r.name) || r.name === s.name));
      return {
        lead: missing.length ? `Preços anotados. Não ouvi o de ${missing.map((s) => s.name).join(' e ')}; deixei como sob consulta.` : 'Preços anotados.',
        rows: res.map((r) => [r.name, r.kind === 'fixo' ? `${brl(r.price)} ${esc(r.unit)}` : 'Sob consulta']),
        apply: () => applyPrices(res),
      };
    },
    dados(text) { const items = splitList(text); if (!items.length) return null; return { lead: 'Certo. Ela pergunta isso antes de passar preço.', rows: [['Ela pergunta', esc(items.join(', '))]], apply: () => { S.data.assistant.ask = items; } }; },
    chamar(text) {
      const a = S.data.assistant, t = text.toLowerCase();
      const map = { orcamento: /or[çc]amento|cat[áa]logo/, politica: /condi[çc][ãa]o|pol[íi]tica|desconto maior/, comprovante: /comprovante|pagamento/, pergunta: /pergunta|n[ãa]o sabe/, pessoa: /pessoa|humano|atendente|falar com/ };
      let other = text; TOPICS[5].chips.forEach((c) => { other = other.replace(c, ''); });
      other = other.replace(/^[\s,;.e]+|[\s,;.]+$/g, '').trim();
      const on = Object.keys(map).filter((k) => map[k].test(t));
      if (!on.length && other.length < 4) return null;
      const keys = on.length ? on : Object.keys(map);
      const rows = [['Chama você quando', esc(keys.map((k) => CALL_LABEL[k]).join(' · '))]];
      if (other.length > 3 && !on.length) rows.push(['Outros casos', esc(dot(cap(other)))]);
      return { lead: 'Entendido. Nesses casos ela avisa o cliente e chama você.', rows, apply: () => { Object.keys(a.call).forEach((k) => { a.call[k] = k === 'comprovante' || keys.includes(k); }); if (other.length > 3 && !on.length) a.callOther = dot(cap(other)); } };
    },
    politica(text) {
      const p = parsePolicy(text), a = S.data.assistant;
      if (p.pix == null && p.parcelas == null && p.sinal == null) return null;
      const v = { pix: p.pix ?? a.pix, parcelas: p.parcelas ?? a.parcelas, sinal: p.sinal ?? a.sinal };
      return { lead: 'Anotado. Até aqui ela fecha sozinha; passou disso, chama você.', rows: [['Desconto no Pix', `${v.pix}%`], ['Parcelamento', v.parcelas === 1 ? 'Só à vista' : `Até ${v.parcelas}x sem juros`], ['Sinal', v.sinal ? `${v.sinal}% para reservar` : 'Sem sinal']], apply: () => Object.assign(a, v) };
    },
  };
  const DEFAULTS = {
    objetivo: () => PARSE.objetivo('Fechar a venda'),
    precos: () => ({ lead: 'Sem problema. Deixei tudo como sob consulta: ela chama você para orçar.', rows: S.data.assistant.services.map((s) => [s.name, 'Sob consulta']), apply: () => S.data.assistant.services.forEach((s) => Object.assign(s, { kind: 'consulta', price: 0 })) }),
    dados: () => PARSE.dados('Nome, Empresa, Número de pessoas'),
    chamar: () => PARSE.chamar(TOPICS[5].chips.join(', ')),
    politica: () => ({ lead: 'Sem problema. Por enquanto: sem desconto, só à vista e sem sinal. Você muda quando quiser.', rows: [['Desconto no Pix', '0%'], ['Parcelamento', 'Só à vista'], ['Sinal', 'Sem sinal']], apply: () => Object.assign(S.data.assistant, { pix: 0, parcelas: 1, sinal: 0 }) }),
  };

  function cardHTML(rows, { topic, title = 'Entendi assim', tone, undo } = {}) {
    const acts = (topic ? `<button class="ui-button" data-variant="ghost" data-size="sm" data-action="iv-fix" data-topic="${topic}">${icon('refresh')} Corrigir</button>` : '')
      + (undo != null ? `<button class="ui-button" data-variant="ghost" data-size="sm" data-action="iv-undo" data-snap="${undo}">Desfazer</button>` : '');
    return `<div class="iv-card" ${tone ? `data-tone="${tone}"` : ''}><div class="iv-card-head">${icon('check')}${esc(title)}</div><dl class="iv-kv">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>${acts ? `<div class="iv-card-actions">${acts}</div>` : ''}</div>`;
  }
  function questionHTML(i, again) {
    const t = TOPICS[i];
    return `<span class="iv-q-tag"><b>${i + 1}</b>Pergunta ${i + 1} de 7 · obrigatória</span>
      <p class="iv-q-text">${again ? 'Sem problema, me conta de novo. ' : ''}${esc(t.q.replace('{bot}', botName()))}</p>
      ${t.help ? `<p class="iv-help">${esc(t.help)}</p>` : ''}
      ${t.chips ? `<p class="iv-help">Toque nas opções abaixo${t.multi ? ' (pode escolher várias)' : ''} ou escreva do seu jeito.</p>` : ''}
      ${t.example ? `<div class="ui-example"><div class="ui-example-head"><span class="ui-example-label">Exemplo de outra empresa</span><button class="ui-button" data-variant="soft" data-size="sm" type="button" data-action="iv-fill" data-v="${esc(t.example)}">Usar como base</button></div><p class="ui-example-text">${esc(t.example)}</p></div>` : ''}`;
  }
  const siteAskHTML = () => `<p>Se tiver site, cola o link aqui que eu leio as páginas públicas (até 5) e adianto as primeiras respostas.</p>
    <form class="iv-inline" data-site-form><label class="sr-only" for="iv-site">Site da empresa</label><input class="ui-input" id="iv-site" type="url" inputmode="url" placeholder="https://suaempresa.com.br" autocomplete="off"><button class="ui-button" data-variant="soft" type="submit">${icon('globe')} Estudar site</button></form>`;

  function ivSeed(kind) {
    const a = S.data.assistant, bot = esc(a.bot || 'IA');
    const greet = (t) => joyM(`<p>Oi, ${esc(first(owner.name))}! Eu sou a <strong>${bot}</strong>, a vendedora da ${esc(a.name)} no WhatsApp.</p><p>Antes de atender seus clientes, preciso aprender como a empresa funciona. São <strong>7 perguntas rápidas</strong>. Pode responder por texto ou áudio. Se não souber algo, é só dizer "não sei".</p>`, t);
    const base = { sel: [], snaps: [], busy: false, typing: false, rec: null, fixing: false };
    if (kind === 'nova') return { ...base, msgs: [{ from: 'day', text: 'Hoje' }, greet(), joyM(siteAskHTML()), joyM(questionHTML(0))], step: 0, done: {} };
    const H = [
      ['Blessing Treinamentos, consultoria de segurança do trabalho. Fazemos treinamentos de NR e o PGR de empresas da Baixada Santista.', [['Empresa', 'Blessing Treinamentos'], ['O que fazem', 'Consultoria de segurança do trabalho. Treinamentos de NR e PGR de empresas da Baixada Santista.']]],
      ['Treinamento NR-35 e PGR, para construtoras, indústrias e prestadores de serviço da Baixada Santista.', [['Serviços', 'Treinamento NR-35 · PGR'], ['Público', 'Construtoras, indústrias e prestadores de serviço da Baixada Santista.']]],
      ['Fechar a venda', [['Objetivo', 'Fechar a venda.']]],
      ['NR-35 é R$ 150 por pessoa. PGR é sob consulta, depende da visita técnica.', [['Treinamento NR-35', 'R$ 150,00 por pessoa'], ['PGR', 'Sob consulta']]],
      ['Nome, Empresa, Número de pessoas, Cidade', [['Ela pergunta', 'Nome, Empresa, Número de pessoas, Cidade']]],
      ['Orçamento fora do catálogo, Condição fora da política, Comprovante de pagamento, Pergunta que ela não sabe, Cliente pede uma pessoa', [['Chama você quando', 'Os 5 casos']]],
      ['5% no Pix, até 3x sem juros e 30% de sinal pra turma fechada.', [['Desconto no Pix', '5%'], ['Parcelamento', 'Até 3x sem juros'], ['Sinal', '30% para reservar']]],
    ];
    let mm = 12;
    const tm = () => { mm += 1; return `09:${String(mm).padStart(2, '0')}`; };
    const msgs = [{ from: 'day', text: 'Segunda, 30/11' }, greet('09:12')];
    H.forEach(([ans, rows], i) => {
      msgs.push(joyM(`<span class="iv-q-tag"><b>${i + 1}</b>Pergunta ${i + 1} de 7</span><p class="iv-q-text">${esc(TOPICS[i].q.replace('{bot}', a.bot))}</p>`, tm()));
      msgs.push({ from: 'voce', text: ans, time: tm() });
      msgs.push(joyM(cardHTML(rows.map(([k, v]) => [k, esc(v)])), tm()));
    });
    msgs.push({ from: 'sys', text: 'Entrevista completa · 7 de 7' });
    msgs.push({ from: 'sys', text: 'Versão 2 publicada no WhatsApp · 02/12' });
    msgs.push({ from: 'day', text: 'Hoje' });
    msgs.push(joyM(`<p>Oi de novo, ${esc(first(owner.name))}! Quer mudar alguma coisa? É só me dizer do seu jeito.</p><p class="iv-help">Por exemplo: <em>"agora o desconto no Pix é de 8%"</em> ou <em>"adiciona o NR-10 por R$ 220 por pessoa"</em>.</p>`, '08:02'));
    return { ...base, msgs, step: -1, done: Object.fromEntries(TOPICS.map((t) => [t.id, true])) };
  }

  function ivPush(m) { S.iv.msgs.push({ ...m, isNew: true, time: m.time || (m.from === 'joy' || m.from === 'voce' ? nowTime() : undefined) }); }
  const waveBars = (n, seed = 7) => Array.from({ length: n }, (_, i) => `<i style="height:${20 + Math.round(Math.abs(Math.sin(i * 1.7 + seed)) * 80)}%"></i>`).join('');
  function ivMsgHTML(m) {
    const nw = m.isNew ? ' is-new' : '';
    if (m.from === 'day') return `<span class="iv-day">${esc(m.text)}</span>`;
    if (m.from === 'sys') return `<span class="iv-sys${nw}">${icon('check')}${esc(m.text)}</span>`;
    if (m.from === 'joy') return `<div class="iv-row${nw}" data-from="joy"><span class="joy" data-size="sm" aria-hidden="true">${icon('sparkle')}</span><div class="iv-bubble">${m.html}<span class="iv-time">${m.time || ''}</span></div></div>`;
    let inner;
    if (m.audio) inner = `<div class="iv-audio"><span class="play">${icon('play')}</span><span class="bars" aria-hidden="true">${waveBars(26, m.audio)}</span><small>${fmtClock(m.audio)}</small></div><p class="iv-transcript">Transcrição: "${esc(m.text)}"</p>`;
    else if (m.file) inner = `<div class="iv-file">${icon('file')}${esc(m.file)}</div>`;
    else inner = `<p style="white-space:pre-wrap">${esc(m.text)}</p>`;
    return `<div class="iv-row${nw}" data-from="voce"><div class="iv-bubble">${inner}<span class="iv-time">${m.time || ''} ${icon('check')}</span></div></div>`;
  }
  const ivScrollHTML = () => S.iv.msgs.map(ivMsgHTML).join('') + (S.iv.typing ? `<div class="iv-row" data-from="joy"><span class="joy" data-size="sm" aria-hidden="true">${icon('sparkle')}</span><span class="iv-typing" aria-label="${esc(botName())} está digitando"><i></i><i></i><i></i></span></div>` : '');

  function topicsHTML() {
    const iv = S.iv, n = TOPICS.filter((t) => iv.done[t.id]).length;
    return TOPICS.map((t, i) => {
      const st = iv.step === i ? 'current' : iv.done[t.id] ? 'done' : 'todo';
      return `<button class="topic ${iv.justDone === t.id ? 'just-done' : ''}" data-state="${st}" data-action="iv-topic" data-i="${i}" title="${st === 'done' ? `Corrigir: ${t.label}` : t.label}"><span class="n">${st === 'done' ? icon('check') : i + 1}</span>${t.label}</button>`;
    }).join('') + `<span class="topics-count">${n} de 7</span>`;
  }

  function composerHTML() {
    const iv = S.iv, t = iv.step >= 0 ? TOPICS[iv.step] : null;
    if (iv.rec) {
      return `<div class="composer-box" data-rec role="group" aria-label="Gravando áudio"><span class="rec-dot" aria-hidden="true"></span><span class="rec-time" id="rec-time">0:00</span><span class="rec-wave" aria-hidden="true">${Array.from({ length: 48 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</span>
        <button class="icon-button" type="button" data-action="iv-rec-cancel" aria-label="Descartar áudio">${icon('trash')}</button><button class="composer-send" type="button" data-action="iv-rec-stop" aria-label="Enviar áudio">${icon('send')}</button></div>
        <span class="composer-hint">Gravando. Toque em enviar quando terminar.</span>`;
    }
    let chips = '';
    if (t) {
      if (t.multi && iv.sel.length) chips += `<button class="qchip" data-kind="send" data-action="iv-send-sel">${icon('send')} Enviar ${iv.sel.length}</button>`;
      if (t.chips) chips += t.chips.map((c) => `<button class="qchip" data-action="iv-chip" data-v="${esc(c)}" aria-pressed="${iv.sel.includes(c)}">${iv.sel.includes(c) ? icon('check') : ''}${esc(c)}</button>`).join('');
      if (iv.step >= 2) chips += '<button class="qchip" data-kind="ghost" data-action="iv-dontknow">Não sei</button>';
    } else {
      chips = [['Mudar o desconto do Pix', 'Agora o desconto no Pix é de 8%'], ['Adicionar um serviço', 'Adiciona o Treinamento NR-10 por R$ 220 por pessoa'], ['Mudar o parcelamento', 'Agora parcelamos em até 6x'], ['Falar mais formal', 'Quero que ela fale de um jeito mais formal']]
        .map(([l, v]) => `<button class="qchip" data-action="iv-fill" data-v="${esc(v)}">${esc(l)}</button>`).join('');
    }
    return `${chips ? `<div class="composer-chips" role="group" aria-label="Respostas rápidas">${chips}</div>` : ''}
      <form class="composer-box" id="iv-form">
        <button class="icon-button" type="button" data-action="iv-attach" aria-label="Anexar arquivo">${icon('clip')}</button>
        <label class="sr-only" for="iv-in">${t ? 'Sua resposta' : 'Peça uma mudança'}</label>
        <textarea id="iv-in" rows="1" placeholder="${t ? 'Escreva ou envie um áudio…' : 'Peça uma mudança, do seu jeito…'}"></textarea>
        <button class="icon-button" type="button" data-action="iv-rec" aria-label="Gravar áudio">${icon('mic')}</button>
        <button class="composer-send" type="submit" id="iv-send" aria-label="Enviar" disabled>${icon('send')}</button>
      </form>
      <span class="composer-hint">${t ? 'Enter envia · Shift + Enter quebra a linha' : 'Tudo o que você pedir fica no rascunho até publicar.'}</span>`;
  }
  function syncComposer(ta) {
    if (!ta) return;
    ta.style.height = 'auto'; ta.style.height = Math.min(150, ta.scrollHeight) + 'px';
    const b = $('#iv-send'); if (b) b.disabled = !ta.value.trim() || S.iv.busy;
  }
  function stepperHTML() {
    const n = TOPICS.filter((t) => S.iv.done[t.id]).length, tested = S.asst.tested, d = S.data, diff = asstDiff().length;
    const s1 = n === 7 ? 'done' : 'current';
    const s2 = tested >= 3 ? 'done' : n === 7 ? 'current' : 'todo';
    const s3 = d.version && !diff ? 'done' : n === 7 ? 'current' : 'todo';
    const li = (st, i, title, meta) => `<li data-state="${st}"><span class="n">${st === 'done' ? icon('check') : i}</span><span style="display:grid;line-height:1.25"><strong>${title}</strong><span class="meta">${meta}</span></span></li>`;
    return li(s1, 1, 'Conversar', `${n} de 7 perguntas`) + '<li class="sep" aria-hidden="true"></li>'
      + li(s2, 2, 'Testar', `${Math.min(tested, 3)} de 3 perguntas`) + '<li class="sep" aria-hidden="true"></li>'
      + li(s3, 3, 'Publicar', d.version ? (diff ? `Versão ${d.version} · ${diff} ${diff === 1 ? 'alteração' : 'alterações'} no rascunho` : `Versão ${d.version} no ar`) : 'Ainda não publicado');
  }

  function renderIv(opts = {}) {
    if (S.route.page !== 'assistente') return;
    const sc = $('#iv-scroll'); if (!sc) return;
    sc.innerHTML = ivScrollHTML();
    S.iv.msgs.forEach((m) => { m.isNew = false; });
    requestAnimationFrame(() => sc.scrollTo({ top: sc.scrollHeight, behavior: reduced() || opts.instant ? 'auto' : 'smooth' }));
    const tp = $('#iv-topics'); if (tp) tp.innerHTML = topicsHTML();
    const cp = $('#iv-composer');
    if (cp) {
      const old = $('#iv-in'), val = old ? old.value : '', had = old && document.activeElement === old;
      cp.innerHTML = composerHTML();
      const ni = $('#iv-in'); if (ni) { ni.value = opts.clear ? '' : val; syncComposer(ni); if (had || opts.focus) ni.focus(); }
    }
    const st = $('#asst-stepper'); if (st) st.innerHTML = stepperHTML();
  }

  async function ivSubmit(text, extra = {}) {
    const iv = S.iv; text = String(text || '').trim();
    if ((!text && !extra.file) || iv.busy) return;
    ivPush({ from: 'voce', text, ...extra });
    iv.sel = []; iv.busy = true; iv.typing = true;
    renderIv({ clear: true, focus: true });
    await wait(reduced() ? 250 : 950);
    iv.typing = false;
    const t = iv.step >= 0 ? TOPICS[iv.step] : null;
    if (extra.file) ivTable();
    else if (t) await ivAnswer(iv.step, text);
    else ivChange(text);
    iv.busy = false; renderIv({ focus: true });
  }

  async function ivAnswer(i, text) {
    const iv = S.iv, t = TOPICS[i];
    const dk = /^n[ãa]o sei\b/i.test(text);
    if (dk && (t.id === 'empresa' || t.id === 'servicos')) { ivPush(joyM('<p>Essa eu preciso mesmo pra conseguir atender. Me conta do seu jeito, mesmo que curto.</p>')); return; }
    const res = dk ? DEFAULTS[t.id]() : PARSE[t.id](text);
    if (!res) { ivPush(joyM(`<p>Não entendi direito. Pode me contar de outro jeito?</p>${t.example ? `<p class="iv-help">Algo como: <em>"${esc(t.example)}"</em></p>` : ''}`)); return; }
    res.apply();
    iv.done[t.id] = true; iv.justDone = t.id; setTimeout(() => { iv.justDone = null; }, 700);
    ivPush(joyM(`<p>${res.lead}</p>${cardHTML(res.rows, { topic: t.id, title: dk ? 'Usei o padrão' : 'Entendi assim' })}`));
    autosave();
    const wasFixing = iv.fixing; iv.fixing = false;
    const next = TOPICS.findIndex((x) => !iv.done[x.id]);
    iv.step = next;
    renderIv();
    if (next < 0) {
      if (wasFixing) { ivPush(joyM('<p>Atualizei a ficha. Quer mudar mais alguma coisa?</p>')); return; }
      await wait(reduced() ? 100 : 500); ivFinish(); return;
    }
    await wait(reduced() ? 100 : 550);
    iv.typing = true; renderIv();
    await wait(reduced() ? 100 : 650);
    iv.typing = false;
    ivPush(joyM(questionHTML(next)));
  }

  function ivFinish() {
    ivPush({ from: 'sys', text: 'Entrevista completa · 7 de 7' });
    ivPush(joyM(`<p><strong>Pronto! Já sei o suficiente pra atender seus clientes.</strong></p><p>Agora me teste com 3 perguntas, como se fosse um cliente. Quando gostar das respostas, é só publicar.</p>
      <div class="iv-card-actions"><button class="ui-button" data-variant="primary" data-size="sm" data-action="iv-go-test">${icon('chat')} Testar agora</button><button class="ui-button" data-size="sm" data-action="ficha">${icon('sliders')} Ver a ficha</button></div>`));
    completeStep('empresa');
  }

  function ivAsk(i) {
    const iv = S.iv; if (iv.busy) return;
    if (iv.step === i) { const ta = $('#iv-in'); if (ta) ta.focus(); return; }
    iv.fixing = !!iv.done[TOPICS[i].id];
    iv.step = i; iv.sel = [];
    ivPush(joyM(questionHTML(i, iv.fixing)));
    renderIv({ focus: true });
  }

  function ivChange(text) {
    const a = S.data.assistant, before = JSON.parse(JSON.stringify(a)), rows = [], t = text.toLowerCase();
    const p = parsePolicy(text);
    if (p.pix != null && p.pix !== a.pix && /pix|desconto/.test(t)) { rows.push(['Desconto no Pix', `<del>${a.pix}%</del><ins>${p.pix}%</ins>`]); a.pix = p.pix; }
    if (p.parcelas != null && p.parcelas !== a.parcelas) { rows.push(['Parcelamento', `<del>${a.parcelas === 1 ? 'Só à vista' : `até ${a.parcelas}x`}</del><ins>${p.parcelas === 1 ? 'Só à vista' : `até ${p.parcelas}x`}</ins>`]); a.parcelas = p.parcelas; }
    if (p.sinal != null && p.sinal !== a.sinal && /sinal/.test(t)) { rows.push(['Sinal', `<del>${a.sinal}%</del><ins>${p.sinal}%</ins>`]); a.sinal = p.sinal; }
    if (/adiciona|inclui|novo servi|agora tamb[ée]m/.test(t)) {
      parsePrices(text).forEach((r) => { if (!findSvc(r.name)) { a.services.push({ id: newId(), ...r }); rows.push(['Novo serviço', `<ins>${esc(r.name)} · ${r.kind === 'fixo' ? `${brl(r.price)} ${esc(r.unit)}` : 'sob consulta'}</ins>`]); } });
    } else if (/\btira\b|remove|n[ãa]o (fazemos|vendemos) mais/.test(t)) {
      a.services.filter((s) => svcKey(s.name).test(text)).forEach((s) => { a.services = a.services.filter((x) => x !== s); rows.push(['Serviço removido', `<del>${esc(s.name)}</del>`]); });
    } else if (!rows.length) {
      parsePrices(text).filter((r) => findSvc(r.name)).forEach((r) => {
        const s = findSvc(r.name), old = s.kind === 'fixo' ? brl(s.price) : 'sob consulta', nw = r.kind === 'fixo' ? brl(r.price) : 'sob consulta';
        if (old !== nw) { rows.push([s.name, `<del>${old}</del><ins>${nw}</ins>`]); Object.assign(s, { kind: r.kind, price: r.price, unit: r.unit, confirm: false }); }
      });
    }
    const tone = /formal/.test(t) ? 'formal' : /direto|objetiv/.test(t) ? 'direto' : /pr[óo]xim|simp[áa]tic|descontra|leve/.test(t) ? 'proximo' : null;
    if (tone && tone !== a.tone && /fal|jeito|tom|escrev/.test(t)) { rows.push(['Jeito de falar', `<del>${TONE_LABEL[a.tone]}</del><ins>${TONE_LABEL[tone]}</ins>`]); a.tone = tone; }
    const idx = S.iv.snaps.push(before) - 1;
    if (rows.length) {
      ivPush(joyM(`<p>Feito! Mudei no rascunho:</p>${cardHTML(rows, { title: 'Mudança no rascunho', tone: 'change', undo: idx })}<p class="iv-help">Vale para os clientes depois que você publicar.</p>`));
    } else {
      const rule = dot(cap(text));
      a.extras = (a.extras ? a.extras + ' ' : '') + rule;
      ivPush(joyM(`<p>Anotei como regra:</p>${cardHTML([['Regra', esc(rule)]], { title: 'Nova regra', tone: 'change', undo: idx })}<p class="iv-help">Ela leva isso em conta nas respostas depois que você publicar.</p>`));
    }
    autosave();
  }

  function ivTable() {
    ivPush(joyM(`<p>Li a tabela. Encontrei 3 preços:</p>${cardHTML([['Treinamento NR-35', 'R$ 150,00 por pessoa'], ['Treinamento NR-10', 'R$ 220,00 por pessoa'], ['PGR', 'Sob consulta']], { title: 'Na tabela' })}
      <div class="iv-card-actions"><button class="ui-button" data-variant="primary" data-size="sm" data-action="iv-table-use">${icon('check')} Usar esses preços</button><button class="ui-button" data-variant="ghost" data-size="sm" data-action="iv-table-skip">Ignorar</button></div>`));
  }
  function ivAdvanceAfter(ids) {
    const iv = S.iv;
    ids.forEach((id) => { iv.done[id] = true; });
    if (iv.step < 0) return;
    if (!iv.done[TOPICS[iv.step].id]) return;
    const next = TOPICS.findIndex((x) => !iv.done[x.id]);
    iv.step = next;
    if (next >= 0) ivPush(joyM(questionHTML(next))); else ivFinish();
  }

  async function ivStudySite(form) {
    const input = form.querySelector('input'), v = input.value.trim();
    if (!v) { input.focus(); toast('Cole o link do site.'); return; }
    if (S.iv.busy) return;
    S.iv.busy = true;
    ivPush({ from: 'voce', text: v }); S.iv.typing = true; renderIv();
    await wait(reduced() ? 300 : 1500);
    S.iv.typing = false;
    const a = S.data.assistant;
    if (!a.about) a.about = 'Consultoria de segurança do trabalho em Santos. Treinamentos de NR e PGR para empresas.';
    if (!a.services.length) a.services.push({ id: newId(), name: 'Treinamento NR-35', kind: 'fixo', price: 150, unit: 'por pessoa', confirm: true }, { id: newId(), name: 'PGR', kind: 'consulta', price: 0, unit: 'por empresa' });
    ivPush(joyM(`<p>Li 4 páginas públicas do site. Peguei isto:</p>${cardHTML([['Empresa', esc(a.name)], ['O que fazem', esc(a.about)], ['Serviços', esc(a.services.map((s) => s.name).join(' · '))], ['Preço no site', `NR-35 · R$ 150,00 por pessoa <span class="ui-badge" data-tone="warning">Confirme este preço</span>`]], { title: 'Peguei do site' })}`));
    ivAdvanceAfter(['empresa', 'servicos']);
    autosave();
    S.iv.busy = false; renderIv();
  }

  function fichaHTML() {
    const a = S.data.assistant;
    const svc = a.services.map((s) => `<div class="service-row" data-svc="${s.id}">
        <div class="ui-field"><label class="sr-only" for="sn-${s.id}">Nome do serviço</label><input class="ui-input" id="sn-${s.id}" value="${esc(s.name)}" data-bind="svc" data-id="${s.id}" data-field="name" placeholder="Nome do serviço"></div>
        <div class="ui-field"><label class="sr-only" for="sk-${s.id}">Tipo de preço</label><select class="ui-select" id="sk-${s.id}" data-bind="svc" data-id="${s.id}" data-field="kind"><option value="fixo" ${s.kind === 'fixo' ? 'selected' : ''}>Preço fixo</option><option value="consulta" ${s.kind === 'consulta' ? 'selected' : ''}>Sob consulta</option></select></div>
        <div class="ui-field">${s.kind === 'fixo' ? `<label class="sr-only" for="sp-${s.id}">Preço</label><div class="input-affix"><span class="affix">R$</span><input class="ui-input tnum" id="sp-${s.id}" inputmode="decimal" value="${s.price ? s.price.toFixed(2).replace('.', ',') : ''}" data-bind="svc" data-id="${s.id}" data-field="price" placeholder="0,00"></div>${s.confirm ? '<span class="ui-badge" data-tone="warning" style="justify-self:start">Confirme este preço</span>' : ''}` : '<span class="ui-field-hint" style="padding:10px 0">A IA chama você para orçar</span>'}</div>
        <button class="icon-button" type="button" data-action="svc-remove" data-id="${s.id}" aria-label="Remover ${esc(s.name)}">${icon('trash')}</button>
      </div>`).join('');
    const callItems = [['orcamento', 'Serviço sob consulta ou pedido diferente'], ['politica', 'Mais parcelas ou desconto maior'], ['comprovante', 'Só você confirma uma venda'], ['pergunta', 'Em vez de inventar, ela chama você'], ['pessoa', 'Ela avisa e passa para você']];
    return `
      <section class="ficha-sec"><h3>${icon('building')} Empresa</h3>
        <div class="form-grid">
          <div class="ui-field"><label class="ui-field-label" for="a-name">Nome da empresa</label><input class="ui-input" id="a-name" value="${esc(a.name)}" data-bind="asst" data-field="name"></div>
          <div class="ui-field"><label class="ui-field-label" for="a-bot">Nome da assistente</label><input class="ui-input" id="a-bot" value="${esc(a.bot)}" data-bind="asst" data-field="bot"></div>
        </div>
        <div class="ui-field"><label class="ui-field-label" for="a-about">O que vocês fazem</label><textarea class="ui-textarea" id="a-about" data-bind="asst" data-field="about" style="min-height:76px">${esc(a.about)}</textarea></div>
        <div class="form-grid">
          <div class="ui-field"><label class="ui-field-label" for="a-pub">Público</label><input class="ui-input" id="a-pub" value="${esc(a.publico || '')}" data-bind="asst" data-field="publico"></div>
          <div class="ui-field"><label class="ui-field-label" for="a-goal">Objetivo do atendimento</label><input class="ui-input" id="a-goal" value="${esc(a.goal || '')}" data-bind="asst" data-field="goal"></div>
        </div>
      </section>
      <section class="ficha-sec"><h3>${icon('tag')} Produtos, serviços e preços</h3>
        <div style="display:grid;gap:8px">${svc || '<p class="ui-field-hint">Nenhum serviço ainda.</p>'}</div>
        <div><button class="ui-button" type="button" data-action="svc-add">${icon('plus')} Adicionar serviço</button></div>
        ${exampleHTML('Curso NR-10 · R$ 220,00 por pessoa · turma mínima de 6 pessoas', 'svc')}
      </section>
      <section class="ficha-sec"><h3>${icon('user')} Dados que ela pede ao cliente</h3>
        <div class="ui-field"><label class="ui-field-label" for="a-ask">Antes de passar preço, ela pergunta</label><input class="ui-input" id="a-ask" value="${esc((a.ask || []).join(', '))}" data-bind="asst-ask" placeholder="Nome, Empresa, Número de pessoas"></div>
      </section>
      <section class="ficha-sec"><h3>${icon('money')} Política comercial</h3>
        <div class="form-grid">
          <div class="ui-field"><label class="ui-field-label" for="a-pix">Desconto no Pix</label><div class="input-affix" data-side="end"><input class="ui-input tnum" id="a-pix" inputmode="numeric" value="${a.pix}" data-bind="asst" data-field="pix" data-num><span class="affix">%</span></div></div>
          <div class="ui-field"><label class="ui-field-label" for="a-parc">Parcelamento no cartão</label><select class="ui-select" id="a-parc" data-bind="asst" data-field="parcelas" data-num>${[1, 2, 3, 4, 5, 6, 10, 12].map((n) => `<option value="${n}" ${a.parcelas === n ? 'selected' : ''}>${n === 1 ? 'Só à vista' : `Até ${n}x sem juros`}</option>`).join('')}</select></div>
          <div class="ui-field"><label class="ui-field-label" for="a-sinal">Sinal para reservar</label><div class="input-affix" data-side="end"><input class="ui-input tnum" id="a-sinal" inputmode="numeric" value="${a.sinal}" data-bind="asst" data-field="sinal" data-num><span class="affix">%</span></div></div>
        </div>
        <div class="ui-field"><label class="ui-field-label" for="a-extras">Condições e regras extras <span class="ui-field-optional">(opcional)</span></label><textarea class="ui-textarea" id="a-extras" data-bind="asst" data-field="extras" style="min-height:76px">${esc(a.extras)}</textarea></div>
        ${exampleHTML('Turmas acima de 15 pessoas ganham 10% de desconto. O sinal de 30% reserva a data e não é devolvido se o cliente cancelar com menos de 3 dias.', 'extras')}
      </section>
      <section class="ficha-sec"><h3>${icon('bell')} Quando chamar você</h3>
        <div>${callItems.map(([k, h]) => `<div class="toggle-row"><div class="toggle-row-copy"><strong id="cl-${k}">${CALL_LABEL[k]}</strong><span>${h}</span></div><button class="ui-toggle" role="switch" aria-checked="${a.call[k]}" aria-labelledby="cl-${k}" data-action="call-toggle" data-key="${k}" ${k === 'comprovante' ? 'aria-disabled="true"' : ''}></button></div>`).join('')}</div>
        <div class="ui-field"><label class="ui-field-label" for="a-other">Outros casos <span class="ui-field-optional">(opcional)</span></label><textarea class="ui-textarea" id="a-other" data-bind="asst" data-field="callOther" style="min-height:70px">${esc(a.callOther)}</textarea></div>
        ${exampleHTML('Me chame quando pedirem treinamento fora da Baixada Santista ou turma no domingo.', 'callOther')}
      </section>
      <section class="ficha-sec"><h3>${icon('chat')} Jeito de falar</h3>
        <div class="ui-tablist" role="radiogroup" aria-label="Jeito de falar">${Object.entries(TONE_LABEL).map(([k, l]) => `<button class="ui-tab" role="radio" aria-checked="${a.tone === k}" aria-pressed="${a.tone === k}" data-action="tone" data-tone="${k}">${l}</button>`).join('')}</div>
      </section>`;
  }
  function openFicha() {
    return openModal({
      size: 'xl', icon: 'sliders', title: `Ficha da ${botName()}`, sub: 'Tudo o que ela sabe. Mude aqui ou pedindo na conversa.',
      body: `<div class="ficha" id="ficha-inner">${fichaHTML()}</div>`,
      foot: `<span class="save-indicator spacer" data-save-ind data-state="${S.asst.save}" role="status">${saveIndHTML()}</span><button class="ui-button" data-variant="primary" data-action="close-layer">Pronto</button>`,
      onClose: () => { if (S.route.page === 'assistente') renderMain(); },
    });
  }
  function refreshFicha() { const f = $('#ficha-inner'); if (!f) return false; f.innerHTML = fichaHTML(); return true; }

  /* Teste com cara de conversa do WhatsApp: você é o cliente (verde, à
   * direita) e a assistente responde à esquerda, em branco. */
  const SIM_SUGGEST = ['Quanto custa o NR-35?', 'Parcela em 6x?', 'Tem desconto no Pix?', 'Vocês fazem PGR?', 'Entregam o certificado no mesmo dia?'];
  const ticks = (read) => `<svg class="wa-ticks" data-read="${read}" viewBox="0 0 18 11" aria-label="${read ? 'Lida' : 'Entregue'}" role="img"><path d="M1 6.2 4 9.2 11 1.6"/><path d="M7.4 8.6 8 9.2 15 1.6"/></svg>`;
  function simWrapHTML() {
    const a = S.data.assistant, bot = esc(a.bot || 'Assistente');
    return `<div class="sim-wrap">
        <div class="sim-tested" id="sim-tested">${testedHTML(S.asst.tested)}</div>
        <div class="wa" role="group" aria-label="Teste da assistente, como no WhatsApp">
          <div class="wa-head">
            <span class="wa-back" aria-hidden="true">${icon('arrowL')}</span>
            <span class="wa-avatar" aria-hidden="true"><img src="assets/pulso-mark.svg" alt="" width="26" height="26"></span>
            <div class="wa-id"><strong>${bot} · ${esc(a.name)}</strong><span id="wa-status">${S.asst.typing ? 'digitando…' : 'online'}</span></div>
            <span class="wa-icons" aria-hidden="true">${icon('video')}${icon('phoneCall')}${icon('moreV')}</span>
          </div>
          <div class="wa-body" id="sim-scroll" aria-live="polite">${simMessagesHTML()}</div>
          <div class="wa-suggest" role="group" aria-label="Perguntas prontas">${SIM_SUGGEST.map((q) => `<button type="button" data-action="sim-ask" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
          <form class="wa-foot" id="sim-form">
            <div class="wa-input"><span class="wa-emoji" aria-hidden="true">${icon('smile')}</span><label class="sr-only" for="sim-in">Mensagem de teste</label><input id="sim-in" placeholder="Mensagem" autocomplete="off"><span class="wa-clip" aria-hidden="true">${icon('clip')}</span></div>
            <button class="wa-send" type="submit" id="sim-send" aria-label="Enviar">${icon('mic')}</button>
          </form>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><span class="sim-note">${icon('lock')} Conversa isolada · não envia mensagens a clientes</span><button class="ui-button" data-variant="ghost" data-size="sm" data-action="sim-reset">Nova conversa</button></div>
      </div>`;
  }
  function simMessagesHTML() {
    const a = S.data.assistant, msgs = S.asst.sim;
    let html = `<span class="wa-day">Hoje</span><span class="wa-note">${icon('lock')} Conversa de teste com a ${esc(a.bot || 'IA')}. Nada aqui chega aos seus clientes.</span>`;
    let prev = null;
    msgs.forEach((m, i) => {
      if (m.from === 'evento') { html += `<span class="wa-system${m.isNew ? ' is-new' : ''}">${icon('bell')}${esc(m.text)}</span>`; prev = null; return; }
      const dir = m.from === 'ia' ? 'in' : 'out';
      const read = dir === 'out' && !(S.asst.typing && i === msgs.length - 1);
      html += `<div class="wa-msg${prev !== dir ? ' tail' : ''}${m.isNew ? ' is-new' : ''}" data-dir="${dir}"><span class="wa-text">${esc(m.text)}</span><span class="wa-meta">${m.time}${dir === 'out' ? ticks(read) : ''}</span></div>`;
      prev = dir;
    });
    if (S.asst.typing) html += `<div class="wa-msg wa-typing${prev !== 'in' ? ' tail' : ''}" data-dir="in" aria-label="${esc(a.bot || 'IA')} está digitando"><i></i><i></i><i></i></div>`;
    return html;
  }

  function pageAssistente() {
    const d = S.data, bot = esc(botName());
    return `
      <div class="ui-page-head">
        <div class="ui-page-copy"><h1 class="ui-page-title">Meu Assistente</h1><p class="ui-page-description">Converse com a ${bot} para ela aprender sobre a empresa. Teste e publique quando estiver pronto.</p></div>
        <div class="ui-page-actions">
          <span class="save-indicator" data-save-ind data-state="${S.asst.save}" role="status">${saveIndHTML()}</span>
          <button class="ui-button" data-action="ficha">${icon('sliders')} Ver ficha</button>
          <button class="ui-button" data-variant="primary" data-action="publish-sheet">${icon('upload')} Publicar</button>
        </div>
      </div>
      <ol class="asst-stepper" id="asst-stepper" aria-label="Etapas">${stepperHTML()}</ol>
      ${d.version ? '' : '<div class="version-strip"><span class="ui-badge">Ainda não publicado</span><span>Os clientes só falam com a assistente depois que você publicar.</span></div>'}
      <div class="ui-tablist iv-tabs" role="tablist" aria-label="Meu Assistente">
        <button class="ui-tab" role="tab" aria-selected="${S.asst.tab === 'configurar'}" data-action="asst-tab" data-tab="configurar">Conversar</button>
        <button class="ui-tab" role="tab" aria-selected="${S.asst.tab === 'testar'}" data-action="asst-tab" data-tab="testar">Testar</button>
      </div>
      <div class="asst-layout" data-tab="${S.asst.tab}">
        <section class="interview" aria-label="Conversa de configuração">
          <div class="iv-head">
            <span class="joy" aria-hidden="true">${icon('sparkle')}</span>
            <div class="iv-head-id"><strong>${bot} · aprendendo sobre a empresa</strong><span>Ela guarda cada resposta no rascunho</span></div>
            <button class="ui-button" data-variant="ghost" data-size="sm" data-action="ficha">${icon('sliders')} Ficha</button>
          </div>
          <div class="topics" id="iv-topics" role="group" aria-label="Perguntas obrigatórias">${topicsHTML()}</div>
          <div class="iv-scroll" id="iv-scroll" aria-live="polite">${ivScrollHTML()}</div>
          <div class="composer" id="iv-composer">${composerHTML()}</div>
        </section>
        ${simWrapHTML()}
      </div>`;
  }
  const saveIndHTML = () => (S.asst.save === 'saving' ? '<span class="dot"></span>Salvando…' : `${icon('check')}Rascunho salvo`);
  const testedHTML = (n) => `<i aria-hidden="true">${[0, 1, 2].map((i) => `<b ${n > i ? 'data-on' : ''}></b>`).join('')}</i>${n >= 3 ? 'Testou 3 perguntas' : `Teste 3 perguntas · ${Math.min(n, 3)} de 3`}`;
  function respond(text) {
    const a = S.data.assistant, t = text.toLowerCase();
    const fix = (s) => (a.tone === 'formal' ? s.replace(/\bOi!/g, 'Olá.').replace(/\bpra\b/g, 'para').replace(/\bPra\b/g, 'Para').replace(/tá bom\?/g, 'tudo bem?') : a.tone === 'direto' ? s.replace(/^(Oi!|Boa pergunta!|Ótimo!)\s*/, '') : s);
    const fixed = a.services.filter((s) => s.kind === 'fixo' && s.price);
    const find = (re) => a.services.find((s) => re.test(s.name.toLowerCase()));
    const out = []; const call = (k, why) => { if (a.call[k]) out.push({ from: 'evento', text: `Aqui a ${a.bot || 'IA'} chamaria você · ${why}` }); };
    const pixLine = (p) => (a.pix ? ` No Pix tem ${a.pix}% de desconto: ${brl(p * (1 - a.pix / 100))}.` : '');
    const known = a.knowledge.find((k) => k.q.toLowerCase().split(/\W+/).filter((w) => w.length > 5).some((w) => t.includes(w)));
    const nParc = (t.match(/(\d+)\s*(x|vezes)/) || [])[1];
    if (known) out.unshift({ from: 'ia', text: known.a });
    else if (/certificad/.test(t)) { out.unshift({ from: 'ia', text: fix('Boa pergunta! Vou confirmar com a equipe e já te respondo.') }); call('pergunta', 'pergunta sem resposta'); }
    else if (nParc || /parcel/.test(t)) {
      const n = parseInt(nParc || '0', 10);
      if (n > a.parcelas) { out.unshift({ from: 'ia', text: fix(`Hoje parcelamos em ${a.parcelas === 1 ? 'só à vista' : `até ${a.parcelas}x sem juros`}. Vou ver com a equipe se dá pra fazer em ${n}x e te falo.`) }); call('politica', 'condição fora da política'); }
      else out.unshift({ from: 'ia', text: fix(a.parcelas > 1 ? `Dá sim! Parcelamos em até ${a.parcelas}x sem juros no cartão.` : 'No momento trabalhamos só com pagamento à vista.') });
    }
    else if (/pix|desconto/.test(t)) out.unshift({ from: 'ia', text: fix(a.pix ? `No Pix você tem ${a.pix}% de desconto em qualquer treinamento.` : 'No Pix o valor é o mesmo do cartão.') });
    else if (/pgr|orçamento|orcamento|sob consulta/.test(t) || (find(/pgr/) && /pgr/.test(t))) {
      const pgr = find(/pgr/);
      if (pgr && pgr.kind === 'fixo') out.unshift({ from: 'ia', text: fix(`O PGR sai ${brl(pgr.price)} ${pgr.unit}.${pixLine(pgr.price)}`) });
      else { out.unshift({ from: 'ia', text: fix('Fazemos sim! O PGR é feito sob medida, com visita técnica. Quantos funcionários vocês têm? Vou confirmar o valor com a equipe e já te retorno.') }); call('orcamento', 'orçamento fora do catálogo'); }
    }
    else if (/sinal|reserv/.test(t)) out.unshift({ from: 'ia', text: fix(a.sinal ? `Para reservar a data pedimos ${a.sinal}% de sinal.` : 'Não precisa de sinal para reservar.') });
    else if (/s[áa]bado|hor[áa]rio|domingo|abre|funciona/.test(t)) out.unshift({ from: 'ia', text: fix('Atendemos de segunda a sexta, das 8h às 18h, e no sábado das 8h às 12h.') });
    else if (/pessoa|atendente|humano|falar com/.test(t)) { out.unshift({ from: 'ia', text: fix('Claro! Vou chamar alguém da equipe pra falar com você.') }); call('pessoa', 'cliente pediu uma pessoa'); }
    else if (/nr|altura|quanto|pre[çc]o|valor|custa|treinamento/.test(t)) {
      const s = find(/nr-?35|altura/) || fixed[0];
      if (s && s.kind === 'fixo' && s.price) out.unshift({ from: 'ia', text: fix(`O ${s.name} custa ${brl(s.price)} ${s.unit}.${pixLine(s.price)} Pra quantas pessoas seria?`) });
      else { out.unshift({ from: 'ia', text: fix('Vou confirmar o valor com a equipe e já te retorno, tá bom?') }); call('orcamento', 'preço que ela não tem'); }
    }
    else if (/^(oi|ol[áa]|bom dia|boa tarde|boa noite|e a[ií])/.test(t)) out.unshift({ from: 'ia', text: fix(`Oi! Aqui é a ${a.bot || 'assistente'}, da ${a.name}. ${a.services.length ? `Posso te ajudar com ${a.services.map((s) => s.name).join(' ou ')}.` : 'Como posso te ajudar?'} O que você precisa?`) });
    else out.unshift({ from: 'ia', text: fix(a.services.length ? `Posso te ajudar com ${a.services.map((s) => s.name).join(' e ')}. Me conta o que você precisa que eu te passo os detalhes.` : 'Me conta o que você precisa que eu te ajudo.') });
    return out;
  }

  async function simAsk(text) {
    text = text.trim(); if (!text || S.asst.typing) return;
    S.asst.sim.forEach((m) => { m.isNew = false; });
    S.asst.sim.push({ from: 'cliente', text, time: nowTime(), isNew: true });
    S.asst.typing = true; renderSim();
    await wait(reduced() ? 300 : 850);
    S.asst.typing = false;
    respond(text).forEach((m) => S.asst.sim.push({ ...m, time: nowTime(), isNew: true }));
    S.asst.tested += 1;
    renderSim();
    const ti = $('#sim-tested'); if (ti) ti.innerHTML = testedHTML(S.asst.tested);
    const st = $('#asst-stepper'); if (st) st.innerHTML = stepperHTML();
    if (S.asst.tested >= 3) completeStep('testar');
  }
  function renderSim() {
    const box = $('#sim-scroll'); if (!box) return;
    box.innerHTML = simMessagesHTML();
    S.asst.sim.forEach((m) => { m.isNew = false; });
    box.scrollTo({ top: box.scrollHeight, behavior: reduced() ? 'auto' : 'smooth' });
    const st = $('#wa-status'); if (st) st.textContent = S.asst.typing ? 'digitando…' : 'online';
  }

  let saveTimer = null;
  function autosave() {
    S.asst.save = 'saving';
    $$('[data-save-ind]').forEach((ind) => { ind.dataset.state = 'saving'; ind.innerHTML = saveIndHTML(); });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      S.asst.save = 'saved';
      $$('[data-save-ind]').forEach((ind) => { ind.dataset.state = 'saved'; ind.innerHTML = saveIndHTML(); });
      const st = $('#asst-stepper'); if (st) st.innerHTML = stepperHTML();
      if (S.iv && S.iv.done.empresa && S.iv.done.servicos) completeStep('empresa');
    }, 700);
  }

  function publishModal() {
    const diff = asstDiff(), d = S.data, a = d.assistant, next = d.version + 1;
    const missing = TOPICS.filter((t) => !S.iv.done[t.id]);
    return openModal({
      size: 'lg', icon: 'upload', title: `Publicar a versão ${next}`, sub: 'Confira o que muda antes de valer no WhatsApp.', steps: [1, 2],
      body: `${missing.length ? `<div class="ui-pending-quote" style="border-radius:12px;background:var(--ui-warning-soft);color:var(--ui-warning-ink)">Faltam ${missing.length} ${missing.length === 1 ? 'pergunta obrigatória' : 'perguntas obrigatórias'} na conversa: ${esc(missing.map((t) => t.label).join(', '))}.</div>` : ''}
        <div class="modal-section"><h3>O que muda</h3>
          ${diff.length ? `<div class="data-rows">${diff.map(([l, b, c]) => `<div class="data-row"><div><strong>${esc(l)}</strong><br><span>${esc(b)} → ${esc(c)}</span></div><span class="ui-badge" data-tone="brand">Alterado</span></div>`).join('')}</div>` : '<p class="ui-field-hint">Nada mudou desde a última versão. Você pode publicar mesmo assim.</p>'}
        </div>
        <div class="modal-section"><h3>Resumo da ${esc(botName())}</h3>
          <div class="data-rows">
            <div class="data-row"><div><strong>${a.services.length} ${a.services.length === 1 ? 'serviço' : 'serviços'}</strong><br><span>${esc(a.services.map((s) => `${s.name} (${s.kind === 'fixo' ? brl(s.price) : 'sob consulta'})`).join(' · ') || 'Nenhum cadastrado')}</span></div></div>
            <div class="data-row"><div><strong>Política</strong><br><span>Pix ${a.pix}% · ${a.parcelas === 1 ? 'só à vista' : `até ${a.parcelas}x`} · sinal ${a.sinal}%</span></div></div>
            <div class="data-row"><div><strong>Chama você em ${Object.values(a.call).filter(Boolean).length} casos</strong><br><span>${esc(Object.keys(a.call).filter((k) => a.call[k]).map((k) => CALL_LABEL[k]).join(' · '))}</span></div></div>
          </div>
        </div>
        ${S.asst.tested < 3 ? `<p class="ui-field-hint">${icon('alert')} Você testou ${S.asst.tested} de 3 perguntas. Vale testar antes de publicar.</p>` : ''}`,
      foot: `<button class="ui-button" data-variant="ghost" data-action="close-layer">Voltar</button><button class="ui-button" data-variant="primary" data-action="do-publish">${icon('upload')} Publicar versão ${next}</button>`,
    });
  }
  async function doPublish(btn) {
    btn.setAttribute('aria-busy', 'true');
    await wait(reduced() ? 300 : 950);
    const d = S.data, a = d.assistant; d.version += 1; d.published = JSON.parse(JSON.stringify(a));
    S.iv.msgs.push({ from: 'sys', text: `Versão ${d.version} publicada no WhatsApp · ${nowTime()}` });
    successInModal(topLayer(), `Versão ${d.version} no ar`, 'Vale a partir da próxima mensagem dos seus clientes.', {
      steps: [2, 2],
      list: [`${a.services.length} ${a.services.length === 1 ? 'serviço' : 'serviços'} com preço ou sob consulta`, `Chama você em ${Object.values(a.call).filter(Boolean).length} casos`, 'Conversas em que você está atendendo continuam com você'],
    });
    completeStep('publicar', { quiet: true });
    renderMain();
  }

  /* =================================================================
   * Página: Perfil da empresa
   * ================================================================= */
  const PERFIL_TABS = [
    ['dados', 'Dados', 'building'], ['whatsapp', 'WhatsApp', 'whatsapp'], ['integracoes', 'Integrações', 'calendar'], ['produtos', 'Produtos e serviços', 'tag'],
    ['assistente', 'Meu Assistente', 'sparkle'], ['pagamento', 'Pagamento', 'money'], ['equipe', 'Equipe', 'users'], ['privacidade', 'Privacidade', 'shield'], ['assinatura', 'Assinatura', 'card'],
  ];
  function pagePerfil() {
    const tab = S.perfil.tab;
    const label = (PERFIL_TABS.find((t) => t[0] === tab) || PERFIL_TABS[0])[1];
    return `<div class="ui-page-head"><div class="ui-page-copy"><h1 class="ui-page-title">Perfil da empresa</h1><p class="ui-page-description">Dados, canais e permissões da empresa em um só lugar.</p></div></div>
      <div class="perfil" data-mobile-open="${S.perfil.mobileOpen}">
        <div class="ui-underline-tabs perfil-tabs" role="tablist" aria-label="Seções do perfil">${PERFIL_TABS.map(([id, l]) => `<button class="ui-underline-tab" role="tab" id="tab-${id}" aria-controls="perfil-panel" aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}" data-action="perfil-tab" data-tab="${id}">${l}</button>`).join('')}</div>
        <ul class="ui-list section-list perfil-sectionlist">${PERFIL_TABS.map(([id, l, ic]) => `<li><button class="ui-list-row" data-action="perfil-tab" data-tab="${id}" data-mobile="1"><span class="ui-list-leading" style="display:grid;place-items:center;width:34px;height:34px;border-radius:10px;background:var(--ui-surface-soft);color:var(--ui-muted-strong)">${icon(ic)}</span><span class="ui-list-main"><span class="ui-list-title">${l}</span><span class="ui-list-description">${perfilSummary(id)}</span></span>${icon('chevR')}</button></li>`).join('')}</ul>
        <div class="perfil-panel" id="perfil-panel" role="tabpanel" aria-labelledby="tab-${tab}">
          <button class="ui-button perfil-back" data-variant="ghost" data-action="perfil-back">${icon('arrowL')} Perfil da empresa</button>
          <h2 class="sr-only">${label}</h2>
          <div class="perfil-body">${(PERFIL[tab] || PERFIL.dados)()}</div>
        </div>
      </div>`;
  }
  function perfilSummary(id) {
    const d = S.data;
    return {
      dados: 'Nome, endereço e horário', whatsapp: d.waConnected ? 'Conectado' : 'Não conectado', integracoes: 'Google Agenda conectado', produtos: `${d.assistant.services.length} serviços`,
      assistente: d.iaOn ? 'IA ligada' : 'IA desligada', pagamento: 'Pix e comprovantes', equipe: `${d.team.length} pessoas`, privacidade: 'Dados e LGPD',
      assinatura: { teste: 'Teste grátis até 17/12', pendente: 'Pagamento pendente', ativa: 'Ativa', cancelada: 'Cancelada' }[d.sub],
    }[id];
  }

  const PERFIL = {
    dados() {
      const d = S.data;
      return `<section class="perfil-block"><div class="perfil-block-head"><div><h2>Identificação</h2><p>O horário de atendimento só informa. A IA continua respondendo 24 horas.</p></div></div>
          <div class="form-grid">
            <div class="ui-field"><label class="ui-field-label" for="p-nome">Nome da empresa</label><input class="ui-input" id="p-nome" value="Blessing Treinamentos"></div>
            <div class="ui-field"><label class="ui-field-label" for="p-seg">Ramo</label><input class="ui-input" id="p-seg" value="Consultoria de segurança do trabalho"></div>
            <div class="ui-field"><label class="ui-field-label" for="p-end">Endereço <span class="ui-field-optional">(opcional)</span></label><input class="ui-input" id="p-end" placeholder="Rua, número, cidade"></div>
            <div class="ui-field"><label class="ui-field-label" for="p-tel">Telefone <span class="ui-field-optional">(opcional)</span></label><input class="ui-input" id="p-tel" inputmode="tel" placeholder="(00) 00000-0000"></div>
          </div></section>
        <section class="perfil-block"><div class="perfil-block-head"><div><h2>Horário de atendimento</h2><p>A IA usa para responder "vocês abrem sábado?".</p></div></div>
          <div class="hours">${d.hours.map((h, i) => `<div class="hours-row"><strong style="font-size:13.5px" id="hd-${i}">${h.d}</strong><button class="ui-toggle" role="switch" aria-checked="${h.on}" aria-labelledby="hd-${i}" data-action="hour-toggle" data-i="${i}"></button>
            <div class="times">${h.on ? `<label class="sr-only" for="ha-${i}">Abre</label><input class="ui-input tnum" id="ha-${i}" value="${h.a}"> até <label class="sr-only" for="hb-${i}">Fecha</label><input class="ui-input tnum" id="hb-${i}" value="${h.b}">` : 'Fechado'}</div></div>`).join('')}</div></section>
        <div><button class="ui-button" data-variant="primary" data-action="save-generic">Salvar alterações</button></div>`;
    },
    whatsapp() {
      const d = S.data;
      return d.waConnected
        ? `<section class="perfil-block"><div class="status-big"><span class="status-icon">${icon('whatsapp')}</span><div><strong>WhatsApp conectado</strong><span>Número da empresa · verificado há 4 min</span></div></div>
            <div class="data-rows"><div class="data-row"><div><strong>Mensagens hoje</strong><br><span>Recebidas e respondidas pela IA</span></div><span class="right">${S.data.clients.filter((c) => c.day === 'hoje').reduce((a, c) => a + c.msgs.filter((m) => m[0] !== 'evento').length, 0)}</span></div></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="ui-button" data-action="wa-connect">${icon('refresh')} Reconectar</button><button class="ui-button" data-variant="danger-ghost" data-action="wa-disconnect">Desconectar</button></div></section>`
        : `<section class="perfil-block"><div class="status-big"><span class="status-icon" data-tone="off">${icon('whatsapp')}</span><div><strong>WhatsApp não conectado</strong><span>Conecte o número da empresa para a IA começar a atender.</span></div></div>
            <div><button class="ui-button" data-variant="primary" data-action="wa-connect">${icon('qr')} Conectar WhatsApp</button></div></section>`;
    },
    integracoes() {
      return `<section class="perfil-block"><div class="perfil-block-head"><div class="status-big"><span class="status-icon" style="background:var(--ui-info-soft);color:var(--ui-info-ink)">${icon('calendar')}</span><div><strong>Google Agenda conectado</strong><span>A IA consulta vagas e marca turmas e visitas.</span></div></div><button class="ui-button" data-size="sm" data-action="agenda-sheet">Editar</button></div>
          <div><span class="eyebrow">Serviços e duração</span><div class="data-rows">
            <div class="data-row"><div><strong>Treinamento NR-35</strong><br><span>Turma até 20 pessoas</span></div><span class="right">8 h</span></div>
            <div class="data-row"><div><strong>PGR · visita técnica</strong><br><span>No local do cliente</span></div><span class="right">3 h</span></div></div></div>
          <div><span class="eyebrow">Capacidade</span><div class="data-rows">
            <div class="data-row"><div><strong>Turmas de NR-35</strong><br><span>Por dia</span></div><span class="right">1 turma · 20 vagas</span></div>
            <div class="data-row"><div><strong>Visitas técnicas</strong><br><span>Por dia</span></div><span class="right">2 visitas</span></div></div></div>
          <div><span class="eyebrow">Horário de funcionamento</span><div class="data-rows">
            <div class="data-row"><div><strong>Segunda a sexta</strong></div><span class="right">08:00 às 18:00</span></div>
            <div class="data-row"><div><strong>Sábado</strong></div><span class="right">08:00 às 12:00</span></div></div></div>
          <div><button class="ui-button" data-variant="danger-ghost" data-size="sm" data-action="danger-confirm" data-title="Desconectar o Google Agenda?" data-text="A IA para de consultar vagas e de marcar turmas e visitas. As conversas continuam normalmente." data-ok="Desconectar">Desconectar Google Agenda</button></div></section>`;
    },
    produtos() {
      const s = S.data.assistant.services;
      return `<section class="perfil-block"><div class="perfil-block-head"><div><h2>Produtos e serviços</h2><p>A mesma lista que a IA usa para responder preços.</p></div><button class="ui-button" data-size="sm" data-action="svc-sheet">${icon('plus')} Adicionar</button></div>
        ${s.length ? `<div class="data-rows">${s.map((x) => `<div class="data-row"><div><strong>${esc(x.name)}</strong><br><span>${x.kind === 'fixo' ? esc(x.unit) : 'A IA chama você para orçar'}</span></div><span class="right">${x.kind === 'fixo' ? brl(x.price) : 'Sob consulta'}</span></div>`).join('')}</div>`
          : `<div class="ui-state-card" data-flat><p class="ui-state-description">Nenhum serviço ainda. Cadastre em Meu Assistente para a IA saber o que você vende.</p><div class="ui-state-actions"><a class="ui-button" data-variant="soft" href="#/assistente">Abrir Meu Assistente</a></div></div>`}</section>`;
    },
    assistente() {
      const d = S.data;
      return `<section class="perfil-block">
          <div class="toggle-row"><div class="toggle-row-copy"><strong id="ia-l">IA atendendo no WhatsApp</strong><span>${d.iaOn ? 'Ligada. Responde todo cliente que escrever.' : 'Desligada. Os clientes ficam sem resposta automática.'}</span></div><button class="ui-toggle" role="switch" aria-checked="${d.iaOn}" aria-labelledby="ia-l" data-action="ia-toggle"></button></div>
          <div class="toggle-row"><div class="toggle-row-copy"><strong>Versão publicada</strong><span>${d.version ? `Versão ${d.version}` : 'Ainda não publicado'}</span></div><a class="ui-button" data-size="sm" href="#/assistente">Abrir Meu Assistente</a></div>
        </section>`;
    },
    pagamento() {
      return `<section class="perfil-block"><div class="perfil-block-head"><div><h2>Como seus clientes pagam</h2><p>A IA passa esses dados quando o cliente fecha.</p></div><button class="ui-button" data-size="sm" data-action="pay-sheet">Editar</button></div>
          <div class="data-rows">
            <div class="data-row"><div><strong>Chave Pix</strong><br><span>CNPJ da empresa</span></div><span class="right">final 0001-90</span></div>
            <div class="data-row"><div><strong>Cartão</strong><br><span>Link de pagamento enviado pela IA</span></div><span class="right">até ${S.data.assistant.parcelas}x</span></div>
          </div></section>
        <section class="perfil-block"><div class="toggle-row"><div class="toggle-row-copy"><strong>Comprovantes passam por você</strong><span>A IA pede o comprovante e abre uma pendência. Só você confirma uma venda.</span></div><button class="ui-toggle" role="switch" aria-checked="true" aria-disabled="true" aria-label="Comprovantes passam por você"></button></div></section>`;
    },
    equipe() {
      return `<section class="perfil-block"><div class="perfil-block-head"><div><h2>Equipe</h2><p>Quem pode ver e resolver pelo painel.</p></div><button class="ui-button" data-size="sm" data-action="invite-sheet">${icon('plus')} Convidar</button></div>
        <div>${S.data.team.map((m) => `<div class="member">${av({ name: m.name, tone: m.you ? 1 : 3 })}<div class="member-id"><strong>${esc(m.name)}${m.you ? ' (você)' : ''}</strong><span>${esc(m.perms)}</span></div><span class="ui-badge" ${m.you ? 'data-tone="brand"' : ''}>${esc(m.role)}</span></div>`).join('')}</div></section>`;
    },
    privacidade() {
      return `<section class="perfil-block"><div class="perfil-block-head"><div><h2>Privacidade</h2><p>Os dados das conversas são da sua empresa. Seguimos a LGPD.</p></div></div>
          <div class="toggle-row"><div class="toggle-row-copy"><strong id="pv1">Guardar conversas por 12 meses</strong><span>Depois disso, apagamos automaticamente.</span></div><button class="ui-toggle" role="switch" aria-checked="true" aria-labelledby="pv1" data-action="simple-toggle"></button></div>
          <div class="toggle-row"><div class="toggle-row-copy"><strong id="pv2">Esconder telefones nos relatórios</strong><span>Mostra só os últimos 4 dígitos.</span></div><button class="ui-toggle" role="switch" aria-checked="false" aria-labelledby="pv2" data-action="simple-toggle"></button></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="ui-button" data-action="toast" data-msg="Preparando o arquivo. Avisamos quando ficar pronto.">Baixar dados da empresa</button><button class="ui-button" data-variant="danger-ghost" data-action="danger-confirm" data-title="Apagar conversas antigas?" data-text="Conversas com mais de 12 meses serão apagadas. Não dá para desfazer." data-ok="Apagar conversas">Apagar conversas antigas</button></div></section>`;
    },
    assinatura() {
      const st = S.data.sub;
      const plan = '<div class="data-row"><div><strong>Plano Pulso</strong><br><span>WhatsApp com IA, CRM e painel</span></div><span class="right">R$ 197,00 por mês</span></div>';
      let body;
      if (st === 'teste') body = `<div class="status-big"><span class="status-icon" style="background:var(--ui-brand-soft);color:var(--ui-brand-ink)">${icon('clock')}</span><div><strong>Teste grátis até 17/12</strong><span>Faltam 7 dias. Nada é cobrado até lá.</span></div></div>
          <div class="progress" aria-hidden="true"><i style="width:4%"></i></div>
          <div class="data-rows">${plan}</div>
          <div><button class="ui-button" data-variant="primary" data-action="sub-state" data-state="pendente">${icon('qr')} Assinar com Pix</button></div>`;
      else if (st === 'pendente') body = `<div class="status-big"><span class="status-icon" data-tone="warning">${icon('clock')}</span><div><strong>Pagamento pendente</strong><span>Pague o Pix abaixo. A confirmação chega em segundos.</span></div></div>
          <div class="pix">${qrSVG('pulso-assinatura')}<div style="display:grid;gap:10px;min-width:0"><span class="eyebrow">Pix copia e cola</span><div class="pix-code">00020126580014BR.GOV.BCB.PIX0136pulso-exemplo-cobranca-assinatura5204000053039865406197.005802BR5905PULSO6005SANTOS62070503***6304A1B2</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="ui-button" data-action="copy-pix">${icon('copy')} Copiar código</button><button class="ui-button" data-variant="soft" data-action="sub-paid">Já paguei</button></div>
            <span class="ui-field-hint" style="display:flex;gap:8px;align-items:center"><span class="attn-dot" aria-hidden="true"></span>Aguardando o pagamento · R$ 197,00</span></div></div>`;
      else if (st === 'ativa') body = `<div class="status-big"><span class="status-icon">${icon('check')}</span><div><strong>Assinatura ativa</strong><span>Próxima cobrança em 10/01/2027, por Pix.</span></div></div>
          <div class="data-rows">${plan}<div class="data-row"><div><strong>Último pagamento</strong><br><span>10/12/2026 · Pix</span></div><span class="right">R$ 197,00</span></div></div>
          <div><button class="ui-button" data-variant="danger-ghost" data-action="danger-confirm" data-title="Cancelar a assinatura?" data-text="Você continua com acesso até 10/01/2027. Depois disso, a IA para de atender." data-ok="Cancelar assinatura" data-then="sub-cancel">Cancelar assinatura</button></div>`;
      else body = `<div class="status-big"><span class="status-icon" data-tone="off">${icon('x')}</span><div><strong>Assinatura cancelada</strong><span>Acesso até 10/01/2027. Depois, a IA para de atender.</span></div></div>
          <div class="data-rows">${plan}</div><div><button class="ui-button" data-variant="primary" data-action="sub-state" data-state="pendente">Reativar com Pix</button></div>`;
      return `<section class="perfil-block"><div class="perfil-block-head"><div><h2>Assinatura</h2><p>Pagamento mensal por Pix.</p></div></div>${body}</section>`;
    },
  };

  /* =================================================================
   * Página: Notificações
   * ================================================================= */
  function pageNotificacoes() {
    return `<div class="ui-page-head"><div class="ui-page-copy"><h1 class="ui-page-title">Ativar notificações</h1><p class="ui-page-description">Receba um aviso no celular quando um cliente esperar por você.</p></div></div>
      <div class="notif-layout">
        <section class="perfil-block"><div class="perfil-block-head"><div><h2>No iPhone</h2><p>O iPhone só avisa se o painel estiver na Tela de Início.</p></div>${icon('phone')}</div>
          <ol class="steps-numbered">
            <li><span>Abra o painel no <strong>Safari</strong>.</span></li>
            <li><span>Toque em <strong>Compartilhar</strong> ${icon('share')}</span></li>
            <li><span>Escolha <strong>Adicionar à Tela de Início</strong> ${icon('squarePlus')}</span></li>
            <li><span>Abra a Pulso pela Tela de Início e toque em <strong>Ativar notificações</strong>.</span></li>
          </ol></section>
        <section class="perfil-block"><div class="perfil-block-head"><div><h2>Android e computador</h2><p>Funciona direto no navegador.</p></div>${icon('bell')}</div>
          <div id="notif-state">${S.notif ? `<div class="status-big"><span class="status-icon">${icon('check')}</span><div><strong>Notificações ativadas</strong><span>Avisamos quando alguém esperar por você.</span></div></div>` : `<button class="ui-button" data-variant="primary" data-action="enable-notif">${icon('bell')} Ativar notificações</button>`}</div>
          <span class="eyebrow" style="margin-top:6px">Como chega</span>
          <div class="lock-bg"><button class="notif-preview" data-action="notif-open"><img src="assets/pulso-mark.svg" alt=""><div><small><span>Pulso</span><span>agora</span></small><strong>Marcos Andrade está esperando você</strong><span>Orçamento do PGR para 40 funcionários</span></div></button></div>
          <span class="ui-field-hint">Toque no aviso para ver: o painel abre direto no cliente.</span>
        </section>
      </div>`;
  }

  /* =================================================================
   * Estados: carregando, erro, sem permissão
   * ================================================================= */
  const sk = (w, h, extra = '') => `<span class="ui-skeleton" style="width:${w};height:${h}px;${extra}"></span>`;
  function skeleton(page) {
    if (page === 'hoje') {
      const rows = (k) => `<div class="ui-list" style="padding:6px 0">${Array.from({ length: k }, () => `<div class="ui-list-row need-row">${sk('34px', 34, 'border-radius:50%')}<div class="ui-list-main" style="gap:7px">${sk('55%', 13)}${sk('80%', 12)}${sk('30%', 10)}</div>${sk('68px', 30)}</div>`).join('')}</div>`;
      return `<div class="today-hero" aria-busy="true" aria-label="Carregando">${sk('150px', 13)}${sk('min(560px,90%)', 32, 'margin-top:6px')}${sk('min(360px,70%)', 14)}</div>
        <div class="ui-section-head">${sk('220px', 16)}</div><div class="needs-grid" style="margin-bottom:28px">${rows(2)}${rows(1)}${rows(1)}</div>
        <div class="ui-section-head">${sk('160px', 16)}${sk('200px', 34)}</div>
        <div class="metrics">${Array.from({ length: 5 }, () => `<div class="ui-metric">${sk('60%', 12)}${sk('50%', 30)}${sk('75%', 11)}</div>`).join('')}</div>`;
    }
    if (page === 'conversas' || page === 'pendencias') {
      return `<div class="ui-page-head">${sk('180px', 28)}${sk('220px', 38)}</div>
        <div class="inbox" aria-busy="true"><div class="inbox-pane inbox-list"><div class="list-tools">${sk('100%', 40)}${sk('80%', 30)}</div>${Array.from({ length: 6 }, () => `<div class="convo-item">${sk('34px', 34, 'border-radius:50%')}<div style="display:grid;gap:7px">${sk('70%', 13)}${sk('90%', 11)}${sk('45%', 18)}</div></div>`).join('')}</div>
        <div class="inbox-pane inbox-chat"><div class="chat-head">${sk('34px', 34, 'border-radius:50%')}${sk('180px', 14)}</div><div style="padding:14px">${sk('100%', 52)}</div><div style="display:grid;gap:12px;padding:12px 24px">${sk('55%', 44, 'border-radius:14px')}${sk('62%', 60, 'border-radius:14px;justify-self:end')}${sk('40%', 44, 'border-radius:14px')}${sk('58%', 44, 'border-radius:14px;justify-self:end')}</div></div>
        <div class="inbox-pane inbox-details"><div style="padding:18px;display:grid;gap:14px">${sk('52px', 52, 'border-radius:50%')}${sk('70%', 16)}${sk('40%', 20)}${sk('100%', 60)}</div></div></div>`;
    }
    if (page === 'crm') {
      return `<div class="ui-page-head">${sk('120px', 28)}${sk('300px', 40)}</div><div class="crm-board" aria-busy="true">${STAGES.slice(0, 6).map(() => `<div class="crm-col" style="padding:12px;gap:10px">${sk('60%', 14)}${Array.from({ length: 2 }, () => `<div class="crm-card" style="gap:10px">${sk('70%', 13)}${sk('90%', 12)}${sk('40%', 12)}</div>`).join('')}</div>`).join('')}</div>`;
    }
    return `<div class="ui-page-head">${sk('240px', 28)}</div><div style="display:grid;gap:14px" aria-busy="true">${Array.from({ length: 3 }, () => `<div class="perfil-block">${sk('35%', 16)}${sk('100%', 42)}${sk('100%', 42)}</div>`).join('')}</div>`;
  }
  const errorState = () => `<div class="ui-state-card" data-tone="error" role="alert">${illus('error')}<h1 class="ui-state-title">Não conseguimos carregar esta tela</h1><p class="ui-state-description">A conexão caiu no meio do caminho. Seus dados estão seguros e a IA continua atendendo.</p><div class="ui-state-actions"><button class="ui-button" data-variant="primary" data-action="retry">${icon('refresh')} Tentar de novo</button></div></div>`;
  const deniedState = () => `<div class="ui-state-card" data-tone="lock">${illus('lock')}<h1 class="ui-state-title">Você não tem acesso a esta área</h1><p class="ui-state-description">Peça ao dono da conta para liberar em Perfil da empresa › Equipe.</p><div class="ui-state-actions"><a class="ui-button" href="#/hoje">Voltar para Hoje</a></div></div>`;

  /* =================================================================
   * Render principal
   * ================================================================= */
  const PAGES = { hoje: pageHoje, conversas: pageConversas, pendencias: pagePendencias, crm: pageCRM, assistente: pageAssistente, perfil: pagePerfil, notificacoes: pageNotificacoes };
  const TITLES = { hoje: 'Hoje', conversas: 'Conversas', pendencias: 'Pendências', crm: 'CRM', assistente: 'Meu Assistente', perfil: 'Perfil da empresa', notificacoes: 'Ativar notificações' };

  function renderMain() {
    const main = $('#main'); if (!main) return;
    const keep = new Map();
    $$('[data-scroll-key]', main).forEach((el) => keep.set(el.dataset.scrollKey, [el.scrollLeft, el.scrollTop]));
    const chatAtBottom = (() => { const c = $('#chat-scroll'); return !c || c.scrollHeight - c.scrollTop - c.clientHeight < 40; })();
    const r = S.route, entering = S.enter;
    let html;
    if (S.view === 'loading') html = skeleton(r.page);
    else if (S.view === 'error') html = errorState();
    else if (S.view === 'denied') html = deniedState();
    else html = (PAGES[r.page] || PAGES.hoje)();
    main.innerHTML = `<div class="ui-page" ${entering ? 'data-enter' : ''} data-page="${r.page}">${html}</div>`;
    $$('[data-scroll-key]', main).forEach((el) => { const k = keep.get(el.dataset.scrollKey); if (k) { el.scrollLeft = k[0]; el.scrollTop = k[1]; } });
    const chat = $('#chat-scroll');
    if (chat && (entering || chatAtBottom || S.scrollChat)) chat.scrollTop = chat.scrollHeight;
    S.scrollChat = false;
    const ivs = $('#iv-scroll'); if (ivs && (entering || r.page === 'assistente')) { ivs.scrollTop = ivs.scrollHeight; S.iv.msgs.forEach((m) => { m.isNew = false; }); }
    if (S.view === 'ok') {
      if (entering && !S.countFromLast) S.counters = {};
      runCounters(entering && !S.countFromLast);
      S.countFromLast = false;
      if (r.page === 'crm' && S.crm.focus) {
        const n = $(`[data-card="${S.crm.focus}"]`);
        if (n) { n.scrollIntoView({ block: 'center', inline: 'center', behavior: reduced() ? 'auto' : 'smooth' }); setTimeout(() => markMoved(n, { manual: true }), 300); n.classList.add('is-won'); setTimeout(() => n.classList.remove('is-won'), 1800); }
        S.crm.focus = null;
      }
    }
    S.enter = false;
    if (S.milestoneCelebrate) { S.milestoneCelebrate = false; const m = $('.milestone'); if (m) { const r = m.getBoundingClientRect(); setTimeout(() => celebrate({ x: r.left + 40, y: r.top + 30 }), 250); } }
  }

  const FMT = { int: (n) => String(Math.round(n)), pct: (n) => pctFmt(n), brl: (n) => brl(n) };
  function runCounters(entering) {
    $$('[data-count]').forEach((el) => {
      const to = +el.dataset.count, fmt = el.dataset.fmt, key = el.dataset.key;
      const from = S.counters[key] ?? 0;
      S.counters[key] = to;
      if (reduced() || from === to) { el.textContent = FMT[fmt](to); return; }
      const t0 = performance.now(), dur = entering ? 900 : 650;
      const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = FMT[fmt](from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
      el.textContent = FMT[fmt](from);
      requestAnimationFrame(step);
      if (!entering && to > from) { const m = el.closest('.ui-metric'); if (m) { m.classList.remove('metric-flash'); void m.offsetWidth; m.classList.add('metric-flash'); } }
    });
  }

  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const [page = 'hoje', param = null] = h.split('/');
    return { page: page || 'hoje', param };
  }
  function go(hash) { if (location.hash === hash) onRoute(); else location.hash = hash; }

  function onRoute() {
    const r = parseRoute();
    closePopover();
    if (r.page === 'demo') { history.replaceState(null, '', '#/hoje'); S.route = { page: 'hoje', param: null }; startDemo(); return; }
    if (!PAGES[r.page]) r.page = 'hoje';
    if (!pageAllowed(r.page)) { history.replaceState(null, '', `#/${S.route.page}`); toast('Essa parte libera durante o tour. Siga o passo destacado.', { tone: 'brand' }); return; }
    const changed = r.page !== S.route.page;
    S.route = r; S.enter = true;
    if (r.page === 'conversas' && r.param && client(r.param)) { S.inbox.selected = r.param; S.inbox.pane = 'chat'; }
    else if (r.page === 'conversas' && changed) S.inbox.pane = 'list';
    if (r.page === 'crm' && r.param) { S.crm.focus = r.param; const c = client(r.param); if (c) S.crm.mobileStage = c.stage; }
    if (r.page === 'perfil') { const t = r.param && PERFIL_TABS.find((x) => x[0] === r.param); if (t) { S.perfil.tab = t[0]; S.perfil.mobileOpen = true; } else if (changed) S.perfil.mobileOpen = false; }
    if (r.page === 'assistente' && r.param === 'testar') S.asst.tab = 'testar';
    if (S.view !== 'loading') S.view = 'ok';
    document.title = `${TITLES[r.page]} · Pulso`;
    renderShell(); renderMain();
    if (changed) { window.scrollTo({ top: 0 }); const m = $('#main'); m && m.focus({ preventScroll: true }); }
  }

  /* =================================================================
   * Camadas: um só pop-up para tudo (foco preso, Esc fecha)
   * ================================================================= */
  const layers = [];
  const focusables = (root) => $$('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])', root).filter((el) => visible(el));
  function openLayer(inner, opts = {}) {
    const el = document.createElement('div');
    el.className = 'layer';
    el.innerHTML = `<div class="layer-backdrop" data-close></div>${inner}`;
    document.body.appendChild(el);
    const box = el.querySelector('.modal');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    if (opts.label) box.setAttribute('aria-label', opts.label);
    const L = { el, box, onClose: opts.onClose, prev: document.activeElement };
    layers.push(L);
    el.addEventListener('mousedown', (e) => { if (e.target.hasAttribute('data-close')) closeLayer(L); });
    requestAnimationFrame(() => { const f = box.querySelector('[autofocus]') || focusables(box)[0] || box; f.focus(); });
    return L;
  }
  function closeLayer(L = layers[layers.length - 1]) {
    if (!L) return;
    const i = layers.indexOf(L); if (i < 0) return;
    layers.splice(i, 1);
    L.el.classList.add('is-leaving');
    setTimeout(() => L.el.remove(), reduced() ? 0 : 190);
    if (L.onClose) L.onClose();
    if (L.prev && document.contains(L.prev)) L.prev.focus({ preventScroll: true });
  }
  /* Pop-up: o único padrão de camada. Ícone com a cor do assunto, brilho no
   * topo, corpo com entrada escalonada, rodapé fixo com a ação principal.
   * No celular sobe de baixo. Passos e sucesso trocam o corpo no lugar. */
  let modalSeq = 0;
  const stepsBar = (cur, total) => Array.from({ length: total }, (_, i) => `<i ${i < cur ? 'data-on' : ''}></i>`).join('');
  function staggerIn(box) { $$('.modal-body > *', box).forEach((el, i) => el.style.setProperty('--i', i)); }
  function openModal({ title, sub, icon: ic, tone = 'brand', body, foot = '', size = 'md', label, onClose, bodyId, footId, steps }) {
    const id = `md-${++modalSeq}`;
    const L = openLayer(`<div class="modal" data-size="${size}" data-tone="${tone}" tabindex="-1" aria-labelledby="${id}">
        <div class="modal-glow" aria-hidden="true"></div>
        <div class="modal-head">
          ${ic ? `<span class="modal-icon" data-tone="${tone}" aria-hidden="true">${icon(ic)}</span>` : ''}
          <div class="modal-titles"><h2 id="${id}">${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
          <button class="icon-button modal-close" data-action="close-layer" aria-label="Fechar">${icon('x')}</button>
        </div>
        ${steps ? `<div class="modal-steps" aria-hidden="true">${stepsBar(steps[0], steps[1])}</div>` : ''}
        <div class="modal-body" ${bodyId ? `id="${bodyId}"` : ''}>${body}</div>
        ${foot !== null ? `<div class="modal-foot" ${footId ? `id="${footId}"` : ''}>${foot}</div>` : ''}
      </div>`, { label, onClose });
    staggerIn(L.box);
    return L;
  }
  function swapModal(L, { body, foot, steps, title, sub }) {
    if (!L) return;
    const b = L.box.querySelector('.modal-body');
    b.classList.remove('is-swapping'); void b.offsetWidth;
    b.innerHTML = body; b.classList.add('is-swapping'); b.scrollTop = 0; staggerIn(L.box);
    if (foot !== undefined) { const f = L.box.querySelector('.modal-foot'); if (f) f.innerHTML = foot; }
    if (steps) { const s = L.box.querySelector('.modal-steps'); if (s) s.innerHTML = stepsBar(steps[0], steps[1]); }
    if (title) L.box.querySelector('.modal-titles h2').textContent = title;
    if (sub !== undefined) { const p = L.box.querySelector('.modal-titles p'); if (p) p.textContent = sub; }
    const f = L.box.querySelector('.modal-foot [data-variant="primary"], .modal-foot [data-variant="success"]') || focusables(L.box)[0];
    if (f) f.focus();
  }
  function successHTML(title, text, list = []) {
    return `<div class="success-step" role="status"><span class="success-mark">${doneCheck()}</span><h3>${esc(title)}</h3><p>${esc(text)}</p>${list.length ? `<div class="success-list">${list.map((l) => `<span>${icon('check')}${esc(l)}</span>`).join('')}</div>` : ''}</div>`;
  }
  function successInModal(L, title, text, { list = [], extra = '', steps } = {}) {
    if (!L) return;
    swapModal(L, { body: successHTML(title, text, list), foot: `${extra}<button class="ui-button" data-variant="primary" data-action="close-layer">Fechar</button>`, steps });
    const r = L.box.getBoundingClientRect(); celebrate({ x: r.left + r.width / 2, y: r.top + 150 });
  }
  const topLayer = () => layers[layers.length - 1];
  function confirmDialog({ title, text, ok, variant = 'danger', icon: ic = 'alert', tone = 'danger', onOk }) {
    const L = openModal({
      size: 'sm', icon: ic, tone, title, body: `<p class="lead">${esc(text)}</p>`,
      foot: `<button class="ui-button" data-variant="ghost" data-action="close-layer" autofocus>Cancelar</button><button class="ui-button" data-variant="${variant}" data-action="confirm-ok">${esc(ok)}</button>`,
    });
    L.onOk = onOk;
    return L;
  }

  /* popover (menu do perfil, menu do protótipo, ações do card) */
  let pop = null;
  function openPopover(trigger, html, place = 'below-end') {
    closePopover();
    const el = document.createElement('div');
    el.className = 'popover'; el.setAttribute('role', 'menu'); el.innerHTML = html;
    document.body.appendChild(el);
    const r = trigger.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    let left = place.endsWith('end') ? r.right - w : r.left;
    let top = place.startsWith('above') ? r.top - h - 8 : r.bottom + 6;
    left = Math.max(8, Math.min(left, innerWidth - w - 8)); top = Math.max(8, Math.min(top, innerHeight - h - 8));
    Object.assign(el.style, { left: left + 'px', top: top + 'px', position: 'fixed' });
    if (place.startsWith('above')) el.style.transformOrigin = 'bottom left';
    trigger.setAttribute('aria-expanded', 'true');
    pop = { el, trigger };
    const f = focusables(el)[0]; f && f.focus();
  }
  function closePopover() {
    if (!pop) return;
    pop.trigger.setAttribute('aria-expanded', 'false');
    pop.el.remove(); pop = null;
  }

  /* toast */
  function toast(msg, opts = {}) {
    const region = $('#toasts'); if (!region) return;
    const t = document.createElement('div');
    t.className = 'ui-toast'; if (opts.tone) t.dataset.tone = opts.tone;
    t.innerHTML = `${opts.tone === 'success' ? icon('check') : ''}<span>${esc(msg)}</span>${opts.action ? `<button type="button">${esc(opts.action)}</button>` : ''}`;
    if (opts.action) t.querySelector('button').addEventListener('click', () => { opts.onAction(); t.remove(); });
    region.appendChild(t);
    while (region.children.length > 3) region.firstChild.remove();
    setTimeout(() => { t.classList.add('is-leaving'); setTimeout(() => t.remove(), 220); }, opts.ms || 3600);
  }

  /* confete discreto */
  function confetti(origin) {
    if (reduced()) return;
    const box = document.createElement('div'); box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
    const colors = ['#6e58a8', '#8b74cb', '#5b4794', '#c9bfe6', '#efeafb', '#e3a744'];
    const ox = origin ? origin.x : innerWidth / 2, oy = origin ? origin.y : innerHeight * 0.32;
    for (let i = 0; i < 34; i++) {
      const p = document.createElement('i');
      p.style.left = ox + 'px'; p.style.top = oy + 'px'; p.style.background = colors[i % colors.length];
      box.appendChild(p);
      const a = (Math.random() * Math.PI) + Math.PI, v = 120 + Math.random() * 180;
      const dx = Math.cos(a) * v, dy = Math.sin(a) * v;
      p.animate([
        { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
        { transform: `translate(${dx}px, ${dy}px) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${dx * 1.3}px, ${dy + 260}px) rotate(${Math.random() * 720}deg)`, opacity: 0 },
      ], { duration: 1200 + Math.random() * 500, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 1900);
  }
  const celebrate = (o) => confetti(o);

  /* =================================================================
   * Primeiros passos, tour e conta nova
   * ================================================================= */
  function completeStep(id, opts = {}) {
    const ob = S.data.onboarding; if (ob[id]) return;
    ob[id] = true; S.justDone = id;
    renderShell();
    setTimeout(() => { S.justDone = null; }, 600);
    const s = STEPS.find((x) => x.id === id);
    const all = stepsDone() === STEPS.length;
    const touring = S.tour && S.tour.active;
    if (!opts.quiet && !touring) celebrate();
    if (!touring) toast(all ? 'Primeiros passos concluídos. Seu vendedor está no ar!' : `Conquista: ${s.label.toLowerCase()}.`, { tone: 'brand' });
    if (S.route.page === 'hoje') renderMain();
  }

  /* =================================================================
   * Tour na prática: o dono faz cada passo e o painel vai sendo liberado.
   * Só as configurações essenciais. Cada passo diz onde tocar (guide),
   * quando está feito (done) e o que libera (opens). Um véu com recorte
   * destaca o alvo, sem bloquear o clique; o cartão guia acompanha.
   * ================================================================= */
  const vis = (sel, root = document) => $$(sel, root).find(visible) || null;
  const topModal = () => { const L = topLayer(); return L ? L.box : null; };
  const inModal = (sel) => { const m = topModal(); return m ? vis(sel, m) : null; };
  const navEl = (id) => vis(`.app-sidebar [data-tour="nav-${id}"]`) || vis(`.mobile-navigation [data-tour="nav-${id}"]`) || (id === 'perfil' ? vis('.mobile-navigation [data-tour="nav-mais"]') : null);
  const closeHint = () => { const m = topModal(); return m ? { el: vis('.modal-foot [data-action="close-layer"]', m) || vis('[data-action="close-layer"]', m), text: 'Feche este aviso para seguir.' } : null; };
  const toPage = (page, id, label) => (S.route.page === page ? null : { el: inModal(`[data-tour="more-${id}"]`) || navEl(id), text: `Abra ${label}.` });

  const PRACTICE = [
    { id: 'intro' },
    {
      id: 'abrir', title: 'Abra o Meu Assistente', opens: ['assistente'], label: 'Meu Assistente',
      guide: () => ({ el: navEl('assistente'), text: 'É aqui que a sua vendedora aprende sobre a empresa e onde você testa as respostas.' }),
      done: () => S.route.page === 'assistente',
    },
    {
      id: 'empresa', title: 'Conte sobre a empresa',
      guide: () => {
        const go = toPage('assistente', 'assistente', 'o Meu Assistente'); if (go) return go;
        const n = ['empresa', 'servicos'].filter((k) => S.iv.done[k]).length;
        return { el: vis('.interview'), text: 'Responda as duas primeiras perguntas da Joy: o que a empresa faz e o que vocês vendem. Se tiver site, pode colar o link na conversa.', meta: `${n} de 2 respostas`, helper: S.iv.busy || S.iv.step > 1 ? null : 'Usar resposta de exemplo' };
      },
      done: () => S.iv.done.empresa && S.iv.done.servicos,
    },
    {
      id: 'testar', title: 'Teste como um cliente',
      guide: () => {
        const go = toPage('assistente', 'assistente', 'o Meu Assistente'); if (go) return go;
        const wa = vis('.wa');
        return wa ? { el: wa, text: 'Toque numa pergunta pronta ou escreva, como se fosse um cliente. A Joy responde com o que você acabou de contar.', meta: `${Math.min(S.asst.tested, 3)} de 3 perguntas` }
          : { el: vis('.iv-tabs [data-tab="testar"]'), text: 'Abra a aba Testar.' };
      },
      done: () => S.asst.tested >= 3,
    },
    {
      id: 'publicar', title: 'Publique a sua vendedora',
      guide: () => {
        const b = inModal('[data-action="do-publish"]'); if (b) return { el: b, text: 'Confira o resumo e toque em Publicar versão 1.' };
        const go = toPage('assistente', 'assistente', 'o Meu Assistente'); if (go) return go;
        return { el: vis('.ui-page-actions [data-action="publish-sheet"]'), text: 'Gostou das respostas? Publique. É o que passa a valer no WhatsApp.' };
      },
      done: () => S.data.version >= 1,
    },
    {
      id: 'whatsapp', title: 'Conecte o WhatsApp', opens: ['perfil'], label: 'Perfil da empresa',
      guide: () => {
        const mp = inModal('[data-tour="more-perfil"]'); if (mp) return { el: mp, text: 'Toque em Perfil da empresa.' };
        if (inModal('.spinner')) return { el: inModal('.success-step'), text: 'Conectando ao número da empresa…', wait: true };
        const sc = inModal('[data-action="wa-scanned"]'); if (sc) return { el: sc, text: 'No celular da empresa, escaneie o código e toque em Já escaneei.' };
        if (topModal()) return closeHint();
        if (S.route.page === 'perfil') {
          const c = vis('[data-action="wa-connect"]'); if (c) return { el: c, text: 'Toque em Conectar WhatsApp.' };
          return { el: vis('.perfil-tabs [data-tab="whatsapp"]') || vis('.perfil-sectionlist [data-tab="whatsapp"]'), text: 'Abra a seção WhatsApp.' };
        }
        return { el: navEl('perfil'), text: 'O Perfil da empresa acabou de ser liberado. Abra para conectar o WhatsApp.' };
      },
      done: () => S.data.waConnected,
    },
    {
      id: 'ia', title: 'Ligue a IA',
      guide: () => {
        const on = inModal('[data-action="do-ia-on"]') || inModal('[data-action="ia-on-from-wa"]');
        if (on) return { el: on, text: on.dataset.action === 'do-ia-on' ? 'Tudo pronto. Toque em Ligar a IA.' : 'WhatsApp conectado! Agora toque em Ligar a IA.' };
        const mp = inModal('[data-tour="more-perfil"]'); if (mp) return { el: mp, text: 'Toque em Perfil da empresa.' };
        if (topModal()) return closeHint();
        if (S.route.page === 'perfil') {
          const t = vis('[data-action="ia-toggle"]'); if (t) return { el: t, text: 'Ligue a chave "IA atendendo no WhatsApp".' };
          return { el: vis('.perfil-tabs [data-tab="assistente"]') || vis('.perfil-sectionlist [data-tab="assistente"]'), text: 'Abra a seção Meu Assistente.' };
        }
        return { el: navEl('perfil'), text: 'Abra o Perfil da empresa.' };
      },
      done: () => S.data.iaOn,
    },
    {
      id: 'conversa', title: 'Veja a primeira conversa', opens: ['conversas', 'pendencias', 'crm'], label: 'Atendimento e CRM',
      guide: () => {
        if (!S.data.clients.length) return topModal() ? closeHint() : { el: null, text: 'A IA já está atendendo. Assim que um cliente escrever, a conversa aparece aqui.', wait: true };
        if (topModal()) return closeHint();
        return { el: navEl('atendimento'), text: 'Chegou a primeira conversa! Abra o Atendimento para ver a IA em ação.' };
      },
      done: () => S.route.page === 'conversas' && S.data.clients.length > 0,
    },
  ];
  const PRACTICE_STEPS = PRACTICE.length - 1;

  /* o que pode ser aberto enquanto o tour não termina */
  function pageAllowed(page) {
    const T = S.tour;
    if (!T || !T.active) return true;
    const open = ['hoje', 'notificacoes'];
    PRACTICE.slice(0, T.i + 1).forEach((s) => { if (s.opens) open.push(...s.opens); });
    return open.includes(page);
  }

  function startPractice() {
    endPractice(true);
    S.tour = { active: true, i: 0, key: null, busy: false };
    const spot = document.createElement('div'); spot.className = 'tour-spot'; spot.dataset.full = '';
    const coach = document.createElement('section'); coach.className = 'coach'; coach.setAttribute('role', 'dialog'); coach.setAttribute('aria-live', 'polite'); coach.setAttribute('aria-label', 'Tour na prática');
    document.body.append(spot, coach);
    S.tour.spot = spot; S.tour.coach = coach;
    S.tour.timer = setInterval(tourTick, 160);
    renderShell(); tourTick();
  }
  function endPractice(silent) {
    const T = S.tour; if (!T) return;
    clearInterval(T.timer);
    if (T.spot) T.spot.remove(); if (T.coach) T.coach.remove();
    S.tour = silent ? null : { active: false, done: true };
    renderShell();
  }

  function coachHTML(step, g) {
    if (step.id === 'intro') {
      return `<span class="coach-step">Tour na prática</span>
        <h2>Vamos colocar sua vendedora no ar</h2>
        <p>São ${PRACTICE_STEPS} passos curtos. Você faz cada um, eu mostro onde. No fim, o painel inteiro fica liberado.</p>
        <ol class="coach-list">${PRACTICE.slice(1).map((s) => `<li>${icon('lock')}${esc(s.title)}</li>`).join('')}</ol>
        <button class="ui-button" data-variant="primary" data-size="lg" data-block data-action="coach-start">Começar ${icon('arrowR')}</button>`;
    }
    const i = S.tour.i;
    return `<div class="coach-top"><span class="coach-step">Passo ${i} de ${PRACTICE_STEPS}</span><span class="coach-progress" aria-hidden="true">${stepsBar(i - 1, PRACTICE_STEPS)}</span></div>
      <h2>${esc(step.title)}</h2>
      <p>${esc(g.text)}</p>
      ${g.meta ? `<p class="coach-meta">${esc(g.meta)}</p>` : ''}
      ${g.helper ? `<button class="ui-button" data-variant="soft" data-size="sm" data-action="coach-help">${icon('sparkle')} ${esc(g.helper)}</button>` : ''}
      <div class="coach-foot"><span class="coach-wait"><span class="live-pulse" aria-hidden="true"></span>${g.wait ? 'Aguardando…' : 'Sua vez'}</span>${(PRACTICE[i + 1] && PRACTICE[i + 1].label) ? `<span class="coach-unlock">${icon('lock')} Depois libera: ${esc(PRACTICE[i + 1].label)}</span>` : ''}</div>`;
  }

  function tourTick() {
    const T = S.tour; if (!T || !T.active || T.busy) return;
    const step = PRACTICE[T.i];
    if (step.done && step.done()) { tourStepDone(); return; }
    const g = step.guide ? (step.guide() || { el: null, text: '' }) : { el: null, text: '' };
    const key = `${T.i}|${g.text}|${g.meta || ''}|${g.helper || ''}|${g.wait ? 1 : 0}`;
    if (key !== T.key) {
      T.key = key;
      T.coach.innerHTML = coachHTML(step, g);
      T.coach.classList.remove('is-swap'); void T.coach.offsetWidth; T.coach.classList.add('is-swap');
      T.coach.dataset.intro = step.id === 'intro' ? 'true' : 'false';
      if (g.el && g.el !== T.lastEl) { g.el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); }
      T.lastEl = g.el;
    }
    placeTour(step.id === 'intro' ? 'full' : g.el);
  }

  function placeTour(el) {
    const T = S.tour, spot = T.spot, coach = T.coach, pad = 6, mobile = isMobile();
    if (el === 'full') {
      spot.dataset.full = ''; spot.removeAttribute('data-off');
      Object.assign(spot.style, { top: innerHeight / 2 + 'px', left: innerWidth / 2 + 'px', width: '0px', height: '0px' });
      coach.dataset.dock = 'center'; coach.style.left = ''; coach.style.top = '';
      return;
    }
    delete spot.dataset.full;
    if (!el) { spot.dataset.off = ''; coach.dataset.dock = mobile ? 'bottom' : 'corner'; coach.style.left = ''; coach.style.top = ''; return; }
    spot.removeAttribute('data-off');
    const r = el.getBoundingClientRect();
    Object.assign(spot.style, { top: r.top - pad + 'px', left: r.left - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    if (mobile) { coach.dataset.dock = r.top + r.height / 2 > innerHeight / 2 ? 'top' : 'bottom'; coach.style.left = ''; coach.style.top = ''; return; }
    coach.dataset.dock = 'float';
    const cw = coach.offsetWidth, ch = coach.offsetHeight, gap = 16;
    const spots = [
      [r.right + gap, r.top], [r.left - cw - gap, r.top],
      [r.left, r.bottom + gap], [r.left, r.top - ch - gap],
    ];
    const fits = ([x, y]) => x >= 12 && y >= 12 && x + cw <= innerWidth - 12 && y + ch <= innerHeight - 12;
    let [x, y] = spots.find(fits) || [innerWidth - cw - 20, innerHeight - ch - 20];
    x = Math.max(12, Math.min(x, innerWidth - cw - 12)); y = Math.max(12, Math.min(y, innerHeight - ch - 12));
    coach.style.left = x + 'px'; coach.style.top = y + 'px';
  }

  async function tourStepDone() {
    const T = S.tour; T.busy = true;
    const next = PRACTICE[T.i + 1];
    T.coach.innerHTML = `<div class="coach-done" role="status">${doneCheck()}<strong>Feito!</strong>${next && next.label ? `<span>${icon('check')} Liberado: ${esc(next.label)}</span>` : ''}</div>`;
    T.coach.classList.remove('is-swap'); void T.coach.offsetWidth; T.coach.classList.add('is-swap');
    await wait(reduced() ? 400 : 1000);
    if (!S.tour || S.tour !== T) return;
    T.i += 1; T.key = null;
    if (T.i >= PRACTICE.length) { finishPractice(); return; }
    if (PRACTICE[T.i].opens) { S.justUnlocked = PRACTICE[T.i].opens; renderShell(); setTimeout(() => { S.justUnlocked = null; }, 1400); }
    T.busy = false; tourTick();
  }

  function finishPractice() {
    const all = ['assistente', 'perfil', 'conversas', 'crm'];
    endPractice(false);
    S.justUnlocked = all; renderShell(); setTimeout(() => { S.justUnlocked = null; }, 1600);
    openModal({
      size: 'sm', icon: 'award', tone: 'success', title: 'Painel liberado', sub: 'Você colocou sua vendedora no ar.',
      body: successHTML('Tudo pronto', 'Agora é com ela. Quando precisar de você, ela avisa aqui e no celular.', ['A Joy aprendeu sobre a empresa', 'Você testou 3 perguntas', 'Versão 1 publicada', 'WhatsApp conectado e IA ligada']),
      foot: '<a class="ui-button" data-variant="ghost" href="#/assistente" data-action="close-layer">Completar a entrevista</a><button class="ui-button" data-variant="primary" data-action="close-layer">Explorar o painel</button>',
    });
    celebrate();
  }

  function switchAccount(kind) {
    if (S.tour && S.tour.active && kind !== 'nova') endPractice(true);
    S.data = seed(kind);
    if (S.iv && S.iv.rec) clearInterval(S.iv.rec.timer);
    S.iv = ivSeed(kind);
    S.milestoneSeen = null; S.milestoneDismissed = null;
    S.asst.tested = 0; S.asst.sim = []; S.inbox.selected = kind === 'nova' ? null : 'marcos';
    S.crm.mobileStage = 'aguard-orcamento'; S.period = 'hoje';
    if (S.popup) closeLayer(S.popup.layer);
    S.view = 'ok'; S.enter = true;
    renderShell(); go('#/hoje');
  }

  function firstConversation() {
    if (S.data.kind !== 'nova' || S.data.clients.length) return;
    const c = clientsSeed()[0]; c.time = nowTime(); c.msgs.forEach((m) => { m[1] = nowTime(); });
    S.data.clients.push(c); S.inbox.selected = c.id;
    renderShell(); if (['hoje', 'conversas', 'crm'].includes(S.route.page)) renderMain();
    toast('Primeira conversa! Ana Beatriz mandou mensagem.', { tone: 'brand', action: 'Ver', onAction: () => go('#/conversas/ana') });
    completeStep('conversa');
  }

  /* fluxos em passos dentro do pop-up */
  function waConnectModal() {
    return openModal({
      icon: 'whatsapp', tone: 'success', title: 'Conectar o WhatsApp', sub: 'Passo 1 de 3 · use o celular com o número da empresa.', steps: [1, 3],
      body: `<ol class="steps-numbered"><li><span>Abra o <strong>WhatsApp</strong> no celular da empresa.</span></li><li><span>Toque em <strong>Aparelhos conectados</strong> › <strong>Conectar aparelho</strong>.</span></li><li><span>Aponte a câmera para o código abaixo.</span></li></ol>
        <div class="qr-box"><div class="qr-scan">${qrSVG('pulso-whatsapp')}</div><span class="ui-field-hint">Código de exemplo · renova a cada 30 s</span></div>`,
      foot: '<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button><button class="ui-button" data-variant="primary" data-action="wa-scanned">Já escaneei</button>',
    });
  }
  function iaOnModal() {
    const d = S.data;
    const ready = d.waConnected && d.version > 0;
    return openModal({
      icon: 'power', tone: 'success', title: 'Ligar a IA', sub: 'A partir daqui, ela responde seus clientes no WhatsApp.', steps: [1, 2],
      body: `<div class="modal-section"><h3>Antes de ligar</h3><div class="data-rows">
          <div class="data-row"><div><strong>WhatsApp conectado</strong><br><span>${d.waConnected ? 'Pronto' : 'Falta conectar'}</span></div>${d.waConnected ? `<span class="ui-badge" data-tone="success">${icon('check')} Feito</span>` : '<button class="ui-button" data-size="sm" data-action="wa-connect">Conectar</button>'}</div>
          <div class="data-row"><div><strong>Assistente publicado</strong><br><span>${d.version ? `Versão ${d.version}` : 'Falta publicar'}</span></div>${d.version ? `<span class="ui-badge" data-tone="success">${icon('check')} Feito</span>` : '<a class="ui-button" data-size="sm" href="#/assistente" data-action="close-layer">Publicar</a>'}</div>
        </div></div>
        <div class="modal-section"><h3>Como ela trabalha</h3><p class="lead">Responde todo cliente que escrever, 24 horas. Chama você só para orçamento fora do catálogo, condição fora da política, comprovante e pergunta que ela não sabe. Quando você responde pelo WhatsApp, ela espera 15 minutos antes de voltar.</p></div>`,
      foot: `<button class="ui-button" data-variant="ghost" data-action="close-layer">Agora não</button><button class="ui-button" data-variant="success" data-action="do-ia-on" ${ready ? '' : 'disabled'}>${icon('power')} Ligar a IA</button>`,
    });
  }

  /* =================================================================
   * Demonstração de 60 segundos
   * ================================================================= */
  const demo = { on: false, i: 0, paused: false, timer: null, t0: 0, bar: null, token: 0, tick: null, stepStart: 0 };
  async function tapEl(target) {
    const el = typeof target === 'string' ? $(target) : target;
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    await wait(320);
    const r = el.getBoundingClientRect();
    const dot = document.createElement('span'); dot.className = 'demo-tap';
    dot.style.left = r.left + r.width / 2 + 'px'; dot.style.top = r.top + r.height / 2 + 'px';
    document.body.appendChild(dot); setTimeout(() => dot.remove(), 650);
    await wait(260);
    el.click();
  }
  async function typeInto(el, text) {
    if (!el) return;
    el.focus();
    for (let i = 1; i <= text.length; i++) { el.value = text.slice(0, i); el.dispatchEvent(new Event('input', { bubbles: true })); await wait(reduced() ? 5 : 45); }
  }
  const DEMO = [
    { dur: 6500, cap: () => `Hoje a IA já atendeu ${S.data.clients.filter((c) => c.day === 'hoje').length} conversas sozinha. 2 clientes esperam você.`, run: async () => { switchAccount('demo'); S.manualMoves = true; } },
    { dur: 5000, cap: () => 'O Marcos pediu um orçamento de PGR. Você responde aqui mesmo, sem abrir o WhatsApp.', run: async () => { await tapEl('[data-tour="waiting"]'); } },
    { dur: 7000, cap: () => 'Você digita o valor. A IA envia o orçamento ao cliente.', run: async () => {
      if (!S.popup) openWaiting();
      await wait(300);
      const card = $('#waiting-body [data-pending="p-marcos"]');
      await typeInto(card && card.querySelector('[name="valor"]'), '4.800,00');
      await typeInto(card && card.querySelector('[name="obs"]'), 'Inclui visita técnica nos 2 canteiros.');
      await tapEl(card && card.querySelector('[type="submit"]'));
    } },
    { dur: 6000, cap: () => 'No CRM, a IA move o card sozinha: Orçamento enviado.', run: async () => { if (S.popup) closeLayer(S.popup.layer); go('#/crm'); await wait(700); await moveStage('marcos', 'orcamento-enviado'); } },
    { dur: 6000, cap: () => 'O Marcos aceitou. A IA manda o Pix e move o card de novo.', run: async () => {
      const c = client('marcos'); pushMsg(c, 'cliente', 'Fechado! Pode mandar o Pix.');
      pushMsg(c, 'ia', `Ótimo, Marcos! No Pix fica ${brl(c.value * 0.95)}, com 5% de desconto. A chave é o CNPJ da Blessing. Quando pagar, me manda o comprovante.`);
      c.value = c.value * 0.95;
      toast('Marcos: "Fechado! Pode mandar o Pix."');
      await wait(900); await moveStage('marcos', 'aguard-pagamento');
    } },
    { dur: 6000, cap: () => 'Chegou o comprovante. Só você confirma o pagamento.', run: async () => {
      const c = client('marcos'); pushMsg(c, 'cliente', '', { file: 'pix_construtora_andrade.pdf' }); c.ai = 'pendencia';
      S.data.pendings.push({ id: 'p-marcos-pix', client: 'marcos', type: 'comprovante', at: Date.now(), expects: 'Confirmação do pagamento do PGR', amount: c.value, file: 'pix_construtora_andrade.pdf' });
      renderShell(); bumpBadges();
      await moveStage('marcos', 'comprovante');
    } },
    { dur: 5000, cap: () => 'Confirmar pagamento é o único caminho para Comprou.', run: async () => { await tapEl('[data-card="marcos"] [data-action="confirm-payment"]'); } },
    { dur: 6500, cap: () => 'Venda confirmada. O card vai para Comprou.', run: async () => { await tapEl('[data-action="do-confirm-payment"]'); } },
    { dur: 7000, cap: () => 'No Hoje, a venda já entrou nas métricas.', run: async () => { await wait(1600); S.countFromLast = true; go('#/hoje'); } },
    { dur: 0, cap: () => 'Pronto: do pedido de orçamento à venda confirmada, sem sair do painel.', run: async () => {} },
  ];
  function startDemo() {
    stopDemo(true);
    demo.on = true; demo.i = -1; demo.paused = false; demo.t0 = Date.now(); demo.token += 1;
    const bar = document.createElement('div'); bar.className = 'demo-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Demonstração');
    document.body.appendChild(bar); demo.bar = bar;
    demo.tick = setInterval(renderDemoBar, 250);
    nextDemo();
  }
  async function nextDemo() {
    if (!demo.on) return;
    clearTimeout(demo.timer);
    demo.i += 1;
    if (demo.i >= DEMO.length) { demo.i = DEMO.length - 1; return; }
    const tok = demo.token, step = DEMO[demo.i];
    demo.stepStart = Date.now();
    renderDemoBar();
    try { await step.run(); } catch (e) { /* passo da demo falhou: segue */ }
    if (!demo.on || tok !== demo.token) return;
    renderDemoBar();
    if (step.dur && !demo.paused) demo.timer = setTimeout(nextDemo, Math.max(1200, step.dur - (Date.now() - demo.stepStart)));
  }
  function renderDemoBar() {
    if (!demo.bar) return;
    const step = DEMO[Math.max(0, demo.i)], last = demo.i === DEMO.length - 1;
    const el = Math.floor((Date.now() - demo.t0) / 1000);
    const pct = ((Math.max(0, demo.i) + 1) / DEMO.length) * 100;
    const html = `<div class="demo-bar-top"><span class="eyebrow">Demonstração · ${Math.max(0, demo.i) + 1} de ${DEMO.length}</span><span class="tnum">${fmtClock(Math.min(el, 599))}</span></div>
      <p class="demo-caption">${esc(step.cap())}</p>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <div class="demo-actions">${last ? '<button data-action="demo-restart">Recomeçar</button><button data-primary data-action="demo-stop">Sair da demonstração</button>'
        : `<button data-action="demo-stop">Sair</button><button data-action="demo-pause">${demo.paused ? 'Continuar' : 'Pausar'}</button><button data-primary data-action="demo-next">Próximo</button>`}</div>`;
    if (demo.bar.dataset.html !== html) { demo.bar.innerHTML = html; demo.bar.dataset.html = html; }
  }
  function stopDemo(silent) {
    if (!demo.on) return;
    demo.on = false; demo.token += 1; clearTimeout(demo.timer); clearInterval(demo.tick);
    if (demo.bar) demo.bar.remove(); demo.bar = null; S.manualMoves = false;
    while (layers.length) closeLayer();
    if (!silent) { switchAccount('uso'); toast('Dados de exemplo restaurados.'); }
  }

  /* =================================================================
   * Contagem regressiva ("a IA volta em…")
   * ================================================================= */
  setInterval(() => {
    S.data.clients.forEach((c) => {
      if (c.ai !== 'humano') return;
      const left = Math.max(0, Math.round((c.humanUntil - Date.now()) / 1000));
      $$(`[data-countdown="${c.id}"]`).forEach((el) => { el.textContent = fmtClock(left); });
      $$(`[data-ring="${c.id}"]`).forEach((el) => { const C = 2 * Math.PI * 15; el.setAttribute('stroke-dashoffset', C * (1 - left / c.humanTotal)); });
      if (left <= 0) {
        c.ai = 'ia'; c.msgs.push(['evento', nowTime(), 'A IA voltou a atender', 'success']);
        const slot = $('#state-slot');
        if (slot && S.inbox.selected === c.id && S.route.page === 'conversas') {
          const old = slot.firstElementChild;
          const swap = () => { slot.innerHTML = stateBanner(c); const cl = $('#convo-list'); if (cl) cl.innerHTML = convoListHTML(); const dp = $('#details-pane'); if (dp) dp.innerHTML = detailsHTML(c); const ch = $('#chat-scroll'); if (ch) { ch.innerHTML = messagesHTML(c, c.msgs.length - 1); ch.scrollTop = ch.scrollHeight; } };
          if (old && !reduced()) old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.98)' }], { duration: 180, easing: 'ease' }).finished.then(swap); else swap();
        } else if (['conversas', 'crm', 'hoje'].includes(S.route.page)) renderMain();
        toast(`A IA voltou a atender ${first(c.name)}.`);
      }
    });
    if (S.route.page === 'hoje' && S.view === 'ok') $$('.since').forEach(() => {});
  }, 1000);

  /* =================================================================
   * Ações (delegação)
   * ================================================================= */
  const A = {
    'toggle-menu'() { S.menu = S.menu === 'collapsed' ? 'open' : 'collapsed'; store.set('menu', S.menu); renderShell(); },
    'open-waiting'(el) { openWaiting(el.dataset.id); },
    'close-layer'() { closeLayer(); },
    period(el) { S.period = el.dataset.period; renderMain(); },
    'select-convo'(el) { S.inbox.selected = el.dataset.id; S.inbox.pane = 'chat'; S.scrollChat = true; history.replaceState(null, '', `#/conversas/${el.dataset.id}`); renderMain(); },
    'inbox-state'(el) { S.inbox.state = el.dataset.state; renderList(); },
    'clear-filters'() { S.inbox.state = 'todos'; S.inbox.stage = 'todas'; S.inbox.q = ''; renderMain(); },
    'inbox-pane'(el) { S.inbox.pane = el.dataset.pane; renderMain(); },
    'toggle-list'() { S.inbox.listOpen = !S.inbox.listOpen; store.set('inbox-list', S.inbox.listOpen); applyInboxAttrs(); },
    'toggle-details'() {
      const det = $('#details-pane'); const pos = det ? getComputedStyle(det).position : '';
      const inbox = $('#inbox');
      if (inbox && getComputedStyle(inbox).display === 'block') { S.inbox.pane = 'details'; renderMain(); return; }
      if (pos === 'fixed') { S.inbox.overlay = !S.inbox.overlay; applyInboxAttrs(); return; }
      S.inbox.detailsOpen = !S.inbox.detailsOpen; store.set('inbox-details', S.inbox.detailsOpen); applyInboxAttrs();
    },
    'close-details'() {
      const inbox = $('#inbox');
      if (inbox && getComputedStyle(inbox).display === 'block') { S.inbox.pane = 'chat'; renderMain(); return; }
      if (S.inbox.overlay) { S.inbox.overlay = false; applyInboxAttrs(); return; }
      S.inbox.detailsOpen = false; store.set('inbox-details', false); applyInboxAttrs();
    },
    'skip-countdown'(el) { const c = client(el.dataset.id); if (c) { c.humanUntil = Date.now() + 5000; } },
    resolve(el) { resolve(el.dataset.id, el.dataset.do, {}, el); },
    'confirm-payment'(el) { confirmPayment(el.dataset.client); },
    'do-confirm-payment'(el) { doConfirmPayment(el.dataset.client, el); },
    'go-convo'() { if (S.popup) closeLayer(S.popup.layer); },
    'quote-sheet'(el) { quoteModal(el.dataset.client); },
    async 'submit-quote'(el) {
      const f = $('#quote-form'); const v = parseBRL(f.valor.value);
      if (!v) { f.valor.closest('.ui-field').dataset.invalid = 'true'; f.querySelector('.ui-field-error').hidden = false; f.valor.focus(); return; }
      el.setAttribute('aria-busy', 'true'); await wait(reduced() ? 200 : 600); closeLayer();
      const p = S.data.pendings.find((x) => x.id === el.dataset.id);
      S.data.pendings = S.data.pendings.filter((x) => x !== p);
      applyResolution(p, 'orcamento', { valor: v, obs: f.obs.value.trim() });
      renderShell(); bumpBadges(); renderMain();
    },
    'crm-stage'(el) { S.crm.mobileStage = el.dataset.id; renderMain(); },
    'card-menu'(el) {
      const c = client(el.dataset.client);
      openPopover(el, `<div class="popover-head"><strong>${esc(c.name)}</strong><span>${stageOf(c.stage).label}</span></div>
        <a class="popover-item" role="menuitem" href="#/conversas/${c.id}">${icon('chat')} Abrir conversa</a>
        <div class="popover-sep"></div><div class="popover-label">Mover para</div>
        ${STAGES.filter((s) => s.id !== c.stage).map((s) => `<button class="popover-item" role="menuitem" data-action="move-to" data-client="${c.id}" data-stage="${s.id}" ${s.id === 'comprou' ? 'aria-disabled="true"' : ''}><span class="ui-badge ui-stage" data-stage="${s.id}" style="padding:0 0 0 2px;background:none">${s.label}</span>${s.id === 'comprou' ? `<span class="muted" style="margin-left:auto;font-size:11px">${icon('lock')}</span>` : ''}</button>`).join('')}`);
    },
    'move-to'(el) { closePopover(); manualMove(el.dataset.client, el.dataset.stage); },
    'asst-tab'(el) {
      S.asst.tab = el.dataset.tab;
      const l = $('.asst-layout'); if (l) l.dataset.tab = S.asst.tab;
      $$('.iv-tabs .ui-tab').forEach((t) => t.setAttribute('aria-selected', t.dataset.tab === S.asst.tab));
    },
    ficha() { openFicha(); },
    'svc-add'() {
      S.data.assistant.services.push({ id: newId(), name: '', kind: 'fixo', price: 0, unit: 'por pessoa' });
      if (!refreshFicha()) renderMain(); autosave();
      const rows = $$('#ficha-inner .service-row'); const last = rows[rows.length - 1]; if (last) last.querySelector('input').focus();
    },
    'svc-remove'(el) { S.data.assistant.services = S.data.assistant.services.filter((s) => s.id !== el.dataset.id); if (!refreshFicha()) renderMain(); autosave(); },
    'use-example'(el) {
      const a = S.data.assistant, t = el.dataset.target;
      if (t === 'svc') a.services.push({ id: newId(), name: 'Curso NR-10', kind: 'fixo', price: 220, unit: 'por pessoa' });
      if (t === 'extras') a.extras = 'Turmas acima de 15 pessoas ganham 10% de desconto. O sinal de 30% reserva a data e não é devolvido se o cliente cancelar com menos de 3 dias.';
      if (t === 'callOther') a.callOther = 'Me chame quando pedirem treinamento fora da Baixada Santista ou turma no domingo.';
      if (!refreshFicha()) renderMain(); autosave(); toast('Exemplo aplicado. Ajuste do seu jeito.');
    },
    'call-toggle'(el) { if (el.getAttribute('aria-disabled') === 'true') { toast('Só você confirma pagamentos. A IA nunca marca uma venda sozinha.'); return; } const k = el.dataset.key; S.data.assistant.call[k] = !S.data.assistant.call[k]; el.setAttribute('aria-checked', S.data.assistant.call[k]); autosave(); },
    tone(el) { S.data.assistant.tone = el.dataset.tone; $$('[data-action="tone"]').forEach((b) => { b.setAttribute('aria-checked', b === el); b.setAttribute('aria-pressed', b === el); }); autosave(); },
    /* entrevista */
    'iv-chip'(el) {
      const iv = S.iv, t = TOPICS[iv.step]; if (!t || iv.busy) return;
      const v = el.dataset.v;
      if (t.single) { ivSubmit(v); return; }
      iv.sel = iv.sel.includes(v) ? iv.sel.filter((x) => x !== v) : [...iv.sel, v];
      renderIv();
    },
    'iv-send-sel'() { ivSubmit(S.iv.sel.join(', ')); },
    'iv-dontknow'() { ivSubmit('Não sei'); },
    'iv-fill'(el) { const ta = $('#iv-in'); if (!ta) return; ta.value = el.dataset.v; syncComposer(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); },
    'iv-fix'(el) { ivAsk(TOPICS.findIndex((t) => t.id === el.dataset.topic)); },
    'iv-topic'(el) { ivAsk(+el.dataset.i); },
    'iv-undo'(el) {
      const snap = S.iv.snaps[+el.dataset.snap]; if (!snap) return;
      S.data.assistant = JSON.parse(JSON.stringify(snap)); S.iv.snaps[+el.dataset.snap] = null;
      el.disabled = true; ivPush({ from: 'sys', text: 'Mudança desfeita' }); autosave(); renderIv();
    },
    'iv-attach'() { if (!S.iv.busy) ivSubmit('', { file: 'tabela-precos-2026.pdf' }); },
    'iv-table-use'(el) {
      el.disabled = true;
      applyPrices([{ name: 'Treinamento NR-35', kind: 'fixo', price: 150, unit: 'por pessoa' }, { name: 'Treinamento NR-10', kind: 'fixo', price: 220, unit: 'por pessoa' }, { name: 'PGR', kind: 'consulta', price: 0, unit: 'por empresa' }]);
      ivPush({ from: 'sys', text: 'Preços da tabela aplicados ao rascunho' });
      ivAdvanceAfter(S.iv.step >= 0 && ['servicos', 'precos'].includes(TOPICS[S.iv.step].id) ? ['servicos', 'precos'] : []);
      autosave(); renderIv();
    },
    'iv-table-skip'(el) { el.disabled = true; ivPush(joyM('<p>Tudo bem, deixei a tabela de lado.</p>')); renderIv(); },
    'iv-rec'() {
      if (S.iv.busy) return;
      S.iv.rec = { t0: Date.now() }; renderIv();
      S.iv.rec.timer = setInterval(() => { const el = $('#rec-time'); if (el && S.iv.rec) el.textContent = fmtClock(Math.floor((Date.now() - S.iv.rec.t0) / 1000)); }, 250);
      const stop = $('[data-action="iv-rec-stop"]'); if (stop) stop.focus();
    },
    'iv-rec-cancel'() { if (!S.iv.rec) return; clearInterval(S.iv.rec.timer); S.iv.rec = null; renderIv({ focus: true }); },
    'iv-rec-stop'() {
      if (!S.iv.rec) return;
      clearInterval(S.iv.rec.timer);
      const dur = Math.max(3, Math.floor((Date.now() - S.iv.rec.t0) / 1000));
      S.iv.rec = null;
      const t = S.iv.step >= 0 ? TOPICS[S.iv.step].id : 'free';
      ivSubmit(AUDIO[t], { audio: dur });
    },
    'iv-go-test'() {
      A['asst-tab']({ dataset: { tab: 'testar' } });
      const sim = $('.wa'); if (sim && !reduced()) sim.animate([{ boxShadow: '0 0 0 4px rgb(110 88 168 / 45%)' }, { boxShadow: '0 0 0 0 rgb(110 88 168 / 0%)' }], { duration: 1200, easing: 'ease-out' });
      const i = $('#sim-in'); if (i) i.focus();
    },
    'sim-ask'(el) { simAsk(el.dataset.q); },
    'sim-reset'() { S.asst.sim = []; renderSim(); },
    'publish-sheet'() { publishModal(); },
    'do-publish'(el) { doPublish(el); },
    'perfil-tab'(el) { S.perfil.tab = el.dataset.tab; if (el.dataset.mobile) S.perfil.mobileOpen = true; history.replaceState(null, '', `#/perfil/${S.perfil.tab}`); renderMain(); if (el.dataset.mobile) window.scrollTo({ top: 0 }); },
    'perfil-back'() { S.perfil.mobileOpen = false; history.replaceState(null, '', '#/perfil'); renderMain(); },
    'hour-toggle'(el) { const h = S.data.hours[+el.dataset.i]; h.on = !h.on; renderMain(); },
    'simple-toggle'(el) { el.setAttribute('aria-checked', el.getAttribute('aria-checked') !== 'true'); },
    async 'save-generic'(el) { el.setAttribute('aria-busy', 'true'); await wait(reduced() ? 200 : 700); el.removeAttribute('aria-busy'); toast('Alterações salvas.', { tone: 'success' }); },
    'wa-connect'() { if (layers.length) closeLayer(); setTimeout(waConnectModal, layers.length ? 200 : 0); },
    async 'wa-scanned'() {
      const L = topLayer();
      swapModal(L, { steps: [2, 3], sub: 'Passo 2 de 3 · conectando ao número da empresa.', body: `<div class="success-step"><span class="success-mark"><span class="spinner" aria-hidden="true"></span></span><h3>Conectando…</h3><p>Isso leva alguns segundos. Pode deixar o celular de lado.</p></div>`, foot: '<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button>' });
      await wait(reduced() ? 300 : 1600);
      if (!layers.includes(L)) return;
      S.data.waConnected = true;
      successInModal(L, 'WhatsApp conectado ✓', 'Pronto. Os clientes que escreverem para o número da empresa aparecem no painel.', {
        steps: [3, 3], list: ['Número verificado', 'Mensagens chegam em tempo real', S.data.iaOn ? 'A IA já está respondendo' : 'Falta ligar a IA para ela responder'],
        extra: S.data.iaOn ? '' : `<button class="ui-button" data-variant="success" data-action="ia-on-from-wa">${icon('power')} Ligar a IA</button>`,
      });
      L.box.querySelector('.modal-titles p').textContent = 'Passo 3 de 3 · tudo certo.';
      completeStep('whatsapp', { quiet: true }); renderShell(); if (S.route.page === 'perfil') renderMain();
    },
    'ia-on-from-wa'() { closeLayer(); setTimeout(iaOnModal, 220); },
    'wa-disconnect'() { confirmDialog({ title: 'Desconectar o WhatsApp?', text: 'A IA para de responder até você conectar de novo.', ok: 'Desconectar', icon: 'whatsapp', onOk: () => { S.data.waConnected = false; renderShell(); renderMain(); toast('WhatsApp desconectado.'); } }); },
    'ia-toggle'() {
      if (S.data.iaOn) confirmDialog({ title: 'Desligar a IA?', text: 'Os clientes ficam sem resposta automática até você ligar de novo.', ok: 'Desligar a IA', icon: 'power', onOk: () => { S.data.iaOn = false; renderShell(); renderMain(); toast('IA desligada.'); } });
      else iaOnModal();
    },
    async 'do-ia-on'(el) {
      el.setAttribute('aria-busy', 'true'); await wait(reduced() ? 300 : 1000);
      S.data.iaOn = true;
      successInModal(topLayer(), 'IA ligada', 'Sua vendedora está atendendo no WhatsApp. Avisamos quando um cliente precisar de você.', { steps: [2, 2], list: ['Responde 24 horas', 'Chama você só quando a decisão é sua', 'Quando você responde, ela espera 15 min'] });
      completeStep('ia', { quiet: true }); renderShell(); renderMain();
      setTimeout(firstConversation, 4500);
    },
    'agenda-sheet'() {
      openModal({ icon: 'calendar', tone: 'info', title: 'Google Agenda', sub: 'Serviços, capacidade e horário que a IA usa para marcar.',
        body: `<div class="modal-section"><h3>Serviços e duração</h3><div class="form-grid"><div class="ui-field"><label class="ui-field-label" for="ag1">Treinamento NR-35</label><select class="ui-select" id="ag1"><option>8 h</option><option>4 h</option></select></div><div class="ui-field"><label class="ui-field-label" for="ag2">PGR · visita técnica</label><select class="ui-select" id="ag2"><option>3 h</option><option>2 h</option><option>4 h</option></select></div></div></div>
          <div class="modal-section"><h3>Capacidade</h3><div class="form-grid"><div class="ui-field"><label class="ui-field-label" for="ag3">Vagas por turma</label><input class="ui-input tnum" id="ag3" value="20" inputmode="numeric"></div><div class="ui-field"><label class="ui-field-label" for="ag4">Visitas por dia</label><input class="ui-input tnum" id="ag4" value="2" inputmode="numeric"></div></div></div>
          <div class="modal-section"><h3>Horário de funcionamento</h3><p class="lead">Segunda a sexta, 08:00 às 18:00 · Sábado, 08:00 às 12:00. Muda em Perfil da empresa › Dados.</p></div>`,
        foot: '<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button><button class="ui-button" data-variant="primary" data-action="sheet-save">Salvar</button>' });
    },
    'svc-sheet'() {
      openModal({ size: 'sm', icon: 'tag', title: 'Adicionar serviço', sub: 'A IA passa a oferecer depois que você publicar.',
        body: `<div class="ui-field"><label class="ui-field-label" for="ns1">Nome</label><input class="ui-input" id="ns1" placeholder="Ex.: Treinamento NR-10" autofocus><span class="ui-field-error" hidden>Dê um nome ao serviço.</span></div>
          <div class="form-grid"><div class="ui-field"><label class="ui-field-label" for="ns2">Preço</label><div class="input-affix"><span class="affix">R$</span><input class="ui-input tnum" id="ns2" inputmode="decimal" placeholder="0,00"></div><span class="ui-field-hint">Vazio = sob consulta</span></div><div class="ui-field"><label class="ui-field-label" for="ns3">Cobrado</label><select class="ui-select" id="ns3"><option>por pessoa</option><option>por turma</option><option>por empresa</option></select></div></div>`,
        foot: '<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button><button class="ui-button" data-variant="primary" data-action="svc-sheet-save">Adicionar</button>' });
    },
    async 'svc-sheet-save'(el) {
      const n = $('#ns1').value.trim();
      if (!n) { const f = $('#ns1').closest('.ui-field'); f.dataset.invalid = 'true'; f.querySelector('.ui-field-error').hidden = false; $('#ns1').focus(); return; }
      const price = parseBRL($('#ns2').value);
      el.setAttribute('aria-busy', 'true'); await wait(reduced() ? 150 : 500);
      S.data.assistant.services.push({ id: newId(), name: n, kind: price ? 'fixo' : 'consulta', price, unit: $('#ns3').value });
      successInModal(topLayer(), 'Serviço no rascunho', `${n} · ${price ? brl(price) + ' ' + $('#ns3').value : 'sob consulta'}. Publique em Meu Assistente para a IA começar a oferecer.`);
      renderMain(); autosave();
    },
    'pay-sheet'() {
      openModal({ icon: 'money', tone: 'success', title: 'Como seus clientes pagam', sub: 'A IA passa esses dados quando o cliente fecha.',
        body: `<div class="modal-section"><h3>Pix</h3><div class="form-grid"><div class="ui-field"><label class="ui-field-label" for="pg1">Tipo de chave</label><select class="ui-select" id="pg1"><option>CNPJ</option><option>E-mail</option><option>Telefone</option><option>Chave aleatória</option></select></div><div class="ui-field"><label class="ui-field-label" for="pg2">Chave</label><input class="ui-input" id="pg2" placeholder="00.000.000/0001-00"></div></div></div>
          <div class="modal-section"><h3>Cartão</h3><div class="toggle-row"><div class="toggle-row-copy"><strong id="pg3">Enviar link de pagamento</strong><span>A IA manda o link com as parcelas da sua política.</span></div><button class="ui-toggle" role="switch" aria-checked="true" aria-labelledby="pg3" data-action="simple-toggle"></button></div></div>
          <p class="lead">Comprovantes sempre passam por você: a IA pede, abre uma pendência e só você confirma a venda.</p>`,
        foot: '<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button><button class="ui-button" data-variant="primary" data-action="sheet-save">Salvar</button>' });
    },
    'invite-sheet'() {
      openModal({ icon: 'users', title: 'Convidar pessoa', sub: 'Ela recebe um link para entrar no painel.',
        body: `<div class="ui-field"><label class="ui-field-label" for="iv1">E-mail</label><input class="ui-input" id="iv1" type="email" placeholder="nome@empresa.com.br" autofocus></div>
          <div class="modal-section"><h3>O que ela pode fazer</h3>
            ${['Ver conversas', 'Resolver pendências', 'Mover cards no CRM', 'Confirmar pagamentos', 'Editar Meu Assistente'].map((l, i) => `<label class="check-line"><input type="checkbox" ${i < 3 ? 'checked' : ''}> ${l}</label>`).join('')}</div>`,
        foot: '<button class="ui-button" data-variant="ghost" data-action="close-layer">Cancelar</button><button class="ui-button" data-variant="primary" data-action="sheet-save" data-msg="Convite enviado.">Enviar convite</button>' });
    },
    async 'sheet-save'(el) { el.setAttribute('aria-busy', 'true'); await wait(reduced() ? 200 : 650); closeLayer(); toast(el.dataset.msg || 'Alterações salvas.', { tone: 'success' }); },
    'danger-confirm'(el) {
      const then = el.dataset.then;
      confirmDialog({ title: el.dataset.title, text: el.dataset.text, ok: el.dataset.ok, onOk: () => { if (then === 'sub-cancel') { S.data.sub = 'cancelada'; renderMain(); toast('Assinatura cancelada.'); } else toast('Feito.'); } });
    },
    'confirm-ok'() { const L = layers[layers.length - 1]; const fn = L && L.onOk; closeLayer(); if (fn) fn(); },
    'sub-state'(el) { S.data.sub = el.dataset.state; renderMain(); },
    async 'sub-paid'(el) { el.setAttribute('aria-busy', 'true'); await wait(reduced() ? 200 : 1100); S.data.sub = 'ativa'; renderMain(); celebrate(); toast('Pagamento recebido. Assinatura ativa.', { tone: 'success' }); },
    'copy-pix'() { try { navigator.clipboard.writeText('00020126580014BR.GOV.BCB.PIX-exemplo'); } catch (e) { /* sem área de transferência */ } toast('Código copiado.', { tone: 'success' }); },
    toast(el) { toast(el.dataset.msg); },
    async 'enable-notif'(el) { el.setAttribute('aria-busy', 'true'); await wait(reduced() ? 200 : 900); S.notif = true; renderMain(); toast('Notificações ativadas.', { tone: 'success' }); },
    'notif-open'() { go('#/hoje'); setTimeout(() => openWaiting('p-marcos'), 350); },
    'step-go'(el) {
      const s = STEPS.find((x) => x.id === el.dataset.step);
      const target = s.go.replace(/^#\//, '').split('/')[0];
      if (!pageAllowed(target)) { toast('Essa parte libera durante o tour. Siga o passo destacado.', { tone: 'brand' }); return; }
      if (s.id === 'ia' && !S.data.onboarding.ia) { go('#/perfil/assistente'); setTimeout(iaOnModal, 250); return; }
      if (s.id === 'whatsapp' && !S.data.onboarding.whatsapp) { go('#/perfil/whatsapp'); setTimeout(waConnectModal, 250); return; }
      if (s.tab) S.asst.tab = s.tab;
      go(s.go);
    },
    'profile-menu'(el) {
      openPopover(el, `<div class="popover-head"><strong>${esc(owner.name)}</strong><span>Dono · ${esc(companyName())}</span></div>
        <a class="popover-item" role="menuitem" href="#/perfil">${icon('building')} Perfil da empresa</a>
        <a class="popover-item" role="menuitem" href="#/notificacoes">${icon('bell')} Ativar notificações</a>
        <button class="popover-item" role="menuitem" data-action="tour-start">${icon('help')} Fazer o tour</button>
        <div class="popover-sep"></div>
        <a class="popover-item" role="menuitem" href="entrar.html">${icon('logout')} Sair</a>`);
    },
    'more-sheet'() {
      const done = stepsDone();
      openModal({ size: 'sm', title: 'Mais', foot: null,
        body: `<div class="menu-list">
          <a class="popover-item" href="#/perfil" data-action="close-layer" data-tour="more-perfil" ${lockAttr('perfil')}>${icon(pageAllowed('perfil') ? 'building' : 'lock')} Perfil da empresa</a>
          ${done < STEPS.length ? `<a class="popover-item" href="#/hoje" data-action="close-layer">${icon('flag')} Primeiros passos <span class="count-badge" data-tone="soft" style="margin-left:auto">${done}/${STEPS.length}</span></a>` : ''}
          <a class="popover-item" href="#/notificacoes" data-action="close-layer">${icon('bell')} Ativar notificações</a>
          <button class="popover-item" data-action="tour-start">${icon('help')} Fazer o tour</button>
          <a class="popover-item" href="entrar.html">${icon('logout')} Sair</a>
        </div>` });
    },
    'tour-start'() {
      closePopover(); while (layers.length) closeLayer();
      if (S.data.kind === 'nova' && S.tour && S.tour.active) return;
      setTimeout(() => confirmDialog({ title: 'Fazer o tour na prática?', text: 'O tour abre uma conta nova de exemplo, do zero. Você faz cada passo e o painel vai sendo liberado. Os dados de exemplo voltam quando você sair.', ok: 'Começar o tour', variant: 'primary', icon: 'flag', tone: 'brand', onOk: () => { switchAccount('nova'); setTimeout(startPractice, 450); } }), 200);
    },
    'coach-start'() {
      const T = S.tour; if (!T) return;
      T.i = 1; T.key = null;
      S.justUnlocked = PRACTICE[1].opens; renderShell(); setTimeout(() => { S.justUnlocked = null; }, 1400);
      tourTick();
    },
    'coach-help'() {
      const t = S.iv.step >= 0 ? TOPICS[S.iv.step].id : null;
      const ta = $('#iv-in'); if (!ta || !t || !AUDIO[t]) return;
      ta.value = AUDIO[t]; syncComposer(ta); ta.focus();
    },
    'practice-exit'() { closePopover(); endPractice(true); switchAccount('uso'); toast('Você saiu do tour. Dados de exemplo de volta.'); },
    retry(el) { el.setAttribute('aria-busy', 'true'); S.view = 'loading'; renderMain(); setTimeout(() => { S.view = 'ok'; S.enter = true; renderMain(); }, reduced() ? 200 : 900); },
    proto(el) {
      const nova = S.data.kind === 'nova';
      openPopover(el, `<div class="popover-label">Protótipo</div>
        <button class="popover-item" role="menuitem" data-action="demo-start">${icon('play')} Demonstração de 60 s</button>
        <button class="popover-item" role="menuitem" data-action="account" data-kind="${nova ? 'uso' : 'nova'}">${icon('user')} ${nova ? 'Voltar para a conta em uso' : 'Conta nova com tour'}</button>
        ${S.tour && S.tour.active ? `<button class="popover-item" role="menuitem" data-action="practice-exit">${icon('x')} Sair do tour</button>` : `<button class="popover-item" role="menuitem" data-action="tour-start">${icon('help')} Tour na prática</button>`}
        <a class="popover-item" role="menuitem" href="entrar.html">${icon('logout')} Tela de entrada e cadastro</a>
        <div class="popover-sep"></div><div class="popover-label">Estado desta tela</div>
        <button class="popover-item" role="menuitem" data-action="view" data-view="loading">${icon('refresh')} Carregando</button>
        <button class="popover-item" role="menuitem" data-action="view" data-view="error">${icon('alert')} Erro</button>
        <button class="popover-item" role="menuitem" data-action="view" data-view="denied">${icon('lock')} Sem permissão</button>
        <button class="popover-item" role="menuitem" data-action="view" data-view="ok">${icon('check')} Normal</button>
        <div class="popover-sep"></div><div class="popover-label">Hora do dia (saudação)</div>
        ${Object.entries(DAY).map(([k, v]) => `<button class="popover-item" role="menuitemradio" aria-checked="${(S.dayPeriod || 'tarde') === k}" data-action="day-period" data-p="${k}">${icon((S.dayPeriod || 'tarde') === k ? 'check' : v.icon)} ${v.label}</button>`).join('')}
        <div class="popover-sep"></div><div class="popover-label">Fundo do painel</div>
        ${[['grao', 'Grão e aurora'], ['pontos', 'Pontos'], ['liso', 'Liso']].map(([k, l]) => `<button class="popover-item" role="menuitemradio" aria-checked="${document.documentElement.dataset.bg === k}" data-action="bg" data-bg="${k}">${icon(document.documentElement.dataset.bg === k ? 'check' : 'grid')} ${l}</button>`).join('')}
        <div class="popover-sep"></div><div class="popover-label">Assinatura da conta</div>
        ${[['teste', 'Teste grátis'], ['pendente', 'Pagamento pendente'], ['ativa', 'Ativa'], ['cancelada', 'Cancelada']].map(([k, l]) => `<button class="popover-item" role="menuitemradio" aria-checked="${S.data.sub === k}" data-action="sub-proto" data-state="${k}">${icon(S.data.sub === k ? 'check' : 'card')} ${l}</button>`).join('')}
        <div class="popover-sep"></div>
        <a class="popover-item" role="menuitem" href="telas.html">${icon('phone')} Telas lado a lado</a>
        <a class="popover-item" role="menuitem" href="design-system.html">${icon('grid')} Design system</a>
        <button class="popover-item" role="menuitem" data-action="account" data-kind="uso">${icon('refresh')} Restaurar dados de exemplo</button>`, 'above-start');
    },
    'milestone-close'(el) { S.milestoneDismissed = el.dataset.key; const m = el.closest('.milestone'); if (m && !reduced()) m.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.98)' }], { duration: 180 }).finished.then(() => renderMain()); else renderMain(); },
    'day-period'(el) { closePopover(); S.dayPeriod = el.dataset.p; if (S.route.page !== 'hoje') go('#/hoje'); else { S.enter = true; renderMain(); } },
    bg(el) { closePopover(); document.documentElement.dataset.bg = el.dataset.bg; store.set('bg', el.dataset.bg); toast(`Fundo: ${el.textContent.trim()}.`); },
    'sub-proto'(el) { closePopover(); S.data.sub = el.dataset.state; go('#/perfil/assinatura'); renderMain(); },
    'demo-start'() { closePopover(); startDemo(); },
    'demo-next'() { demo.paused = false; nextDemo(); },
    'demo-pause'() { demo.paused = !demo.paused; if (demo.paused) clearTimeout(demo.timer); else demo.timer = setTimeout(nextDemo, 1200); renderDemoBar(); },
    'demo-stop'() { stopDemo(false); },
    'demo-restart'() { startDemo(); },
    account(el) { closePopover(); stopDemo(true); endPractice(true); switchAccount(el.dataset.kind); if (el.dataset.kind === 'nova') setTimeout(startPractice, 500); },
    view(el) { closePopover(); S.view = el.dataset.view; S.enter = true; renderMain(); },
  };

  function applyInboxAttrs() {
    const ib = S.inbox, el = $('#inbox'); if (!el) return;
    el.dataset.list = ib.listOpen ? 'open' : 'closed'; el.dataset.details = ib.detailsOpen ? 'open' : 'closed'; el.dataset.detailsOverlay = ib.overlay ? 'open' : 'closed';
    $$('[data-action="toggle-list"]').forEach((b) => b.setAttribute('aria-pressed', ib.listOpen));
    $$('[data-action="toggle-details"]').forEach((b) => b.setAttribute('aria-pressed', ib.detailsOpen));
  }
  function renderList() {
    const l = $('#convo-list'); if (l) l.innerHTML = convoListHTML();
    $$('[data-action="inbox-state"]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.state === S.inbox.state));
  }

  document.addEventListener('click', (e) => {
    const lk = e.target.closest('[data-locked]');
    if (lk) {
      e.preventDefault();
      if (!reduced()) lk.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-2px)' }, { transform: 'none' }], { duration: 320 });
      toast('Essa parte libera durante o tour. Siga o passo destacado.', { tone: 'brand' });
      return;
    }
    const t = e.target.closest('[data-action]');
    if (pop && !e.target.closest('.popover') && (!t || t !== pop.trigger)) closePopover();
    if (!t) return;
    const fn = A[t.dataset.action];
    if (!fn) return;
    if (t.tagName === 'A' && t.getAttribute('href') && t.getAttribute('href').startsWith('#')) {
      if (t.dataset.action === 'close-layer') { closeLayer(); return; }
      fn(t, e); return;
    }
    e.preventDefault();
    if (pop && pop.trigger === t) { closePopover(); return; }
    fn(t, e);
  });

  document.addEventListener('submit', (e) => {
    const f = e.target;
    if (f.id === 'iv-form') { e.preventDefault(); const ta = $('#iv-in'); if (ta && ta.value.trim()) ivSubmit(ta.value); return; }
    if (f.hasAttribute('data-site-form')) { e.preventDefault(); ivStudySite(f); return; }
    if (f.id === 'sim-form') { e.preventDefault(); const i = $('#sim-in'); const v = i.value; i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); if (!v.trim()) { i.focus(); return; } simAsk(v); return; }
    if (f.dataset.actionForm === 'resolve') {
      e.preventDefault();
      const kind = f.dataset.do, btn = f.querySelector('[type="submit"]');
      if (kind === 'orcamento') {
        const v = parseBRL(f.valor.value);
        if (!v) { const fld = f.valor.closest('.ui-field'); fld.dataset.invalid = 'true'; fld.querySelector('.ui-field-error').hidden = false; f.valor.focus(); return; }
        resolve(f.dataset.id, 'orcamento', { valor: v, obs: f.obs.value.trim() }, btn);
      } else {
        const r = f.resposta.value.trim();
        if (!r) { const fld = f.resposta.closest('.ui-field'); fld.dataset.invalid = 'true'; fld.querySelector('.ui-field-error').hidden = false; f.resposta.focus(); return; }
        resolve(f.dataset.id, 'pergunta', { resposta: r, ensinar: f.ensinar.checked }, btn);
      }
    }
    if (f.id === 'quote-form') { e.preventDefault(); const b = $('[data-action="submit-quote"]'); b && b.click(); }
  });

  document.addEventListener('input', (e) => {
    const el = e.target, b = el.dataset.bind;
    const fld = el.closest('.ui-field[data-invalid]'); if (fld) { fld.removeAttribute('data-invalid'); const er = fld.querySelector('.ui-field-error'); if (er) er.hidden = true; }
    if (el.id === 'iv-in') { syncComposer(el); return; }
    if (el.id === 'sim-in') { const b = $('#sim-send'); const has = !!el.value.trim(); if (b && b.dataset.has !== String(has)) { b.dataset.has = has; b.innerHTML = icon(has ? 'send' : 'mic'); } return; }
    if (!b) return;
    if (b === 'asst-ask') { S.data.assistant.ask = splitList(el.value); autosave(); return; }
    if (b === 'inbox-q') { S.inbox.q = el.value; renderList(); }
    if (b === 'crm-q') { S.crm.q = el.value; const bd = $('#crm-board'); if (bd) bd.innerHTML = boardHTML(); }
    if (b === 'asst') { S.data.assistant[el.dataset.field] = el.dataset.num !== undefined ? parseInt(el.value || '0', 10) || 0 : el.value; autosave(); }
    if (b === 'svc') {
      const s = S.data.assistant.services.find((x) => x.id === el.dataset.id); if (!s) return;
      if (el.dataset.field === 'price') { s.price = parseBRL(el.value); s.confirm = false; } else s[el.dataset.field] = el.value;
      autosave();
    }
  });
  document.addEventListener('change', (e) => {
    const el = e.target, b = el.dataset.bind;
    if (b === 'inbox-stage') { S.inbox.stage = el.value; renderList(); }
    if (b === 'svc' && el.dataset.field === 'kind') { renderMain(); }
    if (b === 'asst' && el.tagName === 'SELECT') { S.data.assistant[el.dataset.field] = parseInt(el.value, 10); autosave(); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'iv-in' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (e.target.value.trim()) ivSubmit(e.target.value); return; }
    if (e.key === 'Escape') {
      if (pop) { const tr = pop.trigger; closePopover(); tr.focus(); return; }
      if (layers.length) { closeLayer(); return; }
      if (S.inbox.overlay) { S.inbox.overlay = false; applyInboxAttrs(); }
      return;
    }
    if (e.key === 'Tab' && layers.length) {
      const box = layers[layers.length - 1].box, f = focusables(box);
      if (!f.length) { e.preventDefault(); return; }
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      return;
    }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (!typing && !layers.length && S.route.page === 'conversas') {
      if (e.key === '[') { e.preventDefault(); A['toggle-list'](); }
      if (e.key === ']') { e.preventDefault(); A['toggle-details'](); }
    }
    const tl = e.target.closest && e.target.closest('[role="tablist"]');
    if (tl && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const tabs = $$('[role="tab"]', tl).filter(visible); const i = tabs.indexOf(e.target);
      if (i >= 0) { e.preventDefault(); const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]; n.focus(); n.click(); setTimeout(() => { const again = $(`[role="tab"][data-tab="${n.dataset.tab}"]`); again && again.focus(); }, 0); }
    }
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('crm-card')) go(`#/conversas/${e.target.dataset.card}`);
  });

  document.addEventListener('pointerdown', onCardPointerDown);
  document.addEventListener('pointermove', onPointerMove, { passive: false });
  document.addEventListener('pointerup', onPointerUp);
  document.addEventListener('pointercancel', onPointerUp);
  /* com o arrasto ativo, o dedo move o card e não a página */
  document.addEventListener('touchmove', (e) => { if (drag.active) e.preventDefault(); }, { passive: false });

  /* deslize no CRM do celular: troca de Etapa */
  let sw = null;
  document.addEventListener('touchstart', (e) => { if (!isMobileCRM() || !e.target.closest('#crm-board')) return; const t = e.touches[0]; sw = { x: t.clientX, y: t.clientY, at: Date.now() }; }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!sw || drag.active) { sw = null; return; }
    const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - sw.at < 600) {
      const i = STAGES.findIndex((s) => s.id === S.crm.mobileStage);
      const n = STAGES[Math.max(0, Math.min(STAGES.length - 1, i + (dx < 0 ? 1 : -1)))];
      if (n.id !== S.crm.mobileStage) { S.crm.mobileStage = n.id; renderMain(); const tab = $(`.stage-tab[data-id="${n.id}"]`); tab && tab.scrollIntoView({ inline: 'center', block: 'nearest' }); }
    }
    sw = null;
  }, { passive: true });

  window.addEventListener('hashchange', onRoute);
  window.addEventListener('resize', () => { if (S.tour && S.tour.active) { S.tour.key = null; tourTick(); } closePopover(); });

  /* =================================================================
   * Início
   * ================================================================= */
  function boot() {
    document.documentElement.dataset.bg = store.get('bg', 'grao');
    const root = $('#app');
    root.innerHTML = `
      <a class="skip-link" href="#main">Pular para o conteúdo</a>
      <div class="app-shell" data-menu="${S.menu}">
        <aside class="app-sidebar" id="sidebar" aria-label="Menu principal"></aside>
        <div class="app-main"><div class="app-main-inner">
          <header class="app-header" id="header"></header>
          <main id="main" tabindex="-1"></main>
        </div></div>
      </div>
      <nav class="mobile-navigation" id="mobilenav" aria-label="Navegação"></nav>
      <button class="proto-fab" data-action="proto" aria-haspopup="menu" aria-expanded="false" aria-label="Opções do protótipo">${icon('play')}<span>Protótipo</span></button>
      <div class="ui-toast-region" id="toasts" role="status" aria-live="polite"></div>`;
    const params = new URLSearchParams(location.search);
    const fromSignup = params.get('conta') === 'nova';
    if (fromSignup) {
      S.data = seed('nova');
      const su = store.get('signup', null);
      if (su) {
        if (su.nome) { owner.name = su.nome; owner.initials = initials(su.nome); }
        if (su.empresa) { S.data.company = su.empresa; S.data.assistant.name = su.empresa; S.data.published.name = su.empresa; }
      }
    }
    S.iv = ivSeed(S.data.kind);
    S.route = parseRoute(); if (!PAGES[S.route.page] && S.route.page !== 'demo') S.route.page = 'hoje';
    const wantsDemo = S.route.page === 'demo';
    if (wantsDemo) { S.route.page = 'hoje'; history.replaceState(null, '', '#/hoje'); }
    onRoute();
    setTimeout(() => {
      S.view = 'ok'; S.enter = true; renderMain();
      if (wantsDemo) { startDemo(); return; }
      if (fromSignup) { setTimeout(startPractice, reduced() ? 0 : 350); return; }
      if (S.data.pendings.length && !S.shownWaiting && !new URLSearchParams(location.search).has('sempopup')) { S.shownWaiting = true; setTimeout(() => openWaiting(), reduced() ? 0 : 450); }
    }, reduced() ? 120 : 700);
  }
  boot();
})();
