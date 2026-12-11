import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { apiFetch } from './api.js';
import { Button } from './ui/index.js';
import './tour.css';

export type TourScreen = 'hoje' | 'conversas' | 'crm' | 'assistente' | 'perfil';

export type TourStep = {
  anchor: string;
  title: string;
  text: string;
};

export const tourSteps: Record<TourScreen, TourStep[]> = {
  hoje: [
    {
      anchor: 'today-period',
      title: 'Escolha o período',
      text: 'Hoje, 7 ou 30 dias. Os números e as pendências acompanham o filtro.',
    },
    {
      anchor: 'today-metrics',
      title: 'Os números do período',
      text: 'Conversas, vendas confirmadas, conversão e tempo de resposta. Métrica sem dado aparece como Sem dado.',
    },
    {
      anchor: 'today-queue',
      title: 'O que precisa de você',
      text: 'Orçamentos, pagamentos e pedidos de atendimento humano chegam aqui. Cada linha abre a conversa certa.',
    },
  ],
  conversas: [
    {
      anchor: 'conversations-workspace',
      title: 'Três painéis',
      text: 'Lista, conversa e contexto comercial. Recolha as laterais quando quiser mais espaço.',
    },
    {
      anchor: 'conversations-list',
      title: 'Filtre e busque',
      text: 'Quentes, aguardando ADM, humano ou IA. A busca vale para o nome e o telefone.',
    },
    {
      anchor: 'conversations-chat',
      title: 'Histórico completo',
      text: 'Você responde pelo WhatsApp Business. A IA volta sozinha 15 minutos depois da sua última mensagem.',
    },
  ],
  crm: [
    {
      anchor: 'crm-actions',
      title: 'Aqui é o funil',
      text: 'Alterne entre o quadro por Etapa e a lista de contatos. A busca encontra qualquer contato do funil.',
    },
    {
      anchor: 'crm-board',
      title: 'Uma coluna por Etapa',
      text: 'A IA move o contato sozinha. Você resolve orçamento e pagamento pelo card.',
    },
    {
      anchor: 'crm-columns',
      title: 'Card do contato',
      text: 'Cada card mostra interesse, último valor e pendência. Abra a conversa pelo card.',
    },
  ],
  assistente: [
    {
      anchor: 'assistant-toolbar',
      title: 'Salvo sozinho',
      text: 'O rascunho salva enquanto você edita. Publicar só vale depois da sua confirmação.',
    },
    {
      anchor: 'assistant-workspace-editor',
      title: 'Conte o negócio',
      text: 'A entrevista vira o rascunho do assistente. Cada resposta tem um exemplo para usar como base.',
    },
    {
      anchor: 'assistant-workspace-preview',
      title: 'Teste antes de publicar',
      text: 'Converse com a IA como um cliente. O teste não envia mensagem pelo WhatsApp.',
    },
    {
      anchor: 'assistant-steps',
      title: 'Quatro etapas',
      text: 'Configurar, revisar, testar e publicar. O passo atual fica destacado.',
    },
  ],
  perfil: [
    {
      anchor: 'profile-company-data',
      title: 'Dados da empresa',
      text: 'Nome, endereço, telefone e horário. As abas acima reúnem WhatsApp, produtos, assistente, pagamento, equipe, privacidade e assinatura.',
    },
    {
      anchor: 'profile-hours',
      title: 'Horário de atendimento',
      text: 'O horário só informa. A IA continua respondendo 24 horas.',
    },
    {
      anchor: 'profile-save',
      title: 'Salve quando terminar',
      text: 'Só o proprietário altera estes dados. O restante do perfil tem ações próprias em cada aba.',
    },
  ],
};

/** Tela do tour a partir do hash; o menu do perfil usa para rever o tour atual. */
export function tourScreenFromHash(hash = window.location.hash): TourScreen | null {
  const value = hash.slice(1).split('/')[0];
  return (Object.keys(tourSteps) as TourScreen[]).find((screen) => screen === value) ?? null;
}

export const tourReplayEvent = 'pulso:tour-replay';

type SeenAnswer = { seen: TourScreen[] };

const PADDING = 6;
const GAP = 12;
const BALLOON_ESTIMATE = 190;

function isVisible(element: Element) {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function measure(anchor: string) {
  const element = document.querySelector(`[data-tour="${anchor}"]`);
  if (!element || !isVisible(element)) return null;
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left - PADDING,
    top: rect.top - PADDING,
    width: rect.width + PADDING * 2,
    height: rect.height + PADDING * 2,
  };
}

type Box = NonNullable<ReturnType<typeof measure>>;

function balloonPosition(box: Box, height: number): { left: number; top: number } {
  const width = Math.min(340, window.innerWidth - 24);
  let left = box.left + box.width / 2 - width / 2;
  left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
  const below = box.top + box.height + GAP;
  const above = box.top - GAP - height;
  const top =
    below + height <= window.innerHeight
      ? below
      : above >= 12
        ? Math.max(12, above)
        : Math.max(12, Math.min(below, window.innerHeight - height - 12));
  return { left, top };
}

function focusables(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

export function Tour({ page }: { page: TourScreen }) {
  const [seen, setSeen] = useState<Set<TourScreen> | null>(null);
  const [active, setActive] = useState<{ screen: TourScreen; steps: TourStep[] } | null>(null);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [balloonHeight, setBalloonHeight] = useState(BALLOON_ESTIMATE);
  const [replayFor, setReplayFor] = useState<TourScreen | null>(null);
  const balloonRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<Element | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/tour')
      .then((response) => (response.ok ? (response.json() as Promise<SeenAnswer>) : null))
      .then((body) => {
        if (!cancelled && body) setSeen(new Set(body.seen));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onReplay = () => {
      setReplayFor(page);
      setSeen((current) => {
        if (!current) return current;
        const next = new Set(current);
        next.delete(page);
        return next;
      });
      void apiFetch(`/api/tour/${page}`, { method: 'DELETE' }).catch(() => undefined);
    };
    window.addEventListener(tourReplayEvent, onReplay);
    return () => window.removeEventListener(tourReplayEvent, onReplay);
  }, [page]);

  const close = useCallback(() => {
    setActive(null);
    setIndex(0);
    setBox(null);
  }, []);

  useEffect(() => {
    close();
    if (replayFor !== null && replayFor !== page) setReplayFor(null);
    const forced = replayFor === page;
    if (!seen || (!forced && seen.has(page))) return;
    let attempts = 0;
    let timer = 0;
    const start = () => {
      if (document.querySelector('.first-steps-celebration')) {
        attempts += 1;
        if (attempts < 20) timer = window.setTimeout(start, 400);
        return;
      }
      const available = tourSteps[page].filter((step) => measure(step.anchor) !== null);
      if (available.length >= 2) {
        returnFocusRef.current = document.activeElement;
        setActive({ screen: page, steps: available });
        setIndex(0);
        const first = measure(available[0]!.anchor);
        setBox(first);
        return;
      }
      attempts += 1;
      if (attempts < 20) timer = window.setTimeout(start, 400);
    };
    timer = window.setTimeout(start, 250);
    return () => window.clearTimeout(timer);
  }, [seen, page, replayFor, close]);

  const step = active?.screen === page ? active.steps[index] : null;

  useLayoutEffect(() => {
    if (!step) return;
    setBox(measure(step.anchor));
    const frame = window.requestAnimationFrame(() => {
      balloonRef.current?.focus();
      setBalloonHeight(balloonRef.current?.offsetHeight || BALLOON_ESTIMATE);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [step]);

  useEffect(() => {
    if (!step) return;
    let frame = 0;
    const refresh = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => setBox(measure(step.anchor)));
    };
    window.addEventListener('resize', refresh);
    window.addEventListener('scroll', refresh, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', refresh);
      window.removeEventListener('scroll', refresh, true);
    };
  }, [step]);

  useEffect(() => {
    if (!step) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [step]);

  useEffect(() => {
    if (step) return;
    const previous = returnFocusRef.current;
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
  }, [step]);

  async function finish() {
    const screen = active?.screen;
    close();
    setReplayFor(null);
    if (!screen) return;
    setSeen((current) => new Set(current ?? []).add(screen));
    await apiFetch(`/api/tour/${screen}`, { method: 'POST' }).catch(() => undefined);
  }

  function next() {
    if (!active) return;
    if (index + 1 < active.steps.length) setIndex(index + 1);
    else void finish();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setReplayFor(null);
      close();
      return;
    }
    if (event.key !== 'Tab' || !balloonRef.current) return;
    const items = focusables(balloonRef.current);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const current = document.activeElement;
    if (event.shiftKey && (current === first || current === balloonRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (!step || !box) return null;
  const position = balloonPosition(box, balloonHeight);

  return (
    <div className="tour-overlay" data-testid="tour" data-screen={page} data-step={index + 1}>
      <div
        className="tour-spotlight"
        style={{
          left: `${box.left}px`,
          top: `${box.top}px`,
          width: `${box.width}px`,
          height: `${box.height}px`,
        }}
        aria-hidden="true"
      />
      <div
        className="tour-balloon"
        ref={balloonRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        tabIndex={-1}
        style={{ left: `${position.left}px`, top: `${position.top}px` }}
        onKeyDown={onKeyDown}
      >
        <div className="tour-top">
          <span className="tour-step">
            Passo {index + 1} de {active?.steps.length ?? 0}
          </span>
          <span className="tour-progress" aria-hidden="true">
            {(active?.steps ?? []).map((item, position) => (
              <i key={item.anchor} data-on={position <= index ? '' : undefined} />
            ))}
          </span>
        </div>
        <h2 className="tour-title" id="tour-title">
          {step.title}
        </h2>
        <p className="tour-text" id="tour-text">
          {step.text}
        </p>
        <div className="tour-actions">
          <Button variant="ghost" onClick={() => void finish()}>
            Pular
          </Button>
          <Button variant="primary" onClick={next}>
            {index + 1 < (active?.steps.length ?? 0) ? 'Próximo' : 'Concluir'}
          </Button>
        </div>
      </div>
    </div>
  );
}
